import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { importSummaries } from '../src/import-summaries.js';
import { loadSummaryInventory } from '../src/prepare-summaries.js';
import { commitState } from '../src/persistent-state.js';

const NOW = '2026-11-24T12:00:00.000+08:00';
const LATER = '2026-11-25T12:00:00.000+08:00';
const URL_A = 'https://community.infineon.com/t5/Forum/example-a/td-p/1';
const URL_B = 'https://community.infineon.com/t5/Forum/example-b/td-p/2';
const URL_C = 'https://community.infineon.com/t5/Forum/unrelated/td-p/3';

function hash(value) { return createHash('sha256').update(value, 'utf8').digest('hex'); }
function record(url, text = 'Exact source text.', position = 1) {
  return { originating_page: 1, position, topic: { value: 'Topic', state: 'extracted' }, discussion_status: { value: null, state: 'absent' }, title: { value: 'Title', state: 'extracted' }, posted_date: { value: 'Forum date', state: 'extracted' }, author: { value: 'Author', state: 'extracted' }, discussion_url: { value: url, state: 'extracted' }, exclude_from_digest: false, original_post: { text, html: '<p>source</p>', state: 'extracted' }, collection_status: 'complete', first_extracted_at: NOW, last_extracted_at: NOW };
}
function state(records) { return { schema_version: 1, initialized: true, checkpoint_url: URL_A, last_successful_collection_at: NOW, records }; }
function batch(records, batchId = 'batch-1') { return { schema_version: '1.0', batch_id: batchId, discussions: records.map((item) => ({ canonical_discussion_url: item.discussion_url.value, source_text_sha256: hash(item.original_post.text), original_post_text: item.original_post.text })) }; }
function submission(prepared, summaries) { return { schema_version: '1.0', batch_id: prepared.batch_id, summaries }; }
function summary(preparedRecord, text = 'A concise English summary.') { return { canonical_discussion_url: preparedRecord.canonical_discussion_url, source_text_sha256: preparedRecord.source_text_sha256, ai_summary: text }; }
function stored(url, text, importedAt = NOW) { return { canonical_discussion_url: url, source_text_sha256: hash(text), ai_summary: 'Existing concise English summary.', imported_at: importedAt }; }

async function fixture(records = [record(URL_A)]) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'infineon-summary-import-'));
  const stateFile = path.join(directory, 'persistent-state.json');
  const workspaceDirectory = path.join(directory, 'agent-workspace');
  const pendingBatchFile = path.join(workspaceDirectory, 'pending-summaries.json');
  const submissionFile = path.join(workspaceDirectory, 'summary-submission.json');
  const summaryStoreFile = path.join(directory, 'summaries.json');
  await commitState(stateFile, state(records)); await fs.mkdir(workspaceDirectory);
  return { directory, stateFile, workspaceDirectory, pendingBatchFile, submissionFile, summaryStoreFile };
}

async function writeBatchAndSubmission(files, records, summaries, batchId = 'batch-1') {
  const prepared = batch(records, batchId);
  await fs.writeFile(files.pendingBatchFile, JSON.stringify(prepared));
  await fs.writeFile(files.submissionFile, JSON.stringify(submission(prepared, summaries)));
  return prepared;
}
async function readStore(files) { return JSON.parse(await fs.readFile(files.summaryStoreFile, 'utf8')); }

test('imports a new valid summary into a new authoritative store', async () => {
  const files = await fixture();
  try {
    const prepared = await writeBatchAndSubmission(files, [record(URL_A)], []); await fs.writeFile(files.submissionFile, JSON.stringify(submission(prepared, [summary(prepared.discussions[0])] )));
    const result = await importSummaries({ ...files, now: NOW }); const store = await readStore(files);
    assert.equal(result.imported_count, 1); assert.equal(result.summary_store_changed, true); assert.equal(result.summary_store_status, 'absent'); assert.deepEqual(store, { schema_version: '1.0', summaries: [{ ...summary(prepared.discussions[0]), imported_at: NOW }] });
  } finally { await fs.rm(files.directory, { recursive: true, force: true }); }
});

test('accepts a valid partial submission and reports missing discussions', async () => {
  const records = [record(URL_A), record(URL_B, 'Second source.', 2)]; const files = await fixture(records);
  try {
    const prepared = await writeBatchAndSubmission(files, records, []); await fs.writeFile(files.submissionFile, JSON.stringify(submission(prepared, [summary(prepared.discussions[0])])));
    const result = await importSummaries({ ...files, now: NOW });
    assert.equal(result.imported_count, 1); assert.equal(result.missing_count, 1); assert.equal(result.rejected_count, 0); assert.equal((await readStore(files)).summaries.length, 1);
  } finally { await fs.rm(files.directory, { recursive: true, force: true }); }
});

test('repeated imports are idempotent and retain the original import timestamp', async () => {
  const files = await fixture();
  try {
    const prepared = await writeBatchAndSubmission(files, [record(URL_A)], []); await fs.writeFile(files.submissionFile, JSON.stringify(submission(prepared, [summary(prepared.discussions[0])] )));
    await importSummaries({ ...files, now: NOW }); const before = await fs.readFile(files.summaryStoreFile, 'utf8'); const result = await importSummaries({ ...files, now: LATER });
    assert.equal(result.imported_count, 0); assert.equal(result.unchanged_count, 1); assert.equal(result.summary_store_changed, false); assert.equal(await fs.readFile(files.summaryStoreFile, 'utf8'), before);
  } finally { await fs.rm(files.directory, { recursive: true, force: true }); }
});

test('replaces a summary only after an edited source has a valid replacement', async () => {
  const original = record(URL_A, 'Original source.'); const files = await fixture([original]);
  try {
    let prepared = await writeBatchAndSubmission(files, [original], []); await fs.writeFile(files.submissionFile, JSON.stringify(submission(prepared, [summary(prepared.discussions[0], 'Original summary.')] ))); await importSummaries({ ...files, now: NOW });
    const edited = record(URL_A, 'Edited source.'); await commitState(files.stateFile, state([edited])); prepared = await writeBatchAndSubmission(files, [edited], [], 'batch-2'); await fs.writeFile(files.submissionFile, JSON.stringify(submission(prepared, [summary(prepared.discussions[0], 'Replacement summary.')] )));
    const result = await importSummaries({ ...files, now: LATER }); const store = await readStore(files);
    assert.equal(result.replaced_count, 1); assert.equal(store.summaries[0].ai_summary, 'Replacement summary.'); assert.equal(store.summaries[0].source_text_sha256, hash('Edited source.')); assert.equal(store.summaries[0].imported_at, LATER);
  } finally { await fs.rm(files.directory, { recursive: true, force: true }); }
});

test('a failed replacement preserves the existing summary', async () => {
  const files = await fixture([record(URL_A, 'Original source.')]);
  try {
    const original = record(URL_A, 'Original source.'); let prepared = await writeBatchAndSubmission(files, [original], []); await fs.writeFile(files.submissionFile, JSON.stringify(submission(prepared, [summary(prepared.discussions[0], 'Original summary.')] ))); await importSummaries({ ...files, now: NOW }); const before = await fs.readFile(files.summaryStoreFile, 'utf8');
    const edited = record(URL_A, 'Edited source.'); await commitState(files.stateFile, state([edited])); prepared = await writeBatchAndSubmission(files, [edited], [], 'batch-2'); const stale = { ...summary(prepared.discussions[0]), source_text_sha256: hash('Original source.') }; await fs.writeFile(files.submissionFile, JSON.stringify(submission(prepared, [stale])));
    const result = await importSummaries({ ...files, now: LATER }); assert.equal(result.rejected_count, 1); assert.equal(result.summary_store_changed, false); assert.equal(await fs.readFile(files.summaryStoreFile, 'utf8'), before);
  } finally { await fs.rm(files.directory, { recursive: true, force: true }); }
});

test('a source edited after preparation rejects only its stale submission record', async () => {
  const original = record(URL_A, 'Original source.'); const files = await fixture([original]);
  try {
    const prepared = await writeBatchAndSubmission(files, [original], []); await commitState(files.stateFile, state([record(URL_A, 'Edited after preparation.')])); await fs.writeFile(files.submissionFile, JSON.stringify(submission(prepared, [summary(prepared.discussions[0])])));
    const result = await importSummaries({ ...files, now: NOW }); assert.deepEqual(result.rejection_reasons, { source_text_changed_since_preparation: 1 }); assert.equal(result.imported_count, 0); assert.equal(result.missing_count, 1);
  } finally { await fs.rm(files.directory, { recursive: true, force: true }); }
});

test('rejects a submitted discussion that has expired from the retained state', async () => {
  const source = record(URL_A); const files = await fixture([source]);
  try {
    const prepared = await writeBatchAndSubmission(files, [source], []); await commitState(files.stateFile, state([])); await fs.writeFile(files.submissionFile, JSON.stringify(submission(prepared, [summary(prepared.discussions[0])])));
    const result = await importSummaries({ ...files, now: NOW }); assert.deepEqual(result.rejection_reasons, { discussion_not_in_retained_state: 1 }); assert.equal(result.summary_store_changed, false);
  } finally { await fs.rm(files.directory, { recursive: true, force: true }); }
});

test('rejects an unauthorized URL while allowing valid submitted records', async () => {
  const files = await fixture();
  try {
    const prepared = await writeBatchAndSubmission(files, [record(URL_A)], []); const unauthorized = { canonical_discussion_url: URL_C, source_text_sha256: 'a'.repeat(64), ai_summary: 'Unauthorized summary.' }; await fs.writeFile(files.submissionFile, JSON.stringify(submission(prepared, [summary(prepared.discussions[0]), unauthorized])));
    const result = await importSummaries({ ...files, now: NOW }); assert.equal(result.imported_count, 1); assert.deepEqual(result.rejection_reasons, { url_not_in_prepared_batch: 1 });
  } finally { await fs.rm(files.directory, { recursive: true, force: true }); }
});

test('rejects structurally invalid fingerprints at the batch level without creating a store', async () => {
  const files = await fixture();
  try {
    const prepared = await writeBatchAndSubmission(files, [record(URL_A)], []); const invalid = { ...summary(prepared.discussions[0]), source_text_sha256: 'A'.repeat(64) }; await fs.writeFile(files.submissionFile, JSON.stringify(submission(prepared, [invalid])));
    await assert.rejects(() => importSummaries({ ...files, now: NOW }), /JSON Schema contract/); await assert.rejects(() => fs.access(files.summaryStoreFile));
  } finally { await fs.rm(files.directory, { recursive: true, force: true }); }
});

test('rejects malformed, incomplete, unsupported, and duplicate submission structures as a batch', async () => {
  const invalids = [
    '{broken',
    JSON.stringify({ schema_version: '1.0', batch_id: 'batch-1', summaries: [{}] }),
    JSON.stringify({ schema_version: '1.0', batch_id: 'batch-1', summaries: [], unexpected: true }),
    null,
  ];
  for (const content of invalids) {
    const files = await fixture();
    try {
      const prepared = await writeBatchAndSubmission(files, [record(URL_A)], []); const duplicate = JSON.stringify(submission(prepared, [summary(prepared.discussions[0]), { ...summary(prepared.discussions[0]), ai_summary: 'Different text.' }])); await fs.writeFile(files.submissionFile, content ?? duplicate);
      await assert.rejects(() => importSummaries({ ...files, now: NOW })); await assert.rejects(() => fs.access(files.summaryStoreFile));
    } finally { await fs.rm(files.directory, { recursive: true, force: true }); }
  }
});

test('does not overwrite a corrupted existing summary store', async () => {
  const files = await fixture();
  try {
    const prepared = await writeBatchAndSubmission(files, [record(URL_A)], []); await fs.writeFile(files.submissionFile, JSON.stringify(submission(prepared, [summary(prepared.discussions[0])]))); await fs.writeFile(files.summaryStoreFile, '{broken');
    await assert.rejects(() => importSummaries({ ...files, now: NOW }), /corrupt or unreadable/); assert.equal(await fs.readFile(files.summaryStoreFile, 'utf8'), '{broken');
  } finally { await fs.rm(files.directory, { recursive: true, force: true }); }
});

test('blocks import when a corrupt primary requires backup recovery and preserves all evidence', async () => {
  const files = await fixture();
  try {
    const prepared = await writeBatchAndSubmission(files, [record(URL_A)], []); await fs.writeFile(files.submissionFile, JSON.stringify(submission(prepared, [summary(prepared.discussions[0])])));
    const primary = '{corrupt primary'; const backup = JSON.stringify({ schema_version: '1.0', summaries: [stored(URL_C, 'Unrelated source.')] }); const pending = await fs.readFile(files.pendingBatchFile, 'utf8'); const submitted = await fs.readFile(files.submissionFile, 'utf8');
    await fs.writeFile(files.summaryStoreFile, primary); await fs.writeFile(`${files.summaryStoreFile}.backup`, backup);
    await assert.rejects(() => importSummaries({ ...files, now: NOW }), /Summary import blocked: the primary summary store could not be validated and a backup was loaded\. The backup may be missing newer summaries/);
    assert.equal(await fs.readFile(files.summaryStoreFile, 'utf8'), primary); assert.equal(await fs.readFile(`${files.summaryStoreFile}.backup`, 'utf8'), backup); assert.equal(await fs.readFile(files.pendingBatchFile, 'utf8'), pending); assert.equal(await fs.readFile(files.submissionFile, 'utf8'), submitted);
  } finally { await fs.rm(files.directory, { recursive: true, force: true }); }
});

test('blocks recovery even when the backup already contains the submitted summary', async () => {
  const files = await fixture();
  try {
    const prepared = await writeBatchAndSubmission(files, [record(URL_A)], []); const submittedSummary = summary(prepared.discussions[0]); const submitted = JSON.stringify(submission(prepared, [submittedSummary])); const primary = '{corrupt primary'; const backup = JSON.stringify({ schema_version: '1.0', summaries: [{ ...submittedSummary, imported_at: NOW }] });
    await fs.writeFile(files.submissionFile, submitted); await fs.writeFile(files.summaryStoreFile, primary); await fs.writeFile(`${files.summaryStoreFile}.backup`, backup);
    await assert.rejects(() => importSummaries({ ...files, now: LATER }), /Summary import blocked/);
    assert.equal(await fs.readFile(files.summaryStoreFile, 'utf8'), primary); assert.equal(await fs.readFile(`${files.summaryStoreFile}.backup`, 'utf8'), backup);
  } finally { await fs.rm(files.directory, { recursive: true, force: true }); }
});

test('uses a valid primary normally when a separate valid backup exists', async () => {
  const files = await fixture();
  try {
    const prepared = await writeBatchAndSubmission(files, [record(URL_A)], []); await fs.writeFile(files.submissionFile, JSON.stringify(submission(prepared, [summary(prepared.discussions[0])])));
    await fs.writeFile(files.summaryStoreFile, JSON.stringify({ schema_version: '1.0', summaries: [stored(URL_C, 'Primary-only source.')] })); await fs.writeFile(`${files.summaryStoreFile}.backup`, JSON.stringify({ schema_version: '1.0', summaries: [{ ...summary(prepared.discussions[0]), imported_at: NOW }] }));
    const result = await importSummaries({ ...files, now: LATER }); const store = await readStore(files);
    assert.equal(result.success, true); assert.equal(result.summary_store_status, 'primary_valid'); assert.equal(result.summary_store_recovered_from_backup, false); assert.equal(result.imported_count, 1); assert.equal(store.summaries.length, 2);
  } finally { await fs.rm(files.directory, { recursive: true, force: true }); }
});

test('preserves existing unrelated summaries and remains compatible with preparation inventory loading', async () => {
  const files = await fixture();
  try {
    const prepared = await writeBatchAndSubmission(files, [record(URL_A)], []); await fs.writeFile(files.submissionFile, JSON.stringify(submission(prepared, [summary(prepared.discussions[0])]))); const existing = { schema_version: '1.0', summaries: [stored(URL_C, 'Unrelated source.')] }; await fs.writeFile(files.summaryStoreFile, JSON.stringify(existing));
    await importSummaries({ ...files, now: NOW }); const store = await readStore(files); const inventory = await loadSummaryInventory(files.summaryStoreFile);
    assert.equal(store.summaries.length, 2); assert.deepEqual(store.summaries.find((item) => item.canonical_discussion_url === URL_C), existing.summaries[0]); assert.equal(inventory.summaries.size, 2);
  } finally { await fs.rm(files.directory, { recursive: true, force: true }); }
});

test('a simulated commit failure leaves the previous valid store recoverable', async () => {
  const files = await fixture();
  try {
    const originalStore = { schema_version: '1.0', summaries: [stored(URL_C, 'Unrelated source.')] }; await fs.writeFile(files.summaryStoreFile, JSON.stringify(originalStore)); const prepared = await writeBatchAndSubmission(files, [record(URL_A)], []); await fs.writeFile(files.submissionFile, JSON.stringify(submission(prepared, [summary(prepared.discussions[0])])));
    const fileSystem = { ...fs, async rename(source, destination) { if (destination === files.summaryStoreFile && String(source).endsWith('.tmp')) throw new Error('simulated commit failure'); return fs.rename(source, destination); } };
    await assert.rejects(() => importSummaries({ ...files, fileSystem, now: NOW }), /simulated commit failure/); assert.deepEqual(await readStore(files), originalStore);
  } finally { await fs.rm(files.directory, { recursive: true, force: true }); }
});

test('concurrent imports serialize summary-store updates without losing either record', async () => {
  const records = [record(URL_A), record(URL_B, 'Second source.', 2)]; const files = await fixture(records);
  try {
    const first = batch([records[0]], 'batch-a'); const second = batch([records[1]], 'batch-b'); const firstPending = path.join(files.workspaceDirectory, 'first-pending.json'); const firstSubmission = path.join(files.workspaceDirectory, 'first-submission.json'); const secondPending = path.join(files.workspaceDirectory, 'second-pending.json'); const secondSubmission = path.join(files.workspaceDirectory, 'second-submission.json');
    await Promise.all([fs.writeFile(firstPending, JSON.stringify(first)), fs.writeFile(firstSubmission, JSON.stringify(submission(first, [summary(first.discussions[0])]))), fs.writeFile(secondPending, JSON.stringify(second)), fs.writeFile(secondSubmission, JSON.stringify(submission(second, [summary(second.discussions[0])])))]);
    const [left, right] = await Promise.all([importSummaries({ ...files, pendingBatchFile: firstPending, submissionFile: firstSubmission, now: NOW }), importSummaries({ ...files, pendingBatchFile: secondPending, submissionFile: secondSubmission, now: NOW })]);
    assert.equal(left.imported_count + right.imported_count, 2); assert.equal((await readStore(files)).summaries.length, 2);
  } finally { await fs.rm(files.directory, { recursive: true, force: true }); }
});
