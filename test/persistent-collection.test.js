import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { bootstrap, incremental } from '../src/incremental-engine.js';
import { RETENTION_MS, applyRetention, commitState, loadState, mergeRecords, validateState } from '../src/persistent-state.js';

const NOW = '2026-11-23T09:00:00.000+08:00';
const EARLIER = '2026-11-20T09:00:00.000+08:00';

function record(id, position = 1, status = 'complete') {
  return {
    originating_page: 1, position,
    topic: { value: 'Topic', state: 'extracted' }, discussion_status: { value: null, state: 'absent' },
    title: { value: id, state: 'extracted' }, posted_date: { value: 'Forum supplied date', state: 'extracted' },
    author: { value: 'Author', state: 'extracted' }, discussion_url: { value: `https://community.infineon.com/t5/Forum/${id}/td-p/${id}`, state: 'extracted' },
    exclude_from_digest: false,
    original_post: status === 'complete' ? { text: `post ${id}`, html: `<p>${id}</p>`, state: 'extracted' } : { text: null, html: null, state: 'extraction_failed' },
    collection_status: status,
  };
}

function adapterFromPages(pages, visited = []) {
  return {
    async collectListingPage(page) {
      visited.push(page);
      const records = pages[page];
      if (!records) return { page, card_count: 0, records: [], failure: 'missing page' };
      return { page, card_count: records.length, records: structuredClone(records) };
    },
    async collectOriginalPost() {},
  };
}

function fullPage(label, entries = []) {
  const records = [...entries];
  while (records.length < 10) records.push(record(`${label}-filler-${records.length + 1}`, records.length + 1));
  return records;
}

function memoryFileSystem({ failDestinationRename = false } = {}) {
  const files = new Map();
  const missing = () => Object.assign(new Error('missing'), { code: 'ENOENT' });
  return {
    files,
    async mkdir() {},
    async open(name, flag) {
      if (flag === 'wx' && files.has(name)) throw Object.assign(new Error('exists'), { code: 'EEXIST' });
      return { writeFile: async (content) => files.set(name, String(content)), sync: async () => {}, close: async () => {} };
    },
    async readFile(name) { if (!files.has(name)) throw missing(); return files.get(name); },
    async rm(name) { files.delete(name); },
    async rename(from, to) {
      if (!files.has(from)) throw missing();
      if (failDestinationRename && to === 'C:/state.json' && from.includes('.tmp')) throw new Error('simulated replacement interruption');
      files.set(to, files.get(from)); files.delete(from);
    },
  };
}

function state(records, checkpoint = records[0]) {
  return { schema_version: 1, initialized: true, checkpoint_url: checkpoint.discussion_url.value, last_successful_collection_at: EARLIER,
    records: records.map((item) => ({ ...structuredClone(item), first_extracted_at: EARLIER, last_extracted_at: EARLIER })) };
}

test('bootstrap collects exactly the requested ten consecutive pages and creates a checkpoint', async () => {
  const pages = Object.fromEntries(Array.from({ length: 10 }, (_, index) => [index + 1, fullPage(`b${index + 1}`, [record(`b${index + 1}`)])]));
  const visited = [];
  const result = await bootstrap(adapterFromPages(pages, visited), { now: NOW });
  assert.deepEqual(visited, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(result.records.length, 100);
  assert.equal(result.checkpoint_url, record('b1').discussion_url.value);
  assert.equal(result.records[0].first_extracted_at, NOW);
});

test('incremental scan keeps the complete checkpoint page and two additional pages', async () => {
  const old = record('checkpoint');
  const pages = { 1: fullPage('page-1', [record('new')]), 2: fullPage('page-2', [record('before'), old]), 3: fullPage('page-3', [record('overlap-1')]), 4: fullPage('page-4', [record('overlap-2')]) };
  const visited = [];
  const result = await incremental(adapterFromPages(pages, visited), state([old]), { maxPages: 10, now: NOW });
  assert.deepEqual(visited, [1, 2, 3, 4]);
  assert.equal(result.coverage.complete, true);
  assert.equal(result.state.checkpoint_url, record('new').discussion_url.value);
});

test('missing checkpoint at maximum depth does not mutate the previous state', async () => {
  const old = record('checkpoint');
  const previous = state([old]);
  const snapshot = structuredClone(previous);
  await assert.rejects(() => incremental(adapterFromPages({ 1: fullPage('one', [record('new')]), 2: fullPage('two', [record('other')]) }), previous, { maxPages: 2, now: NOW }), /maximum scan depth/);
  assert.deepEqual(previous, snapshot);
});

test('a failed card placeholder prevents collection even when card count matches', async () => {
  const placeholder = { originating_page: 1, position: 1, collection_status: 'failed', failure: 'card extraction failed' };
  const entries = fullPage('placeholder'); entries[0] = placeholder;
  await assert.rejects(() => bootstrap(adapterFromPages({ 1: entries }), { pages: 1, now: NOW }), /Record topic field is missing/);
});

test('an invalid collected discussion URL prevents collection', async () => {
  const invalid = record('invalid-url');
  invalid.discussion_url.value = 'not a URL';
  await assert.rejects(() => bootstrap(adapterFromPages({ 1: fullPage('invalid', [invalid]) }), { pages: 1, now: NOW }), /discussion URL is not a valid Infineon discussion URL/);
});

test('external discussion URLs prevent collection', async () => {
  const external = record('external-url');
  external.discussion_url.value = 'https://example.com/t5/Forum/external-url/td-p/1';
  await assert.rejects(() => bootstrap(adapterFromPages({ 1: fullPage('external', [external]) }), { pages: 1, now: NOW }), /valid Infineon discussion URL/);
});

test('empty and underfilled listings are rejected unless a non-empty final page is explicitly verified', async () => {
  await assert.rejects(() => bootstrap(adapterFromPages({ 1: [] }), { pages: 1, now: NOW }), /could not be collected completely/);
  await assert.rejects(() => bootstrap(adapterFromPages({ 1: Array.from({ length: 9 }, (_, index) => record(`short-${index}`)) }), { pages: 1, now: NOW }), /could not be collected completely/);
});

test('a checkpoint near maximum depth fails when its two required overlap pages cannot be collected', async () => {
  const old = record('checkpoint');
  const previous = state([old]);
  const pages = { 1: fullPage('one', [record('one')]), 2: fullPage('two', [record('two')]), 3: fullPage('three', [old]) };
  await assert.rejects(() => incremental(adapterFromPages(pages), previous, { maxPages: 3, now: NOW }), /required overlap through page 5 exceeds/);
});

test('deduplication keeps earliest first extraction and refreshes successful observations', () => {
  const existing = { ...record('same'), first_extracted_at: EARLIER, last_extracted_at: EARLIER };
  const observed = record('same');
  observed.author.value = 'New author';
  const result = mergeRecords([existing, { ...existing, first_extracted_at: NOW }], [observed], NOW);
  assert.equal(result.records.length, 1);
  assert.equal(result.records[0].first_extracted_at, EARLIER);
  assert.equal(result.records[0].last_extracted_at, NOW);
  assert.equal(result.records[0].author.value, 'New author');
});

test('an existing original post is retained when its fresh retrieval fails', async () => {
  const old = record('checkpoint');
  const failed = record('checkpoint', 1, 'incomplete');
  const pages = { 1: fullPage('one', [record('new')]), 2: fullPage('two', [failed]), 3: fullPage('three', [record('three')]), 4: fullPage('four', [record('four')]) };
  const result = await incremental(adapterFromPages(pages), state([old]), { maxPages: 4, now: NOW });
  const retained = result.state.records.find((item) => item.title.value === 'checkpoint');
  assert.equal(retained.original_post.text, 'post checkpoint');
  assert.equal(retained.last_extracted_at, NOW);
});

test('retention expires records at the exact seven-day elapsed-time boundary, including checkpoints', () => {
  const expired = { ...record('expired'), first_extracted_at: EARLIER, last_extracted_at: new Date(Date.parse(NOW) - RETENTION_MS).toISOString() };
  const kept = { ...record('kept'), first_extracted_at: EARLIER, last_extracted_at: new Date(Date.parse(NOW) - RETENTION_MS + 1).toISOString() };
  const result = applyRetention([expired, kept], NOW);
  assert.deepEqual(result.expired.map((item) => item.title.value), ['expired']);
  assert.deepEqual(result.retained.map((item) => item.title.value), ['kept']);
});

test('checkpoint remains valid state independently when its retained record expires', async () => {
  const checkpoint = { ...record('checkpoint'), first_extracted_at: EARLIER, last_extracted_at: new Date(Date.parse(NOW) - RETENTION_MS).toISOString() };
  const previous = state([checkpoint], checkpoint);
  const pages = { 1: fullPage('one', [record('new')]), 2: fullPage('two', [record('checkpoint')]), 3: fullPage('three', [record('three')]), 4: fullPage('four', [record('four')]) };
  const result = await incremental(adapterFromPages(pages), previous, { maxPages: 4, now: NOW });
  assert.equal(result.state.checkpoint_url, record('new').discussion_url.value);
  assert.equal(result.state.records.some((item) => item.title.value === 'checkpoint'), true);
});

test('corrupt JSON refuses bootstrap, and a failed operation leaves committed state recoverable', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'infineon-state-'));
  const file = path.join(directory, 'state.json');
  try {
    await fs.writeFile(file, '{broken');
    await assert.rejects(() => loadState(file), /corrupt or unreadable/);
    const committed = state([record('checkpoint')]);
    await fs.writeFile(file, JSON.stringify(committed));
    await assert.rejects(() => bootstrap(adapterFromPages({ 1: fullPage('only') }), { pages: 2, now: NOW }), /Listing page 2/);
    assert.deepEqual((await loadState(file)).state, committed);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('state validation rejects missing required record fields and inconsistent timestamps', () => {
  const missing = state([record('missing')]);
  delete missing.records[0].author;
  assert.throws(() => validateState(missing), /author field is missing/);

  const inconsistent = state([record('inconsistent')]);
  inconsistent.records[0].first_extracted_at = NOW;
  inconsistent.records[0].last_extracted_at = EARLIER;
  assert.throws(() => validateState(inconsistent), /timestamps are inconsistent/);

  const duplicate = state([record('duplicate'), record('duplicate')]);
  assert.throws(() => validateState(duplicate), /duplicate canonical discussion URLs/);
});

test('loads a valid backup after an interrupted replacement leaves no primary state file', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'infineon-backup-'));
  const file = path.join(directory, 'state.json');
  const saved = state([record('checkpoint')]);
  try {
    await fs.writeFile(`${file}.backup`, JSON.stringify(saved));
    const loaded = await loadState(file);
    assert.equal(loaded.recovered_from_backup, true);
    assert.deepEqual(loaded.state, saved);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('commits an initial state and successfully replaces an existing state', async () => {
  const fileSystem = memoryFileSystem();
  const initial = state([record('initial')]);
  const replacement = state([record('replacement')]);
  await commitState('C:/state.json', initial, fileSystem);
  assert.deepEqual((await loadState('C:/state.json', fileSystem)).state, initial);
  await commitState('C:/state.json', replacement, fileSystem);
  assert.deepEqual((await loadState('C:/state.json', fileSystem)).state, replacement);
  assert.equal(fileSystem.files.has('C:/state.json.backup'), false);
});

test('a replacement failure preserves the prior state and checkpoint', async () => {
  const sourceFileSystem = memoryFileSystem();
  const previous = state([record('previous')]);
  await commitState('C:/state.json', previous, sourceFileSystem);
  const failingFileSystem = memoryFileSystem({ failDestinationRename: true });
  failingFileSystem.files.set('C:/state.json', sourceFileSystem.files.get('C:/state.json'));
  await assert.rejects(() => commitState('C:/state.json', state([record('replacement')]), failingFileSystem), /simulated replacement interruption/);
  assert.deepEqual((await loadState('C:/state.json', failingFileSystem)).state, previous);
});
