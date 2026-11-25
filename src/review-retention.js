import fs from 'node:fs/promises';
import path from 'node:path';
import { commitState } from './persistent-state.js';
import { applyRetention } from './persistent-state.js';
import { commitReviewState, emptyReviewState, loadReviewState } from './review-state.js';
import { withReviewStateLock } from './review-coordination.js';

function bookmarkedUrls(reviewState) {
  return new Set(Object.entries(reviewState.decisions)
    .filter(([, decision]) => decision.status === 'bookmarked')
    .map(([url]) => url));
}

async function hasUnresolvedReviewTemporaryFile(reviewStateFile, fileSystem) {
  const directory = path.dirname(reviewStateFile);
  const prefix = `${path.basename(reviewStateFile)}.`;
  const entries = await fileSystem.readdir(directory).catch((error) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  return entries.some((entry) => entry.startsWith(prefix) && entry.endsWith('.tmp'));
}

export async function commitRetainedCollection({
  stateFile,
  reviewStateFile,
  state,
  existingCollectorState,
  fileSystem = fs,
  onWarning = () => {},
} = {}) {
  return withReviewStateLock(reviewStateFile, async () => {
    const loaded = await loadReviewState(reviewStateFile, fileSystem);
    if (loaded.kind === 'new' && existingCollectorState) {
      throw new Error(`Review state is missing at ${reviewStateFile}; refusing retention because bookmark protection cannot be verified.`);
    }
    if (loaded.recovered_from_backup) {
      const message = `Review state recovery from ${reviewStateFile}.backup was detected; refusing collector commit because newer bookmark decisions may be unavailable.`;
      onWarning({ level: 'warning', event: 'review_state_recovery_blocks_collection_commit', review_state_file: reviewStateFile, message });
      throw new Error(message);
    }
    const initializedReviewState = loaded.kind === 'new';
    if (initializedReviewState && await hasUnresolvedReviewTemporaryFile(reviewStateFile, fileSystem)) {
      throw new Error(`Review state initialization is unsafe at ${reviewStateFile}: unresolved temporary review-state data is present.`);
    }
    if (initializedReviewState) await commitReviewState(reviewStateFile, emptyReviewState(), fileSystem);
    const retention = applyRetention(state.records, state.last_successful_collection_at, { preservedDiscussionUrls: bookmarkedUrls(loaded.state) });
    const retainedState = { ...state, records: retention.retained };
    await commitState(stateFile, retainedState, fileSystem);
    return { state: retainedState, retention, review_state_initialized: initializedReviewState, review_state_recovered_from_backup: false };
  }, { fileSystem });
}
