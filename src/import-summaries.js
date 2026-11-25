import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { canonicalDiscussionUrl, isSourceDiscussionUrl, loadState } from './persistent-state.js';
import { SUMMARY_CONTRACT_VERSION } from './prepare-summaries.js';
import { SUMMARY_STORE_SCHEMA_VERSION, commitSummaryStore, loadSummaryStore, validateSummaryStore, withSummaryStoreLock } from './summary-store.js';
import { singaporeIsoTimestamp } from './timestamps.js';

const require = createRequire(import.meta.url);
const Ajv2020 = require('ajv/dist/2020').default;
const addFormats = require('ajv-formats').default;
const submissionSchema = require('../schemas/summary-submission.schema.json');
const ajv = new Ajv2020({ allErrors: true, strict: true });
addFormats(ajv);
const validateSubmissionSchema = ajv.compile(submissionSchema);

function sha256(value) {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function parseJson(text, description) {
  try { return JSON.parse(text); } catch (error) { throw new Error(`${description} is not valid JSON: ${error.message}`, { cause: error }); }
}

function schemaFailure() {
  return validateSubmissionSchema.errors?.map((error) => `${error.instancePath || '/'} ${error.message}`).join('; ') || 'does not match the submission schema';
}

function validatePendingBatch(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 3 || Object.keys(value).some((key) => !['schema_version', 'batch_id', 'discussions'].includes(key)) || value.schema_version !== SUMMARY_CONTRACT_VERSION || typeof value.batch_id !== 'string' || !value.batch_id || !Array.isArray(value.discussions)) {
    throw new Error('Prepared batch has an unsupported format.');
  }
  const records = new Map();
  for (const discussion of value.discussions) {
    if (!discussion || typeof discussion !== 'object' || Array.isArray(discussion) || Object.keys(discussion).length !== 3 || Object.keys(discussion).some((key) => !['canonical_discussion_url', 'source_text_sha256', 'original_post_text'].includes(key)) || !isSourceDiscussionUrl(discussion.canonical_discussion_url) || canonicalDiscussionUrl(discussion.canonical_discussion_url) !== discussion.canonical_discussion_url || !/^[a-f0-9]{64}$/.test(discussion.source_text_sha256) || typeof discussion.original_post_text !== 'string' || !discussion.original_post_text.trim() || sha256(discussion.original_post_text) !== discussion.source_text_sha256 || records.has(discussion.canonical_discussion_url)) {
      throw new Error('Prepared batch contains an invalid discussion record.');
    }
    records.set(discussion.canonical_discussion_url, discussion);
  }
  return { batch_id: value.batch_id, records };
}

function validateSubmissionDocument(value, pending) {
  if (!validateSubmissionSchema(value)) throw new Error(`Submission violates the JSON Schema contract: ${schemaFailure()}`);
  if (value.batch_id !== pending.batch_id) throw new Error('Submission batch_id does not match the prepared batch.');
  const seen = new Set();
  for (const summary of value.summaries) {
    if (seen.has(summary.canonical_discussion_url)) throw new Error(`Submission contains duplicate canonical URL: ${summary.canonical_discussion_url}`);
    seen.add(summary.canonical_discussion_url);
  }
  return value;
}

function retainedRecordsByUrl(state) {
  return new Map(state.records.map((record) => [canonicalDiscussionUrl(record.discussion_url.value), record]));
}

function applySubmission({ submission, pending, retainedRecords, store, now }) {
  const existing = new Map(store.summaries.map((summary) => [summary.canonical_discussion_url, summary]));
  const rejections = [];
  const acceptedUrls = new Set();
  let importedCount = 0;
  let replacedCount = 0;
  let unchangedCount = 0;
  for (const summary of submission.summaries) {
    const prepared = pending.records.get(summary.canonical_discussion_url);
    if (!prepared) { rejections.push({ canonical_discussion_url: summary.canonical_discussion_url, reason: 'url_not_in_prepared_batch' }); continue; }
    if (summary.source_text_sha256 !== prepared.source_text_sha256) { rejections.push({ canonical_discussion_url: summary.canonical_discussion_url, reason: 'fingerprint_does_not_match_prepared_batch' }); continue; }
    const current = retainedRecords.get(summary.canonical_discussion_url);
    if (!current) { rejections.push({ canonical_discussion_url: summary.canonical_discussion_url, reason: 'discussion_not_in_retained_state' }); continue; }
    const text = current.original_post?.text;
    if (current.collection_status !== 'complete' || current.original_post?.state !== 'extracted' || typeof text !== 'string' || !text.trim()) { rejections.push({ canonical_discussion_url: summary.canonical_discussion_url, reason: 'current_original_post_unusable' }); continue; }
    if (sha256(text) !== summary.source_text_sha256) { rejections.push({ canonical_discussion_url: summary.canonical_discussion_url, reason: 'source_text_changed_since_preparation' }); continue; }
    acceptedUrls.add(summary.canonical_discussion_url);
    const previous = existing.get(summary.canonical_discussion_url);
    if (previous?.source_text_sha256 === summary.source_text_sha256) { unchangedCount += 1; continue; }
    existing.set(summary.canonical_discussion_url, { canonical_discussion_url: summary.canonical_discussion_url, source_text_sha256: summary.source_text_sha256, ai_summary: summary.ai_summary, imported_at: now });
    if (previous) replacedCount += 1;
    else importedCount += 1;
  }
  const rejectionReasons = Object.fromEntries(rejections.reduce((counts, rejection) => counts.set(rejection.reason, (counts.get(rejection.reason) ?? 0) + 1), new Map()));
  const next = { schema_version: SUMMARY_STORE_SCHEMA_VERSION, summaries: [...existing.values()].sort((left, right) => left.canonical_discussion_url.localeCompare(right.canonical_discussion_url)) };
  validateSummaryStore(next);
  return { next, importedCount, replacedCount, unchangedCount, rejections, rejectionReasons, missingCount: [...pending.records.keys()].filter((url) => !acceptedUrls.has(url)).length, changed: importedCount + replacedCount > 0 };
}

export async function importSummaries({
  pendingBatchFile = path.resolve('agent-workspace/pending-summaries.json'),
  submissionFile = path.resolve('agent-workspace/summary-submission.json'),
  stateFile = path.resolve('output/persistent-state.json'),
  summaryStoreFile = path.resolve('output/summaries.json'),
  fileSystem = fs,
  now = singaporeIsoTimestamp(),
} = {}) {
  const [pendingText, submissionText, loadedState] = await Promise.all([
    fileSystem.readFile(pendingBatchFile, 'utf8'),
    fileSystem.readFile(submissionFile, 'utf8'),
    loadState(stateFile, fileSystem),
  ]);
  if (loadedState.kind !== 'existing') throw new Error('Persistent collector state is unavailable; cannot import summaries.');
  const pending = validatePendingBatch(parseJson(pendingText, 'Prepared batch'));
  const submission = validateSubmissionDocument(parseJson(submissionText, 'Submission'), pending);
  const retainedRecords = retainedRecordsByUrl(loadedState.state);
  return withSummaryStoreLock(summaryStoreFile, async () => {
    const loadedStore = await loadSummaryStore(summaryStoreFile, fileSystem);
    if (loadedStore.recovered_from_backup) {
      throw new Error('Summary import blocked: the primary summary store could not be validated and a backup was loaded. The backup may be missing newer summaries. Inspect and reconcile the summary-store files before retrying.');
    }
    const result = applySubmission({ submission, pending, retainedRecords, store: loadedStore.store, now });
    if (result.changed) await commitSummaryStore(summaryStoreFile, result.next, fileSystem);
    return {
      success: true,
      batch_id: pending.batch_id,
      submitted_count: submission.summaries.length,
      imported_count: result.importedCount,
      replaced_count: result.replacedCount,
      unchanged_count: result.unchangedCount,
      rejected_count: result.rejections.length,
      missing_count: result.missingCount,
      rejection_reasons: result.rejectionReasons,
      rejections: result.rejections,
      summary_store_changed: result.changed,
      summary_store_status: loadedStore.kind === 'new' ? 'absent' : 'primary_valid',
      summary_store_recovered_from_backup: Boolean(loadedStore.recovered_from_backup),
    };
  }, { fileSystem });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(await importSummaries())); }
  catch (error) { console.error(JSON.stringify({ success: false, error: error.message })); process.exitCode = 1; }
}
