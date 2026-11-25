import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { buildReviewRecords } from '../src/prototype-data.js';

const URL_A = 'https://community.infineon.com/t5/Forum/example-a/td-p/1';
const URL_B = 'https://community.infineon.com/t5/Forum/example-b/td-p/2';
const hash = (value) => createHash('sha256').update(value, 'utf8').digest('hex');

function record(url, text, position) {
  return { originating_page: 1, position, topic: { value: 'Topic', state: 'extracted' }, discussion_status: { value: null, state: 'absent' }, title: { value: `Title ${position}`, state: 'extracted' }, posted_date: { value: '12 Nov 2026', state: 'extracted' }, author: { value: 'Author', state: 'extracted' }, discussion_url: { value: url, state: 'extracted' }, exclude_from_digest: false, collection_status: 'complete', original_post: { state: 'extracted', text, html: '<p>source</p>' } };
}
function summary(url, source, text = 'Summary') { return { canonical_discussion_url: url, source_text_sha256: hash(source), ai_summary: text, imported_at: '2026-11-24T12:00:00.000+08:00' }; }

test('review records join canonical summaries, exclude missing summaries, and expose stale fingerprints', () => {
  const current = record(URL_A, 'Current original post.', 1); const missing = record(URL_B, 'No summary.', 2);
  const records = buildReviewRecords({ records: [current, missing] }, { summaries: [summary(URL_A, 'Older original post.')] });
  assert.equal(records.length, 1); assert.equal(records[0].url, URL_A); assert.equal(records[0].summaryOutdated, true); assert.equal(records[0].summary, 'Summary'); assert.equal(records[0].postedDate, '12 Nov 2026');
});

test('review records reject duplicate summary identities and never infer review decisions', () => {
  const source = 'Original post.'; const current = record(URL_A, source, 1); const matching = summary(URL_A, source);
  assert.throws(() => buildReviewRecords({ records: [current] }, { summaries: [matching, { ...matching, ai_summary: 'Duplicate' }] }), /duplicate discussion URL/);
  const records = buildReviewRecords({ records: [current] }, { summaries: [matching] });
  assert.deepEqual(Object.keys(records[0]).includes('reviewStatus'), false); assert.equal(records[0].summaryOutdated, false);
});
