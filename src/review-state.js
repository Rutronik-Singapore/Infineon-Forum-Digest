import fs from 'node:fs/promises';
import path from 'node:path';
import { canonicalDiscussionUrl, isSourceDiscussionUrl } from './persistent-state.js';
import { singaporeFilenameTimestamp, singaporeIsoTimestamp } from './timestamps.js';

export const REVIEW_STATE_SCHEMA_VERSION = 1;
export const REVIEW_STATUSES = new Set(['unreviewed', 'bookmarked', 'dismissed']);

export function emptyReviewState() {
  return { schema_version: REVIEW_STATE_SCHEMA_VERSION, decisions: {} };
}

export function validateReviewState(state) {
  if (!state || typeof state !== 'object' || Array.isArray(state)) throw new Error('Review state must be an object.');
  if (state.schema_version !== REVIEW_STATE_SCHEMA_VERSION) throw new Error(`Unsupported review-state schema version: ${state.schema_version}.`);
  if (!state.decisions || typeof state.decisions !== 'object' || Array.isArray(state.decisions)) throw new Error('Review state decisions must be an object.');
  for (const [url, decision] of Object.entries(state.decisions)) {
    if (!isSourceDiscussionUrl(url) || canonicalDiscussionUrl(url) !== url) throw new Error(`Review decision URL is invalid: ${url}`);
    if (!decision || typeof decision !== 'object' || Array.isArray(decision)) throw new Error(`Review decision is invalid: ${url}`);
    if (decision.status !== 'bookmarked' && decision.status !== 'dismissed') throw new Error(`Review decision status is invalid: ${url}`);
    if (typeof decision.updated_at !== 'string' || !decision.updated_at.endsWith('+08:00') || Number.isNaN(Date.parse(decision.updated_at))) throw new Error(`Review decision timestamp is invalid: ${url}`);
  }
  return state;
}

export async function loadReviewState(stateFile, fileSystem = fs) {
  try {
    return { kind: 'existing', state: validateReviewState(JSON.parse(await fileSystem.readFile(stateFile, 'utf8'))) };
  } catch (error) {
    const primaryMissing = error.code === 'ENOENT';
    try {
      return { kind: 'existing', state: validateReviewState(JSON.parse(await fileSystem.readFile(`${stateFile}.backup`, 'utf8'))), recovered_from_backup: true };
    } catch (backupError) {
      if (primaryMissing && backupError.code === 'ENOENT') return { kind: 'new', state: emptyReviewState() };
      if (backupError.code === 'ENOENT') throw new Error(`Review state is corrupt or unreadable: ${error.message}`);
      throw new Error(`Review state backup is corrupt or unreadable: ${backupError.message}`);
    }
  }
}

export async function commitReviewState(stateFile, state, fileSystem = fs) {
  validateReviewState(state);
  await fileSystem.mkdir(path.dirname(stateFile), { recursive: true });
  const temporaryFile = `${stateFile}.${singaporeFilenameTimestamp()}-${process.pid}.tmp`;
  const backupFile = `${stateFile}.backup`;
  let previousStaged = false;
  let committed = false;
  try {
    const handle = await fileSystem.open(temporaryFile, 'wx');
    try { await handle.writeFile(`${JSON.stringify(state, null, 2)}\n`, 'utf8'); await handle.sync(); } finally { await handle.close(); }
    validateReviewState(JSON.parse(await fileSystem.readFile(temporaryFile, 'utf8')));
    const primary = await fileSystem.readFile(stateFile, 'utf8').then((text) => ({ exists: true, valid: true, state: validateReviewState(JSON.parse(text)) })).catch((error) => ({ exists: error.code !== 'ENOENT', valid: false }));
    if (primary.exists && primary.valid) { await fileSystem.rm(backupFile, { force: true }); await fileSystem.rename(stateFile, backupFile); previousStaged = true; }
    else if (primary.exists) await fileSystem.rm(stateFile, { force: true });
    await fileSystem.rename(temporaryFile, stateFile);
    validateReviewState(JSON.parse(await fileSystem.readFile(stateFile, 'utf8')));
    committed = true;
  } catch (error) {
    if (previousStaged && !committed) { await fileSystem.rm(stateFile, { force: true }).catch(() => {}); await fileSystem.rename(backupFile, stateFile).catch(() => {}); }
    throw error;
  } finally {
    await fileSystem.rm(temporaryFile, { force: true }).catch(() => {});
    if (committed) await fileSystem.rm(backupFile, { force: true }).catch(() => {});
  }
}

export function applyReviewDecisions(state, updates, knownUrls, now = singaporeIsoTimestamp()) {
  if (!Array.isArray(updates) || !updates.length) throw new Error('Review updates must be a non-empty array.');
  const decisions = { ...state.decisions };
  const seen = new Set();
  for (const update of updates) {
    const url = canonicalDiscussionUrl(update?.url);
    if (!url || url !== update.url || !knownUrls.has(url)) throw new Error(`Review update URL is unknown or invalid: ${update?.url}`);
    if (seen.has(url)) throw new Error(`Review update URL is duplicated: ${url}`);
    if (!REVIEW_STATUSES.has(update.status)) throw new Error(`Review update status is invalid: ${update.status}`);
    seen.add(url);
    if (update.status === 'unreviewed') delete decisions[url];
    else decisions[url] = { status: update.status, updated_at: now };
  }
  return validateReviewState({ schema_version: REVIEW_STATE_SCHEMA_VERSION, decisions });
}
