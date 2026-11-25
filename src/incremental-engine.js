import { DISCUSSIONS_PER_PAGE } from './config.js';
import { RETENTION_MS, applyRetention, canonicalDiscussionUrl, mergeRecords, validateObservedRecord, validateState } from './persistent-state.js';
import { singaporeIsoTimestamp } from './timestamps.js';

function requireSuccessfulListing(listing, pageNumber, { allowVerifiedFinalPage = false } = {}) {
  const verifiedFinalPage = allowVerifiedFinalPage && listing?.final_page === true;
  const expectedCount = verifiedFinalPage ? listing.card_count > 0 && listing.card_count <= DISCUSSIONS_PER_PAGE : listing?.card_count === DISCUSSIONS_PER_PAGE;
  if (!listing || listing.failure || !expectedCount || !Array.isArray(listing.records) || listing.records.length !== listing.card_count) {
    throw new Error(`Listing page ${pageNumber} could not be collected completely${listing?.failure ? `: ${listing.failure}` : '.'}`);
  }
  for (const record of listing.records) validateObservedRecord(record);
  return listing;
}

async function collectCompletePage(adapter, pageNumber, existingByUrl = new Map(), options) {
  const listing = requireSuccessfulListing(await adapter.collectListingPage(pageNumber), pageNumber, options);
  for (const record of listing.records) {
    await adapter.collectOriginalPost(record);
    const existing = existingByUrl.get(canonicalDiscussionUrl(record.discussion_url?.value));
    if (record.collection_status !== 'complete' && !existing?.original_post?.text) {
      throw new Error(`Original post collection failed for page ${pageNumber}, position ${record.position}.`);
    }
    if (record.collection_status === 'complete' && (record.original_post?.state !== 'extracted' || typeof record.original_post.text !== 'string' || typeof record.original_post.html !== 'string')) {
      throw new Error(`Original post collection is invalid for page ${pageNumber}, position ${record.position}.`);
    }
  }
  return listing;
}

function checkpointFrom(listing) {
  const url = listing.records[0]?.discussion_url?.value;
  const canonical = canonicalDiscussionUrl(url);
  if (!canonical) throw new Error('Page 1 position 1 does not contain a valid discussion URL.');
  return canonical;
}

export async function bootstrap(adapter, { pages = 10, now = singaporeIsoTimestamp(), deferRetention = false } = {}) {
  const listings = [];
  for (let pageNumber = 1; pageNumber <= pages; pageNumber += 1) listings.push(await collectCompletePage(adapter, pageNumber));
  const checkpointUrl = checkpointFrom(listings[0]);
  const merged = mergeRecords([], listings.flatMap((listing) => listing.records), now);
  if (merged.failures.length) throw new Error('Bootstrap collected a record without a canonical URL.');
  return {
    schema_version: 1,
    initialized: true,
    checkpoint_url: checkpointUrl,
    last_successful_collection_at: now,
    records: deferRetention ? merged.records : applyRetention(merged.records, now).retained,
  };
}

export async function incremental(adapter, previousState, { maxPages = 20, now = singaporeIsoTimestamp(), deferRetention = false } = {}) {
  validateState(previousState);
  const previousCheckpoint = canonicalDiscussionUrl(previousState.checkpoint_url);
  const existingByUrl = new Map(previousState.records.map((record) => [canonicalDiscussionUrl(record.discussion_url?.value), record]));
  const listings = [];
  let candidateCheckpoint;
  let stoppingPage = null;
  let checkpointPage = null;
  let finalPageVerified = false;

  for (let pageNumber = 1; pageNumber <= maxPages; pageNumber += 1) {
    const listing = await collectCompletePage(adapter, pageNumber, existingByUrl, { allowVerifiedFinalPage: true });
    listings.push(listing);
    if (pageNumber === 1) candidateCheckpoint = checkpointFrom(listing);
    if (listing.records.some((record) => canonicalDiscussionUrl(record.discussion_url?.value) === previousCheckpoint)) {
      stoppingPage ??= pageNumber + 2;
      checkpointPage ??= pageNumber;
    }
    if (listing.final_page === true) finalPageVerified = true;
    if (stoppingPage !== null && (pageNumber >= stoppingPage || finalPageVerified)) {
      const merged = mergeRecords(previousState.records, listings.flatMap((item) => item.records), now);
      return {
        state: {
          ...previousState,
          checkpoint_url: candidateCheckpoint,
          last_successful_collection_at: now,
          records: deferRetention ? merged.records : applyRetention(merged.records, now).retained,
        },
        coverage: { complete: true, checkpoint_page: stoppingPage - 2, pages_collected: listings.length, final_page_verified: finalPageVerified },
        merge_failures: merged.failures,
      };
    }
  }
  if (checkpointPage !== null) {
    throw new Error(`Checkpoint ${previousCheckpoint} was found on page ${checkpointPage}, but the required overlap through page ${stoppingPage} exceeds the configured maximum scan depth of ${maxPages} pages.`);
  }
  throw new Error(`Checkpoint ${previousCheckpoint} was not found within the configured maximum scan depth of ${maxPages} pages.`);
}

export { RETENTION_MS };
