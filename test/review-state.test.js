import assert from 'node:assert/strict';
import test from 'node:test';
import { applyReviewDecisions, commitReviewState, emptyReviewState, loadReviewState, validateReviewState } from '../src/review-state.js';

const A = 'https://community.infineon.com/t5/Forum/a/td-p/1';
const B = 'https://community.infineon.com/t5/Forum/b/td-p/2';
const NOW = '2026-11-24T10:00:00.000+08:00';

function memoryFileSystem({ failDestinationRename = false } = {}) {
  const files = new Map(); const missing = () => Object.assign(new Error('missing'), { code: 'ENOENT' });
  return {
    files, async mkdir() {},
    async open(name, flag) { if (flag === 'wx' && files.has(name)) throw Object.assign(new Error('exists'), { code: 'EEXIST' }); return { writeFile: async (content) => files.set(name, String(content)), sync: async () => {}, close: async () => {} }; },
    async readFile(name) { if (!files.has(name)) throw missing(); return files.get(name); }, async rm(name) { files.delete(name); },
    async rename(from, to) { if (!files.has(from)) throw missing(); if (failDestinationRename && to === 'C:/review-state.json' && from.includes('.tmp')) throw new Error('simulated replacement interruption'); files.set(to, files.get(from)); files.delete(from); },
  };
}

test('a missing review-state file initializes empty and persists compact decisions', async () => {
  const fileSystem = memoryFileSystem();
  const loaded = await loadReviewState('C:/review-state.json', fileSystem);
  assert.equal(loaded.kind, 'new'); assert.deepEqual(loaded.state, emptyReviewState());
  const next = applyReviewDecisions(loaded.state, [{ url: A, status: 'bookmarked' }], new Set([A]), NOW);
  await commitReviewState('C:/review-state.json', next, fileSystem);
  assert.deepEqual((await loadReviewState('C:/review-state.json', fileSystem)).state, next);
  const unreviewed = applyReviewDecisions(next, [{ url: A, status: 'unreviewed' }], new Set([A]), NOW);
  assert.deepEqual(unreviewed.decisions, {});
});

test('review state rejects invalid schemas, unknown URLs, and invalid statuses', () => {
  assert.throws(() => validateReviewState({ schema_version: 1, decisions: { [A]: { status: 'unreviewed', updated_at: NOW } } }), /status is invalid/);
  assert.throws(() => applyReviewDecisions(emptyReviewState(), [{ url: 'https://example.com/x', status: 'bookmarked' }], new Set([A]), NOW), /unknown or invalid/);
  assert.throws(() => applyReviewDecisions(emptyReviewState(), [{ url: A, status: 'later' }], new Set([A]), NOW), /status is invalid/);
});

test('interrupted review-state replacement recovers the valid previous decisions', async () => {
  const initialFs = memoryFileSystem();
  const previous = applyReviewDecisions(emptyReviewState(), [{ url: A, status: 'bookmarked' }], new Set([A, B]), NOW);
  await commitReviewState('C:/review-state.json', previous, initialFs);
  const failingFs = memoryFileSystem({ failDestinationRename: true }); failingFs.files.set('C:/review-state.json', initialFs.files.get('C:/review-state.json'));
  const replacement = applyReviewDecisions(previous, [{ url: B, status: 'dismissed' }], new Set([A, B]), NOW);
  await assert.rejects(() => commitReviewState('C:/review-state.json', replacement, failingFs), /simulated replacement interruption/);
  assert.deepEqual((await loadReviewState('C:/review-state.json', failingFs)).state, previous);
});

test('a malformed review-state file is not silently treated as empty', async () => {
  const fileSystem = memoryFileSystem(); fileSystem.files.set('C:/review-state.json', '{broken');
  await assert.rejects(() => loadReviewState('C:/review-state.json', fileSystem), /corrupt or unreadable/);
});
