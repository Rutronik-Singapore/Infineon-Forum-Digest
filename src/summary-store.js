import fs from 'node:fs/promises';
import path from 'node:path';
import { canonicalDiscussionUrl, isSourceDiscussionUrl } from './persistent-state.js';
import { singaporeFilenameTimestamp } from './timestamps.js';

export const SUMMARY_STORE_SCHEMA_VERSION = '1.0';

function validSingaporeTimestamp(value) {
  return typeof value === 'string' && value.endsWith('+08:00') && !Number.isNaN(Date.parse(value));
}

export function validateSummaryStoreRecord(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) throw new Error('Summary store record is invalid.');
  const expected = ['canonical_discussion_url', 'source_text_sha256', 'ai_summary', 'imported_at'];
  if (Object.keys(record).length !== expected.length || Object.keys(record).some((key) => !expected.includes(key))) throw new Error('Summary store record has unsupported fields.');
  if (!isSourceDiscussionUrl(record.canonical_discussion_url) || canonicalDiscussionUrl(record.canonical_discussion_url) !== record.canonical_discussion_url) throw new Error('Summary store record URL is invalid.');
  if (typeof record.source_text_sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(record.source_text_sha256)) throw new Error('Summary store record fingerprint is invalid.');
  if (typeof record.ai_summary !== 'string' || !/\S/.test(record.ai_summary)) throw new Error('Summary store record summary is invalid.');
  if (!validSingaporeTimestamp(record.imported_at)) throw new Error('Summary store record imported_at is invalid.');
  return record;
}

export function validateSummaryStore(store) {
  if (!store || typeof store !== 'object' || Array.isArray(store)) throw new Error('Summary store must be an object.');
  if (Object.keys(store).length !== 2 || Object.keys(store).some((key) => !['schema_version', 'summaries'].includes(key))) throw new Error('Summary store has unsupported fields.');
  if (store.schema_version !== SUMMARY_STORE_SCHEMA_VERSION) throw new Error(`Unsupported summary-store schema version: ${store.schema_version}.`);
  if (!Array.isArray(store.summaries)) throw new Error('Summary store summaries must be an array.');
  const seen = new Set();
  for (const record of store.summaries) {
    validateSummaryStoreRecord(record);
    if (seen.has(record.canonical_discussion_url)) throw new Error(`Summary store contains duplicate URL: ${record.canonical_discussion_url}`);
    seen.add(record.canonical_discussion_url);
  }
  return store;
}

export async function loadSummaryStore(summaryStoreFile, fileSystem = fs) {
  try {
    return { kind: 'existing', store: validateSummaryStore(JSON.parse(await fileSystem.readFile(summaryStoreFile, 'utf8'))) };
  } catch (error) {
    const primaryMissing = error.code === 'ENOENT';
    try {
      return { kind: 'existing', store: validateSummaryStore(JSON.parse(await fileSystem.readFile(`${summaryStoreFile}.backup`, 'utf8'))), recovered_from_backup: true };
    } catch (backupError) {
      if (primaryMissing && backupError.code === 'ENOENT') return { kind: 'new', store: { schema_version: SUMMARY_STORE_SCHEMA_VERSION, summaries: [] } };
      if (backupError.code === 'ENOENT') throw new Error(`Summary store is corrupt or unreadable: ${error.message}`);
      throw new Error(`Summary store backup is corrupt or unreadable: ${backupError.message}`);
    }
  }
}

let temporarySequence = 0;

export async function commitSummaryStore(summaryStoreFile, store, fileSystem = fs) {
  validateSummaryStore(store);
  await fileSystem.mkdir(path.dirname(summaryStoreFile), { recursive: true });
  const temporaryFile = `${summaryStoreFile}.${singaporeFilenameTimestamp()}-${process.pid}-${temporarySequence += 1}.tmp`;
  const backupFile = `${summaryStoreFile}.backup`;
  let previousStaged = false;
  let committed = false;
  try {
    const handle = await fileSystem.open(temporaryFile, 'wx');
    try { await handle.writeFile(`${JSON.stringify(store, null, 2)}\n`, 'utf8'); await handle.sync(); } finally { await handle.close(); }
    validateSummaryStore(JSON.parse(await fileSystem.readFile(temporaryFile, 'utf8')));
    try { validateSummaryStore(JSON.parse(await fileSystem.readFile(summaryStoreFile, 'utf8'))); }
    catch (error) { if (error.code !== 'ENOENT') throw new Error(`Refusing to replace an invalid summary store: ${error.message}`, { cause: error }); }
    try { await fileSystem.rename(summaryStoreFile, backupFile); previousStaged = true; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    await fileSystem.rename(temporaryFile, summaryStoreFile);
    validateSummaryStore(JSON.parse(await fileSystem.readFile(summaryStoreFile, 'utf8')));
    committed = true;
  } catch (error) {
    if (previousStaged && !committed) { await fileSystem.rm(summaryStoreFile, { force: true }).catch(() => {}); await fileSystem.rename(backupFile, summaryStoreFile).catch(() => {}); }
    throw error;
  } finally {
    await fileSystem.rm(temporaryFile, { force: true }).catch(() => {});
    if (committed) await fileSystem.rm(backupFile, { force: true }).catch(() => {});
  }
}

const LOCK_WAIT_MS = 5_000;
const LOCK_RETRY_MS = 50;

export function summaryStoreLockFile(summaryStoreFile) {
  return `${summaryStoreFile}.lock`;
}

export async function withSummaryStoreLock(summaryStoreFile, work, { fileSystem = fs, maxWaitMs = LOCK_WAIT_MS } = {}) {
  const lockFile = summaryStoreLockFile(summaryStoreFile);
  const deadline = Date.now() + maxWaitMs;
  let handle;
  while (!handle) {
    try { handle = await fileSystem.open(lockFile, 'wx'); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (Date.now() >= deadline) throw new Error(`Summary store is busy: could not acquire ${lockFile} within ${maxWaitMs}ms.`);
      await new Promise((resolve) => setTimeout(resolve, LOCK_RETRY_MS));
    }
  }
  try {
    await handle.writeFile(`${process.pid}\n`, 'utf8'); await handle.sync();
    return await work();
  } finally {
    await handle.close();
    await fileSystem.rm(lockFile, { force: true });
  }
}
