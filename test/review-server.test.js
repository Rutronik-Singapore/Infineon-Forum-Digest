import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import { startReviewServer } from '../src/review-server.js';

const root = path.resolve('.');
const smokeDirectory = path.join(root, 'test-runs', 'summarization-smoke-test');
const source = { stateFile: path.join(smokeDirectory, 'source-state-snapshot.json'), summariesFile: path.join(smokeDirectory, 'output', 'summaries.json') };

async function start(directory, overrides = {}) { return startReviewServer({ ...source, ...overrides, reviewStateFile: path.join(directory, 'review-state.json'), port: 0 }); }
async function json(url, options) { const response = await fetch(url, options); return { response, body: await response.json() }; }
async function copyFixture(directory) {
  const stateFile = path.join(directory, 'state.json'); const summariesFile = path.join(directory, 'summaries.json');
  await Promise.all([fs.copyFile(source.stateFile, stateFile), fs.copyFile(source.summariesFile, summariesFile)]);
  return { stateFile, summariesFile };
}

test('review API validates URL-scoped transaction updates and preserves collector inputs', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'infineon-review-api-'));
  const [stateBefore, summaryBefore] = await Promise.all([fs.readFile(source.stateFile), fs.readFile(source.summariesFile)]);
  let app;
  try {
    app = await start(directory); const base = `http://${app.host}:${app.port}`; const first = app.records[0].url; const second = app.records[1].url;
    assert.equal(app.host, '127.0.0.1');
    assert.deepEqual((await json(`${base}/api/review-state`)).body.decisions, {});
    let result = await json(`${base}/api/review-state`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ decisions: [{ url: first, status: 'bookmarked' }, { url: second, status: 'dismissed' }] }) });
    assert.equal(result.response.status, 200); assert.equal(result.body.decisions[first].status, 'bookmarked'); assert.equal(result.body.decisions[second].status, 'dismissed');
    result = await json(`${base}/api/review-state`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ decisions: [{ url: first, status: 'bookmarked' }, { url: 'https://example.com/no', status: 'dismissed' }] }) });
    assert.equal(result.response.status, 400); assert.equal((await json(`${base}/api/review-state`)).body.decisions[first].status, 'bookmarked');
    await Promise.all([json(`${base}/api/review-state`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ decisions: [{ url: first, status: 'dismissed' }] }) }), json(`${base}/api/review-state`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ decisions: [{ url: second, status: 'bookmarked' }] }) })]);
    const saved = (await json(`${base}/api/review-state`)).body; assert.equal(saved.decisions[first].status, 'dismissed'); assert.equal(saved.decisions[second].status, 'bookmarked');
    assert.deepEqual(await fs.readFile(source.stateFile), stateBefore); assert.deepEqual(await fs.readFile(source.summariesFile), summaryBefore);
  } finally { await app?.close(); await fs.rm(directory, { recursive: true, force: true }); }
});

test('local review UI persists decisions across reload and server restart', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'infineon-review-browser-')); let app;
  try {
    app = await start(directory); const browser = await chromium.launch({ channel: 'chrome', headless: true });
    try {
      const page = await browser.newPage(); await page.goto(`http://${app.host}:${app.port}/`); const cards = page.locator('#cards article'); await cards.first().waitFor(); assert.equal(await cards.count(), 5);
      await cards.nth(0).getByRole('button', { name: /^Bookmark:/ }).click(); await cards.nth(0).getByRole('button', { name: /^Bookmark:/ }).click(); await page.getByRole('button', { name: 'Bookmarks' }).click(); await page.waitForFunction(() => document.querySelectorAll('#cards article').length === 2);
      await page.getByRole('button', { name: 'Home', exact: true }).click(); await cards.nth(0).locator('input[type="checkbox"]').check(); await cards.nth(1).locator('input[type="checkbox"]').check(); await page.getByRole('button', { name: 'Dismiss selected' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Dismiss' }).click(); await page.waitForFunction(() => document.querySelectorAll('#cards article').length === 1);
      await page.reload(); await page.waitForFunction(() => document.querySelectorAll('#cards article').length === 1);
      await page.getByRole('button', { name: 'Bookmarks' }).click(); await cards.first().getByRole('button', { name: /^Remove bookmark:/ }).click(); await page.waitForFunction(() => document.querySelectorAll('#cards article').length === 1); await cards.first().getByRole('button', { name: /^Remove bookmark:/ }).click(); await page.waitForFunction(() => document.querySelectorAll('#cards article').length === 0); await page.getByRole('button', { name: 'Dismissed' }).click(); await cards.first().getByRole('button', { name: /^Restore to Home:/ }).click(); await page.waitForFunction(() => document.querySelectorAll('#cards article').length === 1); await page.getByRole('button', { name: 'Home', exact: true }).click(); await page.waitForFunction(() => document.querySelectorAll('#cards article').length === 4); await page.reload(); await page.waitForFunction(() => document.querySelectorAll('#cards article').length === 4);
    } finally { await browser.close(); }
    await app.close(); app = await start(directory); const saved = app.getReviewState(); assert.equal(Object.values(saved.decisions).filter((decision) => decision.status === 'bookmarked').length, 0); assert.equal(Object.values(saved.decisions).filter((decision) => decision.status === 'dismissed').length, 1);
  } finally { await app?.close(); await fs.rm(directory, { recursive: true, force: true }); }
});

test('review UI disables actions after saved-state loading fails and recovers only after retry', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'infineon-review-load-failure-')); let app;
  try {
    app = await start(directory); const browser = await chromium.launch({ channel: 'chrome', headless: true });
    try {
      const page = await browser.newPage(); await page.route('**/api/review-state', async (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'temporary state read failure' }) }));
      await page.goto(`http://${app.host}:${app.port}/`); await page.getByRole('button', { name: 'Retry loading decisions' }).waitFor();
      assert.equal(await page.getByRole('button', { name: 'Home', exact: true }).isDisabled(), true); assert.equal(await page.locator('#cards article').count(), 0);
      await page.unroute('**/api/review-state'); await page.getByRole('button', { name: 'Retry loading decisions' }).click(); await page.locator('#cards article').first().waitFor();
      assert.equal(await page.locator('#cards article').count(), 5); assert.equal(await page.getByRole('button', { name: 'Home', exact: true }).isDisabled(), false);
    } finally { await browser.close(); }
  } finally { await app?.close(); await fs.rm(directory, { recursive: true, force: true }); }
});

test('review UI joins five authoritative summaries, excludes missing summaries, and identifies stale summaries', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'infineon-review-summary-data-')); let app;
  try {
    const files = await copyFixture(directory); app = await start(directory, files); const browser = await chromium.launch({ channel: 'chrome', headless: true });
    try {
      const page = await browser.newPage(); await page.goto(`http://${app.host}:${app.port}/`); const cards = page.locator('#cards article'); await cards.first().waitFor(); assert.equal(await cards.count(), 5);
      for (const record of app.records) { assert.equal(await page.locator(`#cards article a[href="${record.url}"]`).count() >= 1, true); assert.equal(await page.getByText(record.title, { exact: true }).count(), 1); assert.equal(await page.getByText(record.summary, { exact: true }).count(), 1); }
      await page.locator('#search').fill('CYUSB3014-BZXI'); await page.waitForFunction(() => document.querySelectorAll('#cards article').length === 1); await page.locator('#search').fill(''); await page.selectOption('#topic-filter', app.records[0].topic); await page.waitForFunction(() => document.querySelectorAll('#cards article').length === 1); await page.selectOption('#topic-filter', ''); await page.selectOption('#sort-order', 'title'); await page.waitForFunction(() => document.querySelectorAll('#cards article').length === 5); await cards.first().locator('input[type="checkbox"]').check(); await page.locator('#selection-toolbar').waitFor(); assert.equal(await page.locator('#selection-toolbar').evaluate((element) => getComputedStyle(element).position), 'fixed'); assert.equal(await page.getByText('1 selected', { exact: true }).count(), 1); await page.getByRole('button', { name: 'Clear selection' }).click(); await page.waitForFunction(() => document.querySelector('#selection-toolbar').hidden);
    } finally { await browser.close(); }
    await app.close(); app = undefined;

    const missingStore = JSON.parse(await fs.readFile(files.summariesFile, 'utf8')); missingStore.summaries.pop(); await fs.writeFile(files.summariesFile, JSON.stringify(missingStore)); app = await start(directory, files); const missingBrowser = await chromium.launch({ channel: 'chrome', headless: true });
    try { const page = await missingBrowser.newPage(); await page.goto(`http://${app.host}:${app.port}/`); await page.locator('#cards article').first().waitFor(); assert.equal(await page.locator('#cards article').count(), 4); } finally { await missingBrowser.close(); }
    await app.close(); app = undefined;

    await fs.copyFile(source.summariesFile, files.summariesFile); const state = JSON.parse(await fs.readFile(files.stateFile, 'utf8')); state.records[0].original_post.text += '\nEdited after summary import.'; await fs.writeFile(files.stateFile, JSON.stringify(state)); app = await start(directory, files); const staleBrowser = await chromium.launch({ channel: 'chrome', headless: true });
    try { const page = await staleBrowser.newPage(); await page.goto(`http://${app.host}:${app.port}/`); await page.getByText('Summary pending update. The original post changed since this summary was generated.').waitFor(); assert.equal(await page.locator('.summary-warning').count(), 1); } finally { await staleBrowser.close(); }
    await app.close(); app = undefined; await fs.copyFile(source.stateFile, files.stateFile); app = await start(directory, files); const freshBrowser = await chromium.launch({ channel: 'chrome', headless: true });
    try { const page = await freshBrowser.newPage(); await page.goto(`http://${app.host}:${app.port}/`); await page.locator('#cards article').first().waitFor(); assert.equal(await page.locator('.summary-warning').count(), 0); } finally { await freshBrowser.close(); }
  } finally { await app?.close(); await fs.rm(directory, { recursive: true, force: true }); }
});

test('review UI explains absent, empty, and invalid authoritative summary stores without validation-data fallback', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'infineon-review-empty-store-')); let app;
  try {
    const files = await copyFixture(directory); await fs.rm(files.summariesFile); app = await start(directory, files); const browser = await chromium.launch({ channel: 'chrome', headless: true });
    try { const page = await browser.newPage(); await page.goto(`http://${app.host}:${app.port}/`); await page.getByText('No summarized discussions are available yet. Import authoritative summaries before reviewing discussions.').waitFor(); assert.equal(await page.locator('#cards article').count(), 0); await fs.copyFile(source.summariesFile, files.summariesFile); await page.reload(); await page.locator('#cards article').first().waitFor(); assert.equal(await page.locator('#cards article').count(), 5); } finally { await browser.close(); }
    await app.close(); app = undefined;
    await fs.writeFile(files.summariesFile, JSON.stringify({ schema_version: '1.0', summaries: [] })); app = await start(directory, files); const emptyBrowser = await chromium.launch({ channel: 'chrome', headless: true });
    try { const page = await emptyBrowser.newPage(); await page.goto(`http://${app.host}:${app.port}/`); await page.getByText('No retained discussions currently have an available summary.').waitFor(); } finally { await emptyBrowser.close(); }
    await app.close(); app = undefined;
    await fs.writeFile(files.summariesFile, '{broken'); app = await start(directory, files); const invalidBrowser = await chromium.launch({ channel: 'chrome', headless: true });
    try { const page = await invalidBrowser.newPage(); await page.goto(`http://${app.host}:${app.port}/`); await page.getByText(/Authoritative summaries are unavailable/).waitFor(); assert.equal(await page.locator('#cards article').count(), 0); } finally { await invalidBrowser.close(); }
  } finally { await app?.close(); await fs.rm(directory, { recursive: true, force: true }); }
});
