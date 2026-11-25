import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { collectListingPage, collectOriginalPost } from './collector.js';
import { bootstrap, incremental } from './incremental-engine.js';
import { loadState } from './persistent-state.js';
import { commitRetainedCollection } from './review-retention.js';
import { createDiagnostics, ensureOutputDirectory } from './diagnostics.js';
import { singaporeIsoTimestamp, singaporeLogTimestamp } from './timestamps.js';

const outputDirectory = path.resolve('output');
const stateFile = path.resolve(process.env.INFINEON_STATE_FILE || path.join(outputDirectory, 'persistent-state.json'));
const reviewStateFile = path.resolve(process.env.INFINEON_REVIEW_STATE_FILE || path.join(outputDirectory, 'review-state.json'));
const diagnosticFile = path.join(outputDirectory, 'persistent-collection-diagnostic.json');
const maxPages = Number.parseInt(process.env.INFINEON_MAX_SCAN_PAGES || '20', 10);
const diagnostics = createDiagnostics();
await ensureOutputDirectory(outputDirectory);

let browser;
try {
  const loaded = await loadState(stateFile);
  browser = await chromium.launch({ headless: false, channel: 'chrome' });
  const context = await browser.newContext();
  const page = await context.newPage();
  const adapter = {
    collectListingPage: (pageNumber) => collectListingPage(page, pageNumber, outputDirectory, diagnostics),
    collectOriginalPost: (record) => collectOriginalPost(page, record, outputDirectory, diagnostics),
  };
  const result = loaded.kind === 'new'
    ? { mode: 'bootstrap', state: await bootstrap(adapter, { deferRetention: true }) }
    : { mode: 'incremental', ...(await incremental(adapter, loaded.state, { maxPages, deferRetention: true })) };
  const committed = await commitRetainedCollection({
    stateFile,
    reviewStateFile,
    state: result.state,
    existingCollectorState: loaded.kind === 'existing',
    onWarning: (warning) => { diagnostics.push({ timestamp: singaporeIsoTimestamp(), ...warning }); console.warn(`[${singaporeLogTimestamp()}] ${warning.message}`); },
  });
  await fs.writeFile(diagnosticFile, `${JSON.stringify({ timestamp: singaporeIsoTimestamp(), success: true, mode: result.mode, diagnostics, coverage: result.coverage ?? null, merge_failures: result.merge_failures ?? [], retention: { expired_count: committed.retention.expired.length, bookmarked_preserved_count: committed.retention.preserved.length }, review_state_initialized: committed.review_state_initialized, review_state_recovered_from_backup: committed.review_state_recovered_from_backup }, null, 2)}\n`);
  console.log(`[${singaporeLogTimestamp()}] Persistent ${result.mode} collection committed to ${stateFile}`);
} catch (error) {
  await fs.writeFile(diagnosticFile, `${JSON.stringify({ timestamp: singaporeIsoTimestamp(), success: false, error: error.message, diagnostics }, null, 2)}\n`);
  console.error(`[${singaporeLogTimestamp()}] Persistent collection failed without replacing ${stateFile}: ${error.message}`);
  process.exitCode = 1;
} finally {
  await browser?.close();
}
