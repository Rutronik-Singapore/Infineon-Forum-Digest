import fs from 'node:fs/promises';
import path from 'node:path';
import { singaporeFilenameTimestamp, singaporeIsoTimestamp } from './timestamps.js';

export const STATE_SCHEMA_VERSION = 1;
export const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

export function canonicalDiscussionUrl(value) {
  if (typeof value !== 'string' || !value) return null;
  try {
    const url = new URL(value);
    url.hash = '';
    return url.toString();
  } catch {
    return null;
  }
}

export function isSourceDiscussionUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:'
      && url.hostname.toLowerCase() === 'community.infineon.com'
      && /^\/t5\/.+\/td-p\/[^/]+$/i.test(url.pathname);
  } catch {
    return false;
  }
}

const REQUIRED_METADATA_FIELDS = ['topic', 'title', 'posted_date', 'author', 'discussion_url'];

function validateField(field, name, { allowAbsent = false } = {}) {
  if (!field || typeof field !== 'object') throw new Error(`Record ${name} field is missing.`);
  if (field.state === 'extracted' && typeof field.value === 'string' && field.value) return;
  if (allowAbsent && field.state === 'absent' && field.value === null) return;
  throw new Error(`Record ${name} field is not a valid extracted value.`);
}

function validateSingaporeTimestamp(value, name) {
  if (typeof value !== 'string' || !value.endsWith('+08:00') || Number.isNaN(Date.parse(value))) {
    throw new Error(`${name} is invalid.`);
  }
}

export function validateObservedRecord(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) throw new Error('Collected record is invalid.');
  for (const name of REQUIRED_METADATA_FIELDS) validateField(record[name], name);
  validateField(record.discussion_status, 'discussion_status', { allowAbsent: true });
  if (!isSourceDiscussionUrl(record.discussion_url.value)) throw new Error('Collected record discussion URL is not a valid Infineon discussion URL.');
  if (typeof record.exclude_from_digest !== 'boolean') throw new Error('Collected record solved exclusion flag is invalid.');
  if (!Number.isInteger(record.originating_page) || !Number.isInteger(record.position)) throw new Error('Collected record page position is invalid.');
  return record;
}

export function validateState(state) {
  if (!state || typeof state !== 'object' || Array.isArray(state)) throw new Error('State must be an object.');
  if (state.schema_version !== STATE_SCHEMA_VERSION) throw new Error(`Unsupported state schema version: ${state.schema_version}.`);
  if (state.initialized !== true) throw new Error('State is not initialized.');
  if (!isSourceDiscussionUrl(state.checkpoint_url)) throw new Error('State checkpoint_url is missing or invalid.');
  validateSingaporeTimestamp(state.last_successful_collection_at, 'State last_successful_collection_at');
  if (!Array.isArray(state.records)) throw new Error('State records must be an array.');
  const seenUrls = new Set();
  for (const record of state.records) {
    validateObservedRecord(record);
    if (record.collection_status !== 'complete') throw new Error('State contains a record without a complete original post collection.');
    if (!record.original_post || record.original_post.state !== 'extracted' || typeof record.original_post.text !== 'string' || typeof record.original_post.html !== 'string') {
      throw new Error('State contains a record with invalid original post content.');
    }
    validateSingaporeTimestamp(record.first_extracted_at, 'State record first_extracted_at');
    validateSingaporeTimestamp(record.last_extracted_at, 'State record last_extracted_at');
    if (Date.parse(record.first_extracted_at) > Date.parse(record.last_extracted_at)) throw new Error('State record extraction timestamps are inconsistent.');
    if (Date.parse(record.last_extracted_at) > Date.parse(state.last_successful_collection_at)) throw new Error('State record extraction timestamp is later than the last successful collection.');
    const canonical = canonicalDiscussionUrl(record.discussion_url.value);
    if (seenUrls.has(canonical)) throw new Error('State contains duplicate canonical discussion URLs.');
    seenUrls.add(canonical);
  }
  return state;
}

export async function loadState(stateFile, fileSystem = fs) {
  try {
    return { kind: 'existing', state: validateState(JSON.parse(await fileSystem.readFile(stateFile, 'utf8'))) };
  } catch (error) {
    const originalMissing = error.code === 'ENOENT';
    try {
      return { kind: 'existing', state: validateState(JSON.parse(await fileSystem.readFile(`${stateFile}.backup`, 'utf8'))), recovered_from_backup: true };
    } catch (backupError) {
      if (backupError.code === 'ENOENT' && originalMissing) return { kind: 'new' };
      if (backupError.code === 'ENOENT') throw new Error(`Persistent state is corrupt or unreadable: ${error.message}`);
      throw new Error(`Persistent state backup is corrupt or unreadable: ${backupError.message}`);
    }
  }
}

export async function commitState(stateFile, state, fileSystem = fs) {
  validateState(state);
  await fileSystem.mkdir(path.dirname(stateFile), { recursive: true });
  const temporaryFile = `${stateFile}.${singaporeFilenameTimestamp()}-${process.pid}.tmp`;
  const backupFile = `${stateFile}.backup`;
  let previousStaged = false;
  let committed = false;
  try {
    const temporaryHandle = await fileSystem.open(temporaryFile, 'wx');
    try {
      await temporaryHandle.writeFile(`${JSON.stringify(state, null, 2)}\n`, 'utf8');
      await temporaryHandle.sync();
    } finally {
      await temporaryHandle.close();
    }
    validateState(JSON.parse(await fileSystem.readFile(temporaryFile, 'utf8')));
    const primary = await fileSystem.readFile(stateFile, 'utf8').then((text) => ({ exists: true, valid: true, state: validateState(JSON.parse(text)) })).catch((error) => ({ exists: error.code !== 'ENOENT', valid: false }));
    if (primary.exists && primary.valid) {
      await fileSystem.rm(backupFile, { force: true });
      await fileSystem.rename(stateFile, backupFile);
      previousStaged = true;
    } else if (primary.exists) {
      // A valid backup is retained by loadState after an interrupted replace.
      await fileSystem.rm(stateFile, { force: true });
    }
    await fileSystem.rename(temporaryFile, stateFile);
    validateState(JSON.parse(await fileSystem.readFile(stateFile, 'utf8')));
    committed = true;
  } catch (error) {
    if (previousStaged && !committed) {
      await fileSystem.rm(stateFile, { force: true }).catch(() => {});
      await fileSystem.rename(backupFile, stateFile).catch(() => {});
    }
    throw error;
  } finally {
    await fileSystem.rm(temporaryFile, { force: true }).catch(() => {});
    if (committed) await fileSystem.rm(backupFile, { force: true }).catch(() => {});
  }
}

function validEarlier(first, second) {
  return Date.parse(first) <= Date.parse(second) ? first : second;
}

export function mergeRecords(existingRecords, observedRecords, now = singaporeIsoTimestamp()) {
  const byUrl = new Map();
  for (const record of existingRecords) {
    const key = canonicalDiscussionUrl(record.discussion_url?.value);
    if (!key) throw new Error('Existing record discussion URL is invalid.');
    const previous = byUrl.get(key);
    if (!previous || Date.parse(record.first_extracted_at) < Date.parse(previous.first_extracted_at)) byUrl.set(key, record);
  }

  const failures = [];
  for (const observed of observedRecords) {
    validateObservedRecord(observed);
    const key = canonicalDiscussionUrl(observed.discussion_url?.value);
    if (!key) throw new Error('Collected record discussion URL is invalid.');
    const existing = byUrl.get(key);
    if (observed.collection_status !== 'complete' && !existing?.original_post?.text) {
      throw new Error(`Original post extraction failed for new discussion ${key}.`);
    }
    const merged = { ...existing, ...observed, first_extracted_at: existing ? validEarlier(existing.first_extracted_at, now) : now, last_extracted_at: now };
    if (observed.original_post?.state !== 'extracted' && existing?.original_post?.state === 'extracted') {
      merged.original_post = existing.original_post;
      merged.collection_status = existing.collection_status;
      failures.push({ event: 'original_post_refresh_failed_preserved_existing', discussion_url: key });
    }
    byUrl.set(key, merged);
  }
  return { records: [...byUrl.values()], failures };
}

export function applyRetention(records, now = singaporeIsoTimestamp(), { preservedDiscussionUrls = new Set() } = {}) {
  const nowMs = Date.parse(now);
  const retained = [];
  const expired = [];
  const preserved = [];
  for (const record of records) {
    const canonical = canonicalDiscussionUrl(record.discussion_url?.value);
    if (!canonical) throw new Error('Retained record discussion URL is invalid.');
    if (preservedDiscussionUrls.has(canonical)) { retained.push(record); preserved.push(record); }
    else if (nowMs - Date.parse(record.last_extracted_at) >= RETENTION_MS) expired.push(record);
    else retained.push(record);
  }
  return { retained, expired, preserved };
}
