import { DETAIL_TIMEOUT_MS, DISCUSSIONS_PER_PAGE, NAVIGATION_TIMEOUT_MS, RENDER_TIMEOUT_MS, listingUrl } from './config.js';
import { captureFailure, field } from './diagnostics.js';

const CARD_SELECTOR = '.custom-recent-discussions-v2 .forum-discussion-v2';
const INITIAL_POST_SELECTOR = 'main .lia-message-view-wrapper .lia-message-body-content';

async function dismissCookieBanner(page) {
  const reject = page.locator('#onetrust-reject-all-handler');
  await reject.waitFor({ state: 'visible', timeout: 10_000 }).catch(() => null);
  if (!(await reject.isVisible().catch(() => false))) return false;

  await reject.click({ timeout: 5_000 });
  await reject.waitFor({ state: 'hidden', timeout: 10_000 });
  return true;
}

async function waitForListing(page, requestedPage) {
  const readiness = await page.waitForFunction(
    ({ selector, expectedCards, expectedPage }) => {
      if (/performing security verification|verify you are human|enable javascript and cookies to continue/i.test(document.body.innerText)) {
        return 'access_protection';
      }
      const current = new URL(window.location.href);
      return current.hash.includes(`page=${expectedPage}`)
        && current.hash.includes('limit=10')
        && current.hash.includes('tabs_value=forum')
        && document.querySelectorAll(selector).length === expectedCards
        ? 'ready'
        : null;
    },
    { selector: CARD_SELECTOR, expectedCards: DISCUSSIONS_PER_PAGE, expectedPage: requestedPage },
    { timeout: RENDER_TIMEOUT_MS },
  );
  if (await readiness.jsonValue() === 'access_protection') {
    throw new Error('Access protection is preventing collection; no attempt was made to solve or bypass it.');
  }
}

async function rejectAccessProtection(page) {
  const pageText = await page.locator('body').innerText({ timeout: 5_000 }).catch(() => '');
  if (/performing security verification|verify you are human|enable javascript and cookies to continue/i.test(pageText)) {
    throw new Error('Access protection is preventing collection; no attempt was made to solve or bypass it.');
  }
}

async function readCard(card) {
  return card.evaluate((element) => {
    const text = (selector) => element.querySelector(selector)?.textContent?.trim() || null;
    const titleLink = element.querySelector('a.forum-discussion-v2__subject-link');
    const solvedElement = element.querySelector('.forum-discussion-v2__board-solved');

    return {
      topic: text('.forum-discussion-v2__board-link'),
      discussion_status: solvedElement?.textContent?.trim() || null,
      title: titleLink?.textContent?.trim() || null,
      posted_date: text('.forum-discussion-v2__Post-date'),
      author: text('.forum-discussion-v2__author-name'),
      discussion_url: titleLink?.href || null,
      exclude_from_digest: Boolean(solvedElement && solvedElement.textContent?.trim() === 'SOLVED'),
    };
  });
}

function recordFromCard(cardData, originatingPage, position) {
  return {
    originating_page: originatingPage,
    position,
    topic: field(cardData.topic),
    discussion_status: field(cardData.discussion_status),
    title: field(cardData.title),
    posted_date: field(cardData.posted_date),
    author: field(cardData.author),
    discussion_url: field(cardData.discussion_url),
    exclude_from_digest: cardData.exclude_from_digest,
    original_post: { text: null, html: null, state: 'not_collected' },
    collection_status: 'metadata_collected',
  };
}

export async function collectListingPage(page, pageNumber, outputDirectory, diagnostics) {
  try {
    await page.goto(listingUrl(pageNumber), { waitUntil: 'domcontentloaded', timeout: NAVIGATION_TIMEOUT_MS });
    await rejectAccessProtection(page);
    await waitForListing(page, pageNumber);
    // OneTrust can be injected after the card list has rendered. Its visibility
    // and hidden state are both explicit conditions; no fixed delay is used.
    await dismissCookieBanner(page);

    const cards = await page.locator(CARD_SELECTOR).all();
    const records = [];
    for (let index = 0; index < cards.length; index += 1) {
      try {
        records.push(recordFromCard(await readCard(cards[index]), pageNumber, index + 1));
      } catch (error) {
        await captureFailure(page, outputDirectory, `page-${pageNumber}-card-${index + 1}`, diagnostics, error);
        records.push({
          originating_page: pageNumber,
          position: index + 1,
          collection_status: 'failed',
          failure: error.message,
        });
      }
    }
    return { page: pageNumber, requested_url: listingUrl(pageNumber), card_count: cards.length, records };
  } catch (error) {
    await captureFailure(page, outputDirectory, `page-${pageNumber}-listing`, diagnostics, error);
    return { page: pageNumber, requested_url: listingUrl(pageNumber), card_count: null, records: [], failure: error.message };
  }
}

export async function collectOriginalPost(page, record, outputDirectory, diagnostics) {
  const url = record.discussion_url?.value;
  if (!url) {
    record.original_post = { text: null, html: null, state: 'not_attempted', error: 'Discussion URL is absent or failed to extract.' };
    record.collection_status = 'incomplete';
    return;
  }

  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: DETAIL_TIMEOUT_MS });
    await rejectAccessProtection(page);
    const body = page.locator(INITIAL_POST_SELECTOR).first();
    await body.waitFor({ state: 'visible', timeout: DETAIL_TIMEOUT_MS });
    const content = await body.evaluate((element) => ({
      text: element.innerText,
      html: element.innerHTML,
    }));
    record.original_post = {
      text: content.text,
      html: content.html,
      state: 'extracted',
      selector: INITIAL_POST_SELECTOR,
    };
    record.collection_status = 'complete';
  } catch (error) {
    await captureFailure(page, outputDirectory, `page-${record.originating_page}-position-${record.position}-detail`, diagnostics, error);
    record.original_post = { text: null, html: null, state: 'extraction_failed', error: error.message };
    record.collection_status = 'incomplete';
  }
}
