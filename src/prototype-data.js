import { createHash } from 'node:crypto';
import { canonicalDiscussionUrl, isSourceDiscussionUrl } from './persistent-state.js';

const MONTHS = new Map([
  ['Jan', 0], ['Feb', 1], ['Mar', 2], ['Apr', 3], ['May', 4], ['Jun', 5],
  ['Jul', 6], ['Aug', 7], ['Sep', 8], ['Oct', 9], ['Nov', 10], ['Dec', 11],
]);

export function sha256(value) {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

// Forum dates are display-only metadata. This derives a stable sort key without
// changing the exact value displayed in the prototype.
export function forumDateSortKey(value) {
  const match = /^(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})$/.exec(value ?? '');
  const month = match && MONTHS.get(match[2]);
  if (!match || month === undefined) return null;
  return new Date(Date.UTC(Number(match[3]), month, Number(match[1]))).toISOString().slice(0, 10);
}

// The local review application uses the importer-owned summary store.
export function buildReviewRecords(state, summaryStore) {
  if (!Array.isArray(state?.records)) throw new Error('Persistent state records are unavailable.');
  if (!Array.isArray(summaryStore?.summaries)) throw new Error('Authoritative summaries are unavailable.');
  const summariesByUrl = new Map();
  for (const summary of summaryStore.summaries) {
    const url = summary?.canonical_discussion_url;
    if (!isSourceDiscussionUrl(url) || canonicalDiscussionUrl(url) !== url) throw new Error(`Summary store has an invalid discussion URL: ${url}`);
    if (summariesByUrl.has(url)) throw new Error(`Summary store has a duplicate discussion URL: ${url}`);
    summariesByUrl.set(url, summary);
  }
  const seen = new Set();
  const records = [];
  for (const record of state.records) {
    const url = canonicalDiscussionUrl(record?.discussion_url?.value);
    if (!url || !isSourceDiscussionUrl(url)) throw new Error('Persistent state has an invalid discussion URL.');
    if (seen.has(url)) throw new Error(`Persistent state has duplicate discussion URL: ${url}`);
    seen.add(url);
    const summary = summariesByUrl.get(url);
    if (!summary) continue;
    if (typeof record.original_post?.text !== 'string') throw new Error(`Persistent record original post is unavailable: ${url}`);
    const postingDate = record.posted_date.value;
    const dateSortKey = forumDateSortKey(postingDate);
    if (!dateSortKey) throw new Error(`Forum posting date cannot be sorted without altering it: ${url}`);
    records.push({
      id: url,
      url,
      title: record.title.value,
      topic: record.topic.value,
      postedDate: postingDate,
      postedDateSortKey: dateSortKey,
      author: record.author.value,
      forumStatus: record.discussion_status.state === 'extracted' ? record.discussion_status.value : null,
      summary: summary.ai_summary,
      summaryImportedAt: summary.imported_at,
      summaryOutdated: sha256(record.original_post.text) !== summary.source_text_sha256,
    });
  }
  return records;
}
