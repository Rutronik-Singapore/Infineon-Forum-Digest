import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { commitState } from '../src/persistent-state.js';
import { buildPendingBatch, loadSummaryInventory, prepareSummaries } from '../src/prepare-summaries.js';

const NOW = '2026-11-24T12:00:00.000+08:00';
const URL = 'https://community.infineon.com/t5/Forum/example/td-p/1';

function record({ text = 'Exact source text.', solved = false, status = 'complete', originalState = 'extracted' } = {}) {
  return { originating_page: 1, position: 1, topic: { value: 'Topic', state: 'extracted' }, discussion_status: solved ? { value: 'SOLVED', state: 'extracted' } : { value: null, state: 'absent' }, title: { value: 'Title', state: 'extracted' }, posted_date: { value: 'Forum date', state: 'extracted' }, author: { value: 'Author', state: 'extracted' }, discussion_url: { value: URL, state: 'extracted' }, exclude_from_digest: solved, original_post: { text, html: '<p>tagger</p>', state: originalState }, collection_status: status, first_extracted_at: NOW, last_extracted_at: NOW };
}

function state(records) { return { schema_version: 1, initialized: true, checkpoint_url: URL, last_successful_collection_at: NOW, records }; }

async function fixture({ records = [record()], store } = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'infineon-summary-preparation-'));
  const stateFile = path.join(directory, 'persistent-state.json'); const summaryStoreFile = path.join(directory, 'summaries.json'); const workspaceDirectory = path.join(directory, 'agent-workspace'); const instructionsFile = path.join(directory, 'SUMMARIZATION_INSTRUCTIONS.md');
  await commitState(stateFile, state(records)); await fs.writeFile(instructionsFile, '# Portable instructions\n');
  if (store !== undefined) await fs.writeFile(summaryStoreFile, JSON.stringify(store));
  return { directory, stateFile, summaryStoreFile, workspaceDirectory, instructionsFile };
}

test('fresh inventory prepares every eligible retained record and a deterministic workspace batch', async () => {
  const files = await fixture();
  try {
    const first = await prepareSummaries(files); const pending = JSON.parse(await fs.readFile(path.join(files.workspaceDirectory, 'pending-summaries.json'), 'utf8'));
    const second = await prepareSummaries(files);
    assert.equal(first.summary_inventory, 'absent'); assert.equal(first.work_required, true); assert.equal(first.discussion_count, 1); assert.deepEqual(second.batch_id, first.batch_id);
    assert.equal(pending.discussions[0].original_post_text, 'Exact source text.'); assert.match(pending.discussions[0].source_text_sha256, /^[a-f0-9]{64}$/);
    assert.equal(await fs.readFile(path.join(files.workspaceDirectory, 'SUMMARIZATION_INSTRUCTIONS.md'), 'utf8'), '# Portable instructions\n');
    await assert.rejects(() => fs.access(files.summaryStoreFile)); await assert.rejects(() => fs.access(path.join(files.workspaceDirectory, 'summary-submission.json')));
  } finally { await fs.rm(files.directory, { recursive: true, force: true }); }
});

test('matching summaries skip records, edited posts become pending, and no-work is explicit', () => {
  const initial = buildPendingBatch([record()], new Map()); const matching = new Map([[URL, { source_text_sha256: initial.batch.discussions[0].source_text_sha256 }]]);
  const noWork = buildPendingBatch([record()], matching); const edited = buildPendingBatch([record({ text: 'Edited source text.' })], matching);
  assert.equal(noWork.batch.discussions.length, 0); assert.equal(edited.batch.discussions.length, 1); assert.notEqual(initial.batch.batch_id, edited.batch.batch_id);
});

test('source selection does not depend on Solved status and processes retained records regardless of FAE review state', () => {
  const solved = record({ solved: true }); const ordinary = record({}); ordinary.discussion_url.value = 'https://community.infineon.com/t5/Forum/ordinary/td-p/2'; const invalid = record({ text: '   ', originalState: 'extraction_failed', status: 'incomplete' }); invalid.discussion_url.value = 'https://community.infineon.com/t5/Forum/invalid/td-p/3';
  const result = buildPendingBatch([solved, ordinary, invalid], new Map());
  assert.equal(result.batch.discussions.length, 2); assert.equal(result.excluded.original_post_not_extracted, 1);
});

function submission(batch, summaries = []) { return { schema_version: '1.0', batch_id: batch.batch_id, summaries }; }
function summary(url, fingerprint = 'a'.repeat(64), text = 'A concise English summary.') { return { canonical_discussion_url: url, source_text_sha256: fingerprint, ai_summary: text }; }

test('invalid existing summary inventory fails safely', async () => {
  const invalidFiles = await fixture({ store: { schema_version: 'wrong', summaries: [] } });
  try { await assert.rejects(() => prepareSummaries(invalidFiles), /unsupported format/); await assert.rejects(() => fs.access(invalidFiles.workspaceDirectory)); }
  finally { await fs.rm(invalidFiles.directory, { recursive: true, force: true }); }
});

test('archive collisions preserve both submissions and report the unique archive path', async () => {
  const files = await fixture();
  try {
    await prepareSummaries(files); const archiveDirectory = path.join(files.workspaceDirectory, 'submission-archive'); const firstArchive = path.join(archiveDirectory, 'summary-submission-old-batch-1.json'); const archivedContent = '{"preserved":true}'; const activeContent = JSON.stringify({ schema_version: '1.0', batch_id: 'old-batch', summaries: [] });
    await fs.mkdir(archiveDirectory, { recursive: true }); await fs.writeFile(firstArchive, archivedContent); await fs.writeFile(path.join(files.workspaceDirectory, 'summary-submission.json'), activeContent);
    const result = await prepareSummaries(files); assert.equal(result.submission_status, 'different_batch'); assert.match(result.archived_submission, /summary-submission-old-batch-2\.json$/); assert.equal(await fs.readFile(firstArchive, 'utf8'), archivedContent); assert.equal(await fs.readFile(result.archived_submission, 'utf8'), activeContent); await assert.rejects(() => fs.access(path.join(files.workspaceDirectory, 'summary-submission.json')));
  } finally { await fs.rm(files.directory, { recursive: true, force: true }); }
});

test('matching valid partial submissions stay active across repeated identical preparation', async () => {
  const files = await fixture();
  try {
    await prepareSummaries(files); const batch = JSON.parse(await fs.readFile(path.join(files.workspaceDirectory, 'pending-summaries.json'), 'utf8')); const active = JSON.stringify(submission(batch)); const submissionFile = path.join(files.workspaceDirectory, 'summary-submission.json'); await fs.writeFile(submissionFile, active);
    const result = await prepareSummaries(files); assert.equal(result.submission_status, 'valid_partial'); assert.equal(result.archived_submission, null); assert.equal(await fs.readFile(submissionFile, 'utf8'), active); await assert.rejects(() => fs.access(path.join(files.workspaceDirectory, 'submission-archive')));
  } finally { await fs.rm(files.directory, { recursive: true, force: true }); }
});

test('structurally invalid older-batch submissions are quarantined rather than archived', async () => {
  const files = await fixture();
  try {
    await prepareSummaries(files); const content = JSON.stringify({ schema_version: '1.0', batch_id: 'old-batch', summaries: [{ not: 'valid' }] });
    await fs.writeFile(path.join(files.workspaceDirectory, 'summary-submission.json'), content);
    const result = await prepareSummaries(files);
    assert.equal(result.submission_status, 'invalid'); assert.match(result.archived_submission, /submission-archive[\\/]quarantine[\\/]/); assert.equal(await fs.readFile(result.archived_submission, 'utf8'), content); await assert.rejects(() => fs.access(path.join(files.workspaceDirectory, 'summary-submission.json')));
  } finally { await fs.rm(files.directory, { recursive: true, force: true }); }
});

test('structurally valid older-batch submissions are archived without current-batch matching', async () => {
  const files = await fixture();
  try {
    await prepareSummaries(files); const content = JSON.stringify({ schema_version: '1.0', batch_id: 'old-batch', summaries: [summary('https://community.infineon.com/t5/Forum/older/td-p/99')] });
    await fs.writeFile(path.join(files.workspaceDirectory, 'summary-submission.json'), content);
    const result = await prepareSummaries(files);
    assert.equal(result.submission_status, 'different_batch'); assert.match(result.archived_submission, /submission-archive[\\/](?!quarantine[\\/])/); assert.equal(await fs.readFile(result.archived_submission, 'utf8'), content); await assert.rejects(() => fs.access(path.join(files.workspaceDirectory, 'summary-submission.json')));
  } finally { await fs.rm(files.directory, { recursive: true, force: true }); }
});

test('invalid older-batch fingerprints and duplicate URLs are quarantined', async () => {
  const cases = [
    JSON.stringify({ schema_version: '1.0', batch_id: 'old-batch', summaries: [summary('https://community.infineon.com/t5/Forum/older/td-p/99', 'A'.repeat(64))] }),
    JSON.stringify({ schema_version: '1.0', batch_id: 'old-batch', summaries: [summary('https://community.infineon.com/t5/Forum/older/td-p/99'), summary('https://community.infineon.com/t5/Forum/older/td-p/99', 'b'.repeat(64), 'A different summary.')] }),
  ];
  for (const content of cases) {
    const files = await fixture();
    try {
      await prepareSummaries(files); await fs.writeFile(path.join(files.workspaceDirectory, 'summary-submission.json'), content);
      const result = await prepareSummaries(files);
      assert.equal(result.submission_status, 'invalid'); assert.match(result.archived_submission, /submission-archive[\\/]quarantine[\\/]/); assert.equal(await fs.readFile(result.archived_submission, 'utf8'), content); await assert.rejects(() => fs.access(path.join(files.workspaceDirectory, 'summary-submission.json')));
    } finally { await fs.rm(files.directory, { recursive: true, force: true }); }
  }
});

test('malformed, missing-ID, and matching-ID mismatched submissions are quarantined', async () => {
  const cases = ['{broken', JSON.stringify({ schema_version: '1.0', summaries: [] }), null];
  for (const content of cases) {
    const files = await fixture();
    try {
      await prepareSummaries(files); const batch = JSON.parse(await fs.readFile(path.join(files.workspaceDirectory, 'pending-summaries.json'), 'utf8')); const invalid = content ?? JSON.stringify(submission(batch, [{ canonical_discussion_url: 'https://community.infineon.com/t5/Forum/not-in-batch/td-p/99', source_text_sha256: 'a'.repeat(64), ai_summary: 'Invalid for this batch.' }]));
      await fs.writeFile(path.join(files.workspaceDirectory, 'summary-submission.json'), invalid); const result = await prepareSummaries(files); assert.equal(result.submission_status, 'invalid'); assert.match(result.archived_submission, /submission-archive[\\/]quarantine[\\/]/); assert.equal(await fs.readFile(result.archived_submission, 'utf8'), invalid);
    } finally { await fs.rm(files.directory, { recursive: true, force: true }); }
  }
});

test('current-batch source mismatches are quarantined after structural validation', async () => {
  const files = await fixture();
  try {
    await prepareSummaries(files); const batch = JSON.parse(await fs.readFile(path.join(files.workspaceDirectory, 'pending-summaries.json'), 'utf8')); const content = JSON.stringify(submission(batch, [summary(URL, 'b'.repeat(64))]));
    await fs.writeFile(path.join(files.workspaceDirectory, 'summary-submission.json'), content);
    const result = await prepareSummaries(files);
    assert.equal(result.submission_status, 'invalid'); assert.match(result.archived_submission, /submission-archive[\\/]quarantine[\\/]/); assert.equal(await fs.readFile(result.archived_submission, 'utf8'), content); await assert.rejects(() => fs.access(path.join(files.workspaceDirectory, 'summary-submission.json')));
  } finally { await fs.rm(files.directory, { recursive: true, force: true }); }
});

test('different-batch submissions are archived before a changed pending batch is activated', async () => {
  const files = await fixture();
  try {
    await prepareSummaries(files); const oldBatch = JSON.parse(await fs.readFile(path.join(files.workspaceDirectory, 'pending-summaries.json'), 'utf8')); await fs.writeFile(path.join(files.workspaceDirectory, 'summary-submission.json'), JSON.stringify(submission(oldBatch)));
    await commitState(files.stateFile, state([record({ text: 'Changed source.' })])); const result = await prepareSummaries(files); const newBatch = JSON.parse(await fs.readFile(path.join(files.workspaceDirectory, 'pending-summaries.json'), 'utf8'));
    assert.equal(result.submission_status, 'different_batch'); assert.notEqual(newBatch.batch_id, oldBatch.batch_id); assert.equal(await fs.readFile(result.archived_submission, 'utf8'), JSON.stringify(submission(oldBatch)));
  } finally { await fs.rm(files.directory, { recursive: true, force: true }); }
});

test('archive failure preserves the active submission and prior pending batch', async () => {
  const files = await fixture();
  try {
    await prepareSummaries(files); const pendingFile = path.join(files.workspaceDirectory, 'pending-summaries.json'); const before = await fs.readFile(pendingFile, 'utf8'); await fs.writeFile(path.join(files.workspaceDirectory, 'summary-submission.json'), JSON.stringify({ schema_version: '1.0', batch_id: 'old-batch', summaries: [] }));
    const fileSystem = { ...fs, async link() { throw new Error('simulated archive publication failure'); } };
    await assert.rejects(() => prepareSummaries({ ...files, fileSystem }), /simulated archive publication failure/); assert.equal(await fs.readFile(pendingFile, 'utf8'), before); assert.ok(await fs.readFile(path.join(files.workspaceDirectory, 'summary-submission.json'), 'utf8'));
  } finally { await fs.rm(files.directory, { recursive: true, force: true }); }
});

test('a pending-batch write failure preserves the prior complete batch', async () => {
  const files = await fixture();
  try {
    await prepareSummaries(files); const pendingFile = path.join(files.workspaceDirectory, 'pending-summaries.json'); const before = await fs.readFile(pendingFile, 'utf8');
    await commitState(files.stateFile, state([record({ text: 'Changed before pending write failure.' })]));
    const fileSystem = { ...fs, async open(name, flags, mode) { if (String(name).startsWith(pendingFile) && String(name).endsWith('.tmp')) throw new Error('simulated pending write failure'); return fs.open(name, flags, mode); } };
    await assert.rejects(() => prepareSummaries({ ...files, fileSystem }), /simulated pending write failure/); assert.equal(await fs.readFile(pendingFile, 'utf8'), before);
  } finally { await fs.rm(files.directory, { recursive: true, force: true }); }
});

test('summary inventory rejects malformed existing data rather than treating it as empty', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'infineon-summary-inventory-')); const file = path.join(directory, 'summaries.json');
  try {
    await fs.writeFile(file, '{broken'); await assert.rejects(() => loadSummaryInventory(file), /not valid JSON/);
    await fs.writeFile(file, JSON.stringify({ schema_version: '1.0', summaries: [], unexpected: true })); await assert.rejects(() => loadSummaryInventory(file), /unsupported format/);
  }
  finally { await fs.rm(directory, { recursive: true, force: true }); }
});
