import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildReviewRecords } from './prototype-data.js';
import { prototypeDocument } from './prototype-ui.js';
import { applyReviewDecisions, commitReviewState, loadReviewState } from './review-state.js';
import { withReviewStateLock } from './review-coordination.js';
import { loadState } from './persistent-state.js';
import { loadSummaryStore } from './summary-store.js';

const JSON_LIMIT_BYTES = 64 * 1024;

function sendJson(response, status, value) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  response.end(`${JSON.stringify(value)}\n`);
}

async function readJson(request) {
  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (Buffer.byteLength(body, 'utf8') > JSON_LIMIT_BYTES) throw Object.assign(new Error('Request body is too large.'), { status: 413 });
  }
  try { return JSON.parse(body); } catch { throw Object.assign(new Error('Request body must be valid JSON.'), { status: 400 }); }
}

async function loadReviewData({ stateFile, summariesFile, fileSystem }) {
  let loadedState;
  try { loadedState = await loadState(stateFile, fileSystem); }
  catch (error) { return { records: [], dataError: `Collector state is unavailable: ${error.message}`, emptyMessage: '' }; }
  if (loadedState.kind !== 'existing') return { records: [], dataError: 'Persistent collector state is unavailable; the review application cannot display discussions.', emptyMessage: '' };
  if (loadedState.recovered_from_backup) return { records: [], dataError: 'Review application blocked: the primary collector state could not be validated and a backup was loaded. Inspect and reconcile the state files before retrying.', emptyMessage: '' };
  let loadedSummaries;
  try { loadedSummaries = await loadSummaryStore(summariesFile, fileSystem); }
  catch (error) { return { records: [], dataError: `Authoritative summaries are unavailable: ${error.message}`, emptyMessage: '' }; }
  if (loadedSummaries.recovered_from_backup) return { records: [], dataError: 'Authoritative summaries require manual reconciliation: the primary summary store could not be validated and a backup was loaded. The backup may be missing newer summaries.', emptyMessage: '' };
  try {
    const records = buildReviewRecords(loadedState.state, loadedSummaries.store);
    return { records, dataError: '', emptyMessage: records.length ? '' : loadedSummaries.kind === 'new' ? 'No summarized discussions are available yet. Import authoritative summaries before reviewing discussions.' : 'No retained discussions currently have an available summary.' };
  } catch (error) {
    return { records: [], dataError: `Authoritative review data is unavailable: ${error.message}`, emptyMessage: '' };
  }
}

export async function createReviewApplication({
  stateFile = path.resolve('output/persistent-state.json'),
  summariesFile = path.resolve('output/summaries.json'),
  reviewStateFile = path.resolve('output/review-state.json'),
  fileSystem = fs,
} = {}) {
  const [initialData, loaded] = await Promise.all([
    loadReviewData({ stateFile, summariesFile, fileSystem }), loadReviewState(reviewStateFile, fileSystem),
  ]);
  let records = initialData.records;
  let reviewState = loaded.state;
  if (loaded.recovered_from_backup) console.warn(`Recovered review decisions from ${reviewStateFile}.backup; decisions committed after that backup may be unavailable.`);
  let writeQueue = Promise.resolve();

  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    if (request.method === 'GET' && url.pathname === '/') {
      const data = await loadReviewData({ stateFile, summariesFile, fileSystem }); records = data.records;
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); response.end(prototypeDocument(data.records, { persistentReview: true, dataError: data.dataError, emptyMessage: data.emptyMessage })); return;
    }
    if (request.method === 'GET' && url.pathname === '/api/review-state') { sendJson(response, 200, reviewState); return; }
    if (request.method === 'PUT' && url.pathname === '/api/review-state') {
      try {
        if (!String(request.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) throw Object.assign(new Error('Content-Type must be application/json.'), { status: 415 });
        const payload = await readJson(request);
        const operation = writeQueue.then(() => withReviewStateLock(reviewStateFile, async () => {
          const data = await loadReviewData({ stateFile, summariesFile, fileSystem });
          if (data.dataError) throw Object.assign(new Error(data.dataError), { status: 503 });
          records = data.records;
          const knownUrls = new Set(records.map((record) => record.url));
          const current = await loadReviewState(reviewStateFile, fileSystem);
          if (current.recovered_from_backup) console.warn(`Recovered review decisions from ${reviewStateFile}.backup; decisions committed after that backup may be unavailable.`);
          let next;
          try { next = applyReviewDecisions(current.state, payload?.decisions, knownUrls); } catch (error) { error.status ??= 400; throw error; }
          try { await commitReviewState(reviewStateFile, next, fileSystem); } catch (error) { error.status ??= 500; throw error; }
          reviewState = next;
          return reviewState;
        }, { fileSystem }));
        writeQueue = operation.catch(() => {});
        const result = await operation;
        sendJson(response, 200, result);
      } catch (error) { sendJson(response, error.status ?? 500, { error: error.message }); }
      return;
    }
    if (url.pathname === '/favicon.ico') { response.writeHead(204); response.end(); return; }
    sendJson(response, request.method === 'GET' ? 404 : 405, { error: 'Not found.' });
  });
  return { server, records, dataError: initialData.dataError, emptyMessage: initialData.emptyMessage, getReviewState: () => reviewState, reviewStateFile };
}

export async function startReviewServer(options = {}) {
  const { host = '127.0.0.1', port = Number(process.env.PORT ?? 3000), ...applicationOptions } = options;
  const application = await createReviewApplication(applicationOptions);
  await new Promise((resolve, reject) => { application.server.once('error', reject); application.server.listen(port, host, resolve); });
  return { ...application, host, port: application.server.address().port, close: () => new Promise((resolve, reject) => application.server.close((error) => error ? reject(error) : resolve())) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const app = await startReviewServer();
  console.log(`FAE review application: http://${app.host}:${app.port}/`);
  console.log('Press Ctrl+C to stop the local server.');
}
