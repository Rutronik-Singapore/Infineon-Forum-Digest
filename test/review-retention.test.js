import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { RETENTION_MS, applyRetention, commitState, loadState } from '../src/persistent-state.js';
import { applyReviewDecisions, commitReviewState, emptyReviewState, loadReviewState } from '../src/review-state.js';
import { withReviewStateLock } from '../src/review-coordination.js';
import { commitRetainedCollection } from '../src/review-retention.js';
import { incremental } from '../src/incremental-engine.js';

const NOW = '2026-11-24T12:00:00.000+08:00';
function singaporeAt(milliseconds) { return new Date(milliseconds + 8 * 60 * 60 * 1000).toISOString().replace('Z', '+08:00'); }
const OLD = singaporeAt(Date.parse(NOW) - RETENTION_MS - 1);

function record(id, { solved = false, hash = '' } = {}) {
  return {
    originating_page: 1, position: 1,
    topic: { value: 'Topic', state: 'extracted' }, discussion_status: solved ? { value: 'SOLVED', state: 'extracted' } : { value: null, state: 'absent' },
    title: { value: id, state: 'extracted' }, posted_date: { value: 'Forum supplied date', state: 'extracted' }, author: { value: 'Author', state: 'extracted' },
    discussion_url: { value: `https://community.infineon.com/t5/Forum/${id}/td-p/${id}${hash}`, state: 'extracted' }, exclude_from_digest: solved,
    original_post: { text: `post ${id}`, html: `<p>${id}</p>`, state: 'extracted' }, collection_status: 'complete', first_extracted_at: OLD, last_extracted_at: OLD,
  };
}

function state(records) { return { schema_version: 1, initialized: true, checkpoint_url: records[0].discussion_url.value, last_successful_collection_at: NOW, records }; }
async function fixture(records, review = emptyReviewState()) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'infineon-review-retention-'));
  const stateFile = path.join(directory, 'persistent-state.json'); const reviewStateFile = path.join(directory, 'review-state.json');
  await commitState(stateFile, state(records)); await commitReviewState(reviewStateFile, review);
  return { directory, stateFile, reviewStateFile };
}
async function retained(files) { return commitRetainedCollection({ ...files, state: (await loadState(files.stateFile)).state, existingCollectorState: true }); }

test('unreviewed and dismissed records expire, while Solved remains unrelated to retention', async () => {
  const unreviewed = record('unreviewed'); const dismissed = record('dismissed'); const solved = record('solved', { solved: true });
  const review = applyReviewDecisions(emptyReviewState(), [{ url: dismissed.discussion_url.value, status: 'dismissed' }], new Set([dismissed.discussion_url.value]), NOW);
  const files = await fixture([unreviewed, dismissed, solved], review);
  try {
    const result = await retained(files);
    assert.deepEqual(result.state.records, []); assert.equal(result.retention.expired.length, 3);
    assert.equal((await loadReviewState(files.reviewStateFile)).kind, 'existing');
    const reviewText = JSON.parse(await fs.readFile(files.reviewStateFile, 'utf8')); assert.equal(reviewText.decisions[dismissed.discussion_url.value].status, 'dismissed');
  } finally { await fs.rm(files.directory, { recursive: true, force: true }); }
});

test('bookmarks preserve expired records without changing their actual extraction timestamp', async () => {
  const bookmarked = record('bookmarked'); const review = applyReviewDecisions(emptyReviewState(), [{ url: bookmarked.discussion_url.value, status: 'bookmarked' }], new Set([bookmarked.discussion_url.value]), NOW);
  const files = await fixture([bookmarked], review);
  try {
    const result = await retained(files); assert.equal(result.state.records.length, 1); assert.equal(result.state.records[0].last_extracted_at, OLD); assert.equal(result.retention.preserved.length, 1);
    const unbookmarked = applyReviewDecisions(review, [{ url: bookmarked.discussion_url.value, status: 'unreviewed' }], new Set([bookmarked.discussion_url.value]), NOW);
    await commitReviewState(files.reviewStateFile, unbookmarked); const second = await retained(files); assert.equal(second.state.records.length, 0);
  } finally { await fs.rm(files.directory, { recursive: true, force: true }); }
});

test('canonical URL matching preserves a bookmarked discussion whose observed URL has a fragment', () => {
  const bookmarked = record('canonical', { hash: '#fragment' }); const canonical = bookmarked.discussion_url.value.replace('#fragment', '');
  const outcome = applyRetention([bookmarked], NOW, { preservedDiscussionUrls: new Set([canonical]) });
  assert.equal(outcome.retained.length, 1); assert.equal(outcome.preserved.length, 1);
});

test('corrupt review state blocks retention, and backup recovery also blocks collector commit', async () => {
  const protectedRecord = record('corrupt'); const files = await fixture([protectedRecord]);
  try {
    await fs.writeFile(files.reviewStateFile, '{broken'); const before = await fs.readFile(files.stateFile, 'utf8');
    await assert.rejects(() => retained(files), /Review state is corrupt or unreadable/); assert.equal(await fs.readFile(files.stateFile, 'utf8'), before);
    await fs.writeFile(`${files.reviewStateFile}.backup`, JSON.stringify(emptyReviewState()));
    const current = (await loadState(files.stateFile)).state; const warnings = []; await assert.rejects(() => commitRetainedCollection({ ...files, state: current, existingCollectorState: true, onWarning: (warning) => warnings.push(warning) }), /refusing collector commit/);
    assert.equal(await fs.readFile(files.stateFile, 'utf8'), before); assert.match(warnings[0].message, /newer bookmark decisions may be unavailable/);
  } finally { await fs.rm(files.directory, { recursive: true, force: true }); }
});

test('a genuinely fresh bootstrap initializes an empty review state without overwriting an existing one', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'infineon-review-fresh-')); const stateFile = path.join(directory, 'persistent-state.json'); const reviewStateFile = path.join(directory, 'review-state.json');
  try {
    const bootstrapState = state([record('fresh-bootstrap')]);
    const first = await commitRetainedCollection({ stateFile, reviewStateFile, state: bootstrapState, existingCollectorState: false });
    assert.equal(first.review_state_initialized, true); assert.deepEqual((await loadReviewState(reviewStateFile)).state, emptyReviewState()); assert.equal((await loadState(stateFile)).kind, 'existing');
    await commitRetainedCollection({ stateFile, reviewStateFile, state: (await loadState(stateFile)).state, existingCollectorState: true });

    const existingDecision = applyReviewDecisions(emptyReviewState(), [{ url: record('preserved').discussion_url.value, status: 'dismissed' }], new Set([record('preserved').discussion_url.value]), NOW);
    await commitReviewState(reviewStateFile, existingDecision); await commitRetainedCollection({ stateFile, reviewStateFile, state: (await loadState(stateFile)).state, existingCollectorState: false });
    assert.deepEqual((await loadReviewState(reviewStateFile)).state, existingDecision);
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

test('an existing collector state with no review state never receives an empty substitute', async () => {
  const candidate = record('missing-review'); const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'infineon-review-missing-')); const stateFile = path.join(directory, 'persistent-state.json'); const reviewStateFile = path.join(directory, 'review-state.json');
  try {
    await commitState(stateFile, state([candidate])); const before = await fs.readFile(stateFile, 'utf8');
    const current = (await loadState(stateFile)).state; await assert.rejects(() => commitRetainedCollection({ stateFile, reviewStateFile, state: current, existingCollectorState: true }), /Review state is missing/);
    assert.equal(await fs.readFile(stateFile, 'utf8'), before); await assert.rejects(() => fs.access(reviewStateFile));
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

test('review-state initialization failure leaves a fresh collector state uncommitted', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'infineon-review-init-failure-')); const stateFile = path.join(directory, 'persistent-state.json'); const reviewStateFile = path.join(directory, 'review-state.json');
  const fileSystem = { ...fs, async open(name, flags, mode) { if (String(name).includes('review-state.json.') && String(name).endsWith('.tmp')) throw new Error('simulated review initialization failure'); return fs.open(name, flags, mode); } };
  try {
    await assert.rejects(() => commitRetainedCollection({ stateFile, reviewStateFile, state: state([record('init-failure')]), existingCollectorState: false, fileSystem }), /simulated review initialization failure/);
    await assert.rejects(() => fs.access(stateFile)); await assert.rejects(() => fs.access(reviewStateFile));
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

test('a bookmark committed while retention waits for the shared lock prevents expiration', async () => {
  const candidate = record('concurrent'); const files = await fixture([candidate]);
  try {
    let release; let acquired; const gate = new Promise((resolve) => { release = resolve; }); const locked = new Promise((resolve) => { acquired = resolve; });
    const writer = withReviewStateLock(files.reviewStateFile, async () => { await commitReviewState(files.reviewStateFile, applyReviewDecisions(emptyReviewState(), [{ url: candidate.discussion_url.value, status: 'bookmarked' }], new Set([candidate.discussion_url.value]), NOW)); acquired(); await gate; });
    await locked; const collector = retained(files); release(); await writer; const result = await collector;
    assert.equal(result.state.records.length, 1); assert.equal(result.state.records[0].last_extracted_at, OLD);
  } finally { await fs.rm(files.directory, { recursive: true, force: true }); }
});

test('seven-day retention boundary remains unchanged', () => {
  const exact = record('exact'); exact.last_extracted_at = singaporeAt(Date.parse(NOW) - RETENTION_MS);
  const before = record('before'); before.last_extracted_at = singaporeAt(Date.parse(NOW) - RETENTION_MS + 1);
  const after = record('after'); after.last_extracted_at = singaporeAt(Date.parse(NOW) - RETENTION_MS - 1);
  const outcome = applyRetention([exact, before, after], NOW); assert.deepEqual(outcome.expired.map((item) => item.title.value), ['exact', 'after']); assert.deepEqual(outcome.retained.map((item) => item.title.value), ['before']);
});

test('a rediscovered dismissed discussion is collected again without changing its dismissal decision', async () => {
  const dismissed = record('rediscovered'); const fresh = record('fresh');
  const review = applyReviewDecisions(emptyReviewState(), [{ url: dismissed.discussion_url.value, status: 'dismissed' }], new Set([dismissed.discussion_url.value]), NOW);
  const previous = state([dismissed]);
  const pages = { 1: Array.from({ length: 10 }, (_, index) => index === 0 ? fresh : record(`page1-${index}`)), 2: Array.from({ length: 10 }, (_, index) => index === 0 ? dismissed : record(`page2-${index}`)), 3: Array.from({ length: 10 }, (_, index) => record(`page3-${index}`)), 4: Array.from({ length: 10 }, (_, index) => record(`page4-${index}`)) };
  const adapter = { async collectListingPage(page) { return { page, card_count: 10, records: structuredClone(pages[page]) }; }, async collectOriginalPost() {} };
  const result = await incremental(adapter, previous, { now: NOW, maxPages: 4, deferRetention: true });
  assert.ok(result.state.records.some((item) => item.discussion_url.value === dismissed.discussion_url.value));
  assert.equal(review.decisions[dismissed.discussion_url.value].status, 'dismissed');
});
