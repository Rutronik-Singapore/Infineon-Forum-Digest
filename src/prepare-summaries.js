import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalDiscussionUrl, isSourceDiscussionUrl, loadState } from './persistent-state.js';
import { validateSummaryStore } from './summary-store.js';

export const SUMMARY_CONTRACT_VERSION = '1.0';

const AGENT_RULES = `# Summarization Agent Rules

## Permitted actions

The AI agent may read \`SUMMARIZATION_INSTRUCTIONS.md\`, this file, and
\`pending-summaries.json\`. It may generate English summaries using only supplied original-post
text, create or replace \`summary-submission.json\` with a submission matching the prepared batch,
and report incomplete or unsuccessful summarization.

## Prohibited actions

The AI agent must not modify collector state, checkpoints, \`persistent-state.json\`,
\`review-state.json\`, the authoritative summary store, source code in \`src/\`, files in
\`schemas/\`, the root or workspace summarization instructions, the prepared batch, FAE decisions,
or unrelated project files. It must not run live collection, browse the live forum, invoke the
importer without separately trusted authorization, or change these rules. Its only normal write is
\`summary-submission.json\`.

Markdown instructions are operational rules, not an operating-system-enforced permission boundary.
Filesystem permissions and an agent sandbox are optional independent safeguards.
`;

function submissionSummaryRecordIsValid(record) {
  return record && typeof record === 'object' && !Array.isArray(record)
    && Object.keys(record).every((key) => ['canonical_discussion_url', 'source_text_sha256', 'ai_summary'].includes(key))
    && isSourceDiscussionUrl(record.canonical_discussion_url)
    && canonicalDiscussionUrl(record.canonical_discussion_url) === record.canonical_discussion_url
    && /^[a-f0-9]{64}$/.test(record.source_text_sha256)
    && typeof record.ai_summary === 'string' && /\S/.test(record.ai_summary);
}

function sha256(value) {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export async function loadSummaryInventory(summaryStoreFile, fileSystem = fs) {
  let text;
  try { text = await fileSystem.readFile(summaryStoreFile, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return { kind: 'absent', summaries: new Map() }; throw new Error(`Summary store is unreadable: ${error.message}`, { cause: error }); }
  let store;
  try { store = JSON.parse(text); } catch (error) { throw new Error(`Summary store is not valid JSON: ${error.message}`, { cause: error }); }
  try { validateSummaryStore(store); } catch (error) { throw new Error(`Summary store has an unsupported format: ${error.message}`, { cause: error }); }
  const summaries = new Map();
  for (const record of store.summaries) {
    summaries.set(record.canonical_discussion_url, record);
  }
  return { kind: 'existing', summaries };
}

export function buildPendingBatch(records, summaries) {
  const excluded = {};
  const pending = [];
  const seen = new Set();
  const exclude = (reason) => { excluded[reason] = (excluded[reason] ?? 0) + 1; };
  for (const record of records) {
    const url = canonicalDiscussionUrl(record?.discussion_url?.value);
    if (!url || !isSourceDiscussionUrl(url) || seen.has(url)) { exclude('invalid_or_duplicate_discussion_url'); continue; }
    seen.add(url);
    if (record.collection_status !== 'complete' || record.original_post?.state !== 'extracted') { exclude('original_post_not_extracted'); continue; }
    const text = record.original_post?.text;
    if (typeof text !== 'string' || !text.trim()) { exclude('original_post_text_missing_or_empty'); continue; }
    const fingerprint = sha256(text);
    if (summaries.get(url)?.source_text_sha256 === fingerprint) continue;
    pending.push({ canonical_discussion_url: url, source_text_sha256: fingerprint, original_post_text: text });
  }
  pending.sort((left, right) => left.canonical_discussion_url < right.canonical_discussion_url ? -1 : left.canonical_discussion_url > right.canonical_discussion_url ? 1 : 0);
  const batchId = `summary-batch-${sha256(JSON.stringify(pending.map(({ canonical_discussion_url, source_text_sha256 }) => ({ canonical_discussion_url, source_text_sha256 })))).slice(0, 24)}`;
  return { batch: { schema_version: SUMMARY_CONTRACT_VERSION, batch_id: batchId, discussions: pending }, excluded };
}

let temporarySequence = 0;

async function stageFile(file, content, fileSystem = fs, validate = () => {}) {
  await fileSystem.mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}-${temporarySequence += 1}.tmp`;
  const handle = await fileSystem.open(temporary, 'wx');
  try { await handle.writeFile(content, 'utf8'); await handle.sync(); } finally { await handle.close(); }
  try { validate(await fileSystem.readFile(temporary, 'utf8')); } catch (error) { await fileSystem.rm(temporary, { force: true }).catch(() => {}); throw error; }
  return temporary;
}

async function commitStagedFile(file, temporary, fileSystem = fs) {
  const backup = `${file}.backup`;
  let staged = false;
  let committed = false;
  try {
    try { await fileSystem.readFile(backup, 'utf8'); throw new Error(`Workspace backup requires investigation: ${backup}`); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    try { await fileSystem.rename(file, backup); staged = true; } catch (error) { if (error.code !== 'ENOENT') throw error; }
    await fileSystem.rename(temporary, file);
    committed = true;
  } catch (error) {
    if (staged) { await fileSystem.rename(backup, file).catch(() => {}); }
    throw error;
  } finally {
    await fileSystem.rm(temporary, { force: true }).catch(() => {});
    if (committed) await fileSystem.rm(backup, { force: true }).catch(() => {});
  }
}

async function replaceFile(file, content, fileSystem = fs, validate = () => {}) {
  const temporary = await stageFile(file, content, fileSystem, validate);
  return commitStagedFile(file, temporary, fileSystem);
}

async function fileContentEquals(file, content, fileSystem = fs) {
  try { return (await fileSystem.readFile(file, 'utf8')) === content; }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

function inspectSubmission(text, batch) {
  let submission;
  try { submission = JSON.parse(text); } catch { return { kind: 'invalid', label: 'unverified', reason: 'malformed_json' }; }
  const label = typeof submission?.batch_id === 'string' && submission.batch_id ? submission.batch_id : 'unverified';
  if (!submission || typeof submission !== 'object' || Array.isArray(submission) || Object.keys(submission).some((key) => !['schema_version', 'batch_id', 'summaries'].includes(key)) || submission.schema_version !== SUMMARY_CONTRACT_VERSION || typeof submission.batch_id !== 'string' || !submission.batch_id || !Array.isArray(submission.summaries)) {
    return { kind: 'invalid', label, reason: 'invalid_structure' };
  }
  const seen = new Set();
  for (const summary of submission.summaries) {
    if (!submissionSummaryRecordIsValid(summary) || seen.has(summary.canonical_discussion_url)) return { kind: 'invalid', label, reason: 'invalid_summary_record' };
    seen.add(summary.canonical_discussion_url);
  }
  if (submission.batch_id !== batch.batch_id) return { kind: 'different_batch', label: submission.batch_id };
  const prepared = new Map(batch.discussions.map((record) => [record.canonical_discussion_url, record.source_text_sha256]));
  for (const summary of submission.summaries) {
    if (prepared.get(summary.canonical_discussion_url) !== summary.source_text_sha256) return { kind: 'invalid', label, reason: 'records_do_not_match_batch' };
  }
  return { kind: seen.size === prepared.size ? 'valid_complete' : 'valid_partial', label, summary_count: seen.size };
}

async function archiveSubmission(workspaceDirectory, category, fileSystem = fs) {
  const submission = path.join(workspaceDirectory, 'summary-submission.json');
  const content = await fileSystem.readFile(submission);
  const inspection = inspectSubmission(content.toString('utf8'), { batch_id: '', discussions: [] });
  const label = String(inspection.label ?? 'unverified').replace(/[^a-z0-9_-]/gi, '-').slice(0, 80) || 'unverified';
  const archiveDirectory = path.join(workspaceDirectory, 'submission-archive', category === 'quarantine' ? 'quarantine' : '');
  await fileSystem.mkdir(archiveDirectory, { recursive: true });
  for (let index = 1; ; index += 1) {
    const archived = path.join(archiveDirectory, `summary-submission-${label}-${index}.json`);
    const temporary = path.join(archiveDirectory, `.summary-submission-${label}-${process.pid}-${temporarySequence += 1}.tmp`);
    try {
      const handle = await fileSystem.open(temporary, 'wx');
      try { await handle.writeFile(content); await handle.sync(); } finally { await handle.close(); }
      await fileSystem.link(temporary, archived);
      await fileSystem.rm(temporary, { force: true });
      try { await fileSystem.rm(submission); } catch (error) { throw new Error(`Archived submission at ${archived}, but could not remove the active copy: ${error.message}`, { cause: error }); }
      return archived;
    } catch (error) {
      await fileSystem.rm(temporary, { force: true }).catch(() => {});
      if (error.code === 'EEXIST') continue;
      throw error;
    }
  }
}

export async function prepareSummaries({
  stateFile = path.resolve('output/persistent-state.json'),
  summaryStoreFile = path.resolve('output/summaries.json'),
  workspaceDirectory = path.resolve('agent-workspace'),
  instructionsFile = path.resolve('SUMMARIZATION_INSTRUCTIONS.md'),
  fileSystem = fs,
} = {}) {
  const [loadedState, inventory, instructions] = await Promise.all([loadState(stateFile, fileSystem), loadSummaryInventory(summaryStoreFile, fileSystem), fileSystem.readFile(instructionsFile, 'utf8')]);
  if (loadedState.kind !== 'existing') throw new Error('Persistent collector state is unavailable; cannot prepare summaries.');
  const { batch, excluded } = buildPendingBatch(loadedState.state.records, inventory.summaries);
  const instructionsTarget = path.join(workspaceDirectory, 'SUMMARIZATION_INSTRUCTIONS.md');
  const rulesTarget = path.join(workspaceDirectory, 'SUMMARIZATION_AGENT_RULES.md');
  const pendingTarget = path.join(workspaceDirectory, 'pending-summaries.json');
  const pendingContent = `${JSON.stringify(batch, null, 2)}\n`;
  const pendingTemporary = (await fileContentEquals(pendingTarget, pendingContent, fileSystem)) ? null : await stageFile(pendingTarget, pendingContent, fileSystem, (text) => {
      const parsed = JSON.parse(text);
      if (parsed.schema_version !== SUMMARY_CONTRACT_VERSION || !Array.isArray(parsed.discussions)) throw new Error('Prepared batch validation failed.');
    });
  try {
    await replaceFile(instructionsTarget, instructions, fileSystem);
    await replaceFile(rulesTarget, AGENT_RULES, fileSystem);
    const submissionFile = path.join(workspaceDirectory, 'summary-submission.json');
    let submission = { kind: 'missing' };
    try { submission = inspectSubmission(await fileSystem.readFile(submissionFile, 'utf8'), batch); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    let archivedSubmission = null;
    if (submission.kind === 'different_batch') archivedSubmission = await archiveSubmission(workspaceDirectory, 'archive', fileSystem);
    if (submission.kind === 'invalid') archivedSubmission = await archiveSubmission(workspaceDirectory, 'quarantine', fileSystem);
    if (pendingTemporary) await commitStagedFile(pendingTarget, pendingTemporary, fileSystem);
    return { success: true, work_required: batch.discussions.length > 0, batch_id: batch.batch_id, discussion_count: batch.discussions.length, excluded, summary_inventory: inventory.kind, submission_status: submission.kind, archived_submission: archivedSubmission };
  } catch (error) {
    if (pendingTemporary) await fileSystem.rm(pendingTemporary, { force: true }).catch(() => {});
    throw error;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(await prepareSummaries())); }
  catch (error) { console.error(JSON.stringify({ success: false, error: error.message })); process.exitCode = 1; }
}
