export const prototypeStyles = `
:root { color-scheme: light; font-family: Inter, "Segoe UI", Arial, sans-serif; color: #172333; background: #f4f7f9; }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
html { scroll-padding-bottom: calc(7rem + env(safe-area-inset-bottom, 0px)); }
body { margin: 0; line-height: 1.5; }
a { color: #005b99; overflow-wrap: anywhere; }
button, input, select { font: inherit; }
button, input[type="checkbox"], select { min-block-size: 2.25rem; }
:where(a, button, input, select, summary):focus-visible { outline: 3px solid #f5a623; outline-offset: 3px; }
.skip-link { position: fixed; inset: .75rem auto auto .75rem; z-index: 10; padding: .5rem .75rem; background: #fff; color: #172333; transform: translateY(-200%); }
.skip-link:focus { transform: translateY(0); }
.app-header { background: #063b5c; color: #fff; padding: 1.25rem max(1rem, calc((100vw - 76rem) / 2)); }
.app-header h1 { margin: 0; font-size: clamp(1.45rem, 3vw, 2rem); }
.app-header p { margin: .25rem 0 1rem; color: #d6e8f3; }
.primary-nav { display: flex; flex-wrap: wrap; gap: .5rem; }
.primary-nav button { border: 1px solid #9fc5db; background: transparent; color: inherit; padding: .4rem .8rem; border-radius: .25rem; cursor: pointer; }
.primary-nav button[aria-current="page"] { background: #fff; color: #063b5c; font-weight: 700; }
main { width: min(76rem, calc(100% - 2rem)); margin: 1.5rem auto; padding-bottom: 6rem; }
.prototype-note, .empty-state { border: 1px solid #b8ccd9; background: #eaf4fa; padding: .8rem 1rem; border-radius: .35rem; }
.controls { display: grid; grid-template-columns: minmax(14rem, 2fr) minmax(10rem, 1fr) minmax(11rem, 1fr); gap: 1rem; margin: 1.25rem 0; }
.controls label { display: grid; gap: .3rem; font-weight: 700; }
input, select { width: 100%; border: 1px solid #7d96a8; background: #fff; border-radius: .25rem; padding: .4rem .55rem; color: #172333; }
.selection-toolbar { position: fixed; z-index: 5; inset: auto auto max(1rem, env(safe-area-inset-bottom, 0px)) 50%; translate: -50% 0; display: flex; align-items: center; gap: .75rem; max-width: calc(100% - 2rem); padding: .65rem .75rem; border: 1px solid #176d94; border-radius: .45rem; background: #fff; box-shadow: 0 .35rem 1.25rem rgb(18 44 60 / .2); }
.selection-toolbar strong { white-space: nowrap; }
.selection-toolbar [role="group"] { display: flex; flex-wrap: wrap; gap: .5rem; }
.selection-toolbar button, .card footer button, .toast button { border: 1px solid #176d94; background: #fff; color: #064d70; border-radius: .25rem; padding: .4rem .7rem; cursor: pointer; }
.selection-toolbar button.primary { background: #075c88; color: #fff; }
button:disabled { cursor: not-allowed; opacity: .55; }
.view-heading { display: flex; align-items: baseline; justify-content: space-between; gap: 1rem; }
.view-heading h2 { margin: 0; }
.count { color: #476174; font-weight: 600; }
.cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 32rem), 1fr)); align-items: stretch; gap: .9rem; }
.card { container-type: inline-size; display: flex; flex-direction: column; min-inline-size: 0; border: 1px solid #c5d0d8; border-radius: .45rem; background: #fff; padding: 1rem; box-shadow: 0 1px 2px rgb(18 44 60 / .08); }
.card:has(input:checked) { outline: 3px solid #7bb8d4; outline-offset: 1px; }
.card header { display: flex; justify-content: space-between; align-items: start; gap: 1rem; }
.card h3 { margin: 0; font-size: 1.1rem; line-height: 1.3; }
.selection { display: flex; align-items: center; gap: .4rem; white-space: nowrap; font-weight: 700; }
.selection input { width: 1.1rem; min-block-size: 1.1rem; }
.metadata { display: grid; grid-template-columns: repeat(4, minmax(8rem, 1fr)); gap: .65rem 1rem; margin: .9rem 0; }
.metadata div { min-width: 0; }
.metadata dt { color: #506b7d; font-size: .82rem; font-weight: 700; }
.metadata dd { margin: .1rem 0 0; overflow-wrap: anywhere; }
.status { display: inline-block; border: 1px solid #8c9ca6; border-radius: 99px; padding: .1rem .5rem; font-size: .84rem; font-weight: 700; }
.summary { margin: .85rem 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.summary-warning { margin: .85rem 0 0; border-inline-start: .3rem solid #a95c00; padding: .55rem .7rem; background: #fff4df; color: #613400; font-weight: 700; }
.card footer { display: flex; flex-wrap: wrap; align-items: center; gap: .75rem; margin-block-start: auto; border-top: 1px solid #e0e7eb; padding-top: .8rem; }
.source-link { flex: 1 1 14rem; min-inline-size: 0; font-size: .9rem; }
.card footer button { flex: none; margin-inline-start: auto; }
.notification-region { position: fixed; z-index: 6; inset: auto max(1rem, env(safe-area-inset-right, 0px)) max(1rem, env(safe-area-inset-bottom, 0px)) auto; max-inline-size: min(24rem, calc(100% - 2rem)); }
body.has-selection .notification-region { bottom: calc(5.5rem + env(safe-area-inset-bottom, 0px)); }
.toast { display: flex; align-items: start; gap: .75rem; padding: .75rem; border: 1px solid #176d94; border-radius: .45rem; background: #fff; box-shadow: 0 .35rem 1.25rem rgb(18 44 60 / .2); }
.toast[data-kind="error"] { border-color: #9b271f; }
.toast p { flex: 1; margin: 0; overflow-wrap: anywhere; }
.toast button { flex: none; }
dialog { max-width: min(32rem, calc(100% - 2rem)); border: 1px solid #48697c; border-radius: .45rem; padding: 1.25rem; color: #172333; }
dialog::backdrop { background: rgb(0 27 45 / .5); }
dialog menu { display: flex; justify-content: end; gap: .5rem; padding: 0; margin: 1.25rem 0 0; }
dialog button { border: 1px solid #176d94; border-radius: .25rem; background: #fff; padding: .45rem .75rem; }
dialog .danger { background: #9b271f; color: #fff; border-color: #9b271f; }
@container (max-width: 35rem) { .card header { display: block; } .selection { margin-top: .7rem; } .metadata { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 44rem) { .controls { grid-template-columns: 1fr; } main { width: min(100% - 1rem, 76rem); } .selection-toolbar { width: calc(100% - 1rem); justify-content: space-between; bottom: max(.5rem, env(safe-area-inset-bottom, 0px)); } .notification-region { inset-inline: .5rem; bottom: calc(5.5rem + env(safe-area-inset-bottom, 0px)); max-inline-size: none; } body:not(.has-selection) .notification-region { bottom: max(.5rem, env(safe-area-inset-bottom, 0px)); } }
@media (pointer: coarse) { button, input[type="checkbox"], select { min-block-size: 2.75rem; } }
@media (forced-colors: active) { .card, .prototype-note, .empty-state, dialog { border-color: CanvasText; } :where(a, button, input, select, summary):focus-visible { outline-color: Highlight; } }
`;

export function prototypeScript(recordsJson, { persistentReview = false, dataError = '', emptyMessage = '' } = {}) {
  return `
const records = ${recordsJson};
const persistentReview = ${persistentReview};
const state = { view: 'home', query: '', topic: '', sort: 'newest', decisions: new Map(), selected: new Set(), pendingWrites: 0, reviewLoaded: !persistentReview, dataAvailable: ${!dataError} };
const dataError = ${JSON.stringify(dataError)};
const emptyMessage = ${JSON.stringify(emptyMessage)};
const viewReviewStatus = { home: 'unreviewed', bookmarked: 'bookmarked', dismissed: 'dismissed' };
const elements = {
  heading: document.querySelector('#view-heading'), count: document.querySelector('#record-count'), cards: document.querySelector('#cards'),
  controls: document.querySelector('#controls'), selectionToolbar: document.querySelector('#selection-toolbar'), selected: document.querySelector('#selected-count'),
  status: document.querySelector('#status-message'), dialog: document.querySelector('#dismiss-dialog'), dialogCount: document.querySelector('#dismiss-count'),
  search: document.querySelector('#search'), topic: document.querySelector('#topic-filter'), sort: document.querySelector('#sort-order'), nav: document.querySelector('#primary-nav'),
  toast: document.querySelector('#toast'), toastMessage: document.querySelector('#toast-message'), toastClose: document.querySelector('#toast-close'), loadError: document.querySelector('#review-load-error'), loadErrorText: document.querySelector('#review-load-error-text'), loadRetry: document.querySelector('#retry-review-load')
};
let notificationTimer;
let notificationTrigger;
let saveQueue = Promise.resolve();
function hideNotification({ restoreFocus = false } = {}) {
  clearTimeout(notificationTimer); elements.toast.hidden = true; elements.toastMessage.textContent = '';
  if (restoreFocus && notificationTrigger?.isConnected) notificationTrigger.focus();
}
function displayStatus(value, { kind = 'success' } = {}) {
  clearTimeout(notificationTimer); notificationTrigger = document.activeElement; elements.toast.dataset.kind = kind; elements.toast.hidden = false;
  elements.toastMessage.textContent = ''; requestAnimationFrame(() => { elements.toastMessage.textContent = value; });
  if (kind === 'error') return;
  const dismissWhenUnfocused = () => {
    if (elements.toast.matches(':focus-within')) { elements.toast.addEventListener('focusout', dismissWhenUnfocused, { once: true }); return; }
    hideNotification();
  };
  notificationTimer = setTimeout(dismissWhenUnfocused, 4000);
}
function reviewStatus(record) { return state.decisions.get(record.id) || 'unreviewed'; }
function applyReviewState(reviewState) {
  if (!reviewState || reviewState.schema_version !== 1 || !reviewState.decisions || typeof reviewState.decisions !== 'object') throw new Error('The saved review state is invalid.');
  state.decisions = new Map(Object.entries(reviewState.decisions).map(([url, decision]) => [url, decision.status]));
}
async function persistReviewUpdates(updates) {
  if (!persistentReview) { for (const update of updates) update.status === 'unreviewed' ? state.decisions.delete(update.url) : state.decisions.set(update.url, update.status); return true; }
  state.pendingWrites += 1; render();
  try {
    const response = await fetch('/api/review-state', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ decisions: updates }) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'The review decision could not be saved.');
    applyReviewState(result);
    return true;
  } catch (error) { displayStatus('Review decision was not saved: ' + error.message, { kind: 'error' }); return false; }
  finally { state.pendingWrites -= 1; render(); }
}
function queueReviewUpdates(updates) {
  const operation = saveQueue.then(() => persistReviewUpdates(updates));
  saveQueue = operation.catch(() => {});
  return operation;
}
function setReviewAvailability(available, message = '') {
  state.reviewLoaded = available && state.dataAvailable;
  if (!persistentReview) return;
  elements.loadError.hidden = available;
  elements.loadErrorText.textContent = message;
  elements.nav.querySelectorAll('button').forEach((button) => { button.disabled = !state.reviewLoaded; });
  if (!state.reviewLoaded) { elements.controls.hidden = true; elements.selectionToolbar.hidden = true; document.body.classList.remove('has-selection'); elements.cards.replaceChildren(); const error = document.createElement('p'); error.className = 'empty-state'; error.textContent = dataError || 'Saved review decisions could not be loaded. Review actions are disabled until loading succeeds.'; elements.cards.append(error); }
}
function filteredRecords() {
  const terms = state.query.trim().toLocaleLowerCase();
  return records.filter((record) => {
    if (reviewStatus(record) !== viewReviewStatus[state.view]) return false;
    if (state.view === 'home' && state.topic && record.topic !== state.topic) return false;
    return !terms || [record.title, record.topic, record.author, record.summary].join(' ').toLocaleLowerCase().includes(terms);
  }).sort((left, right) => state.sort === 'oldest' ? left.postedDateSortKey.localeCompare(right.postedDateSortKey) : state.sort === 'title' ? left.title.localeCompare(right.title) : right.postedDateSortKey.localeCompare(left.postedDateSortKey));
}
function card(record) {
  const article = document.createElement('article'); article.className = 'card';
  const header = document.createElement('header');
  const heading = document.createElement('h3'); const link = document.createElement('a'); link.className = 'card-link'; link.href = record.url; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.textContent = record.title; heading.append(link); header.append(heading);
  if (state.view === 'home') { const label = document.createElement('label'); label.className = 'selection'; const checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.checked = state.selected.has(record.id); checkbox.dataset.select = record.id; checkbox.setAttribute('aria-label', 'Select ' + record.title + ' for dismissal'); label.append(checkbox, document.createTextNode('Select')); header.append(label); }
  article.append(header);
  const metadata = document.createElement('dl'); metadata.className = 'metadata';
  [['Topic', record.topic], ['Posted', record.postedDate], ['Author', record.author], ['Forum status', record.forumStatus || 'No status displayed']].forEach(([term, value]) => { const entry = document.createElement('div'); const dt = document.createElement('dt'); dt.textContent = term; const dd = document.createElement('dd'); if (term === 'Forum status' && record.forumStatus) { const badge = document.createElement('span'); badge.className = 'status'; badge.textContent = value; dd.append(badge); } else dd.textContent = value; entry.append(dt, dd); metadata.append(entry); }); article.append(metadata);
  const summary = document.createElement('p'); summary.className = 'summary'; summary.textContent = record.summary; article.append(summary);
  if (record.summaryOutdated) { const warning = document.createElement('p'); warning.className = 'summary-warning'; warning.textContent = 'Summary pending update. The original post changed since this summary was generated.'; article.append(warning); }
  const footer = document.createElement('footer'); const source = document.createElement('a'); source.className = 'source-link'; source.href = record.url; source.target = '_blank'; source.rel = 'noopener noreferrer'; source.textContent = record.url; footer.append(source);
  const action = document.createElement('button'); action.type = 'button'; action.dataset.action = state.view === 'bookmarked' ? 'unbookmark' : state.view === 'dismissed' ? 'restore' : 'bookmark'; action.dataset.id = record.id; action.textContent = state.view === 'bookmarked' ? 'Remove bookmark' : state.view === 'dismissed' ? 'Restore to Home' : 'Bookmark'; action.disabled = state.pendingWrites > 0; action.setAttribute('aria-label', action.textContent + ': ' + record.title); footer.append(action); article.append(footer); return article;
}
function render() {
  if (!state.dataAvailable) { elements.controls.hidden = true; elements.selectionToolbar.hidden = true; document.body.classList.remove('has-selection'); elements.cards.replaceChildren(); const error = document.createElement('p'); error.className = 'empty-state'; error.textContent = dataError; elements.cards.append(error); elements.count.textContent = '0 discussions'; return; }
  const visible = filteredRecords(); const labels = { home: 'Discussions for review', bookmarked: 'Bookmarked discussions', dismissed: 'Dismissed discussions' };
  elements.heading.textContent = labels[state.view]; elements.count.textContent = visible.length + (visible.length === 1 ? ' discussion' : ' discussions'); elements.cards.replaceChildren(...visible.map(card));
  const isHome = state.view === 'home'; const hasSelection = isHome && state.selected.size > 0;
  elements.controls.hidden = !isHome; elements.selectionToolbar.hidden = !hasSelection; document.body.classList.toggle('has-selection', hasSelection);
  elements.selected.textContent = state.selected.size + (state.selected.size === 1 ? ' selected' : ' selected'); document.querySelector('#dismiss-selected').disabled = state.selected.size === 0 || state.pendingWrites > 0; document.querySelector('#clear-selection').disabled = state.selected.size === 0 || state.pendingWrites > 0;
  elements.nav.querySelectorAll('button').forEach((button) => button.setAttribute('aria-current', button.dataset.view === state.view ? 'page' : 'false'));
  if (!visible.length) { const empty = document.createElement('p'); empty.className = 'empty-state'; empty.textContent = state.view === 'home' && !records.length && emptyMessage ? emptyMessage : state.view === 'home' ? 'No discussions match the current review filters.' : 'No discussions are in this view.'; elements.cards.append(empty); }
}
elements.nav.addEventListener('click', (event) => { const button = event.target.closest('button[data-view]'); if (!button || !state.reviewLoaded) return; state.view = button.dataset.view; state.selected.clear(); render(); });
elements.search.addEventListener('input', (event) => { state.query = event.target.value; render(); }); elements.topic.addEventListener('change', (event) => { state.topic = event.target.value; render(); }); elements.sort.addEventListener('change', (event) => { state.sort = event.target.value; render(); });
elements.cards.addEventListener('change', (event) => { const checkbox = event.target.closest('input[data-select]'); if (!checkbox || !state.reviewLoaded) return; checkbox.checked ? state.selected.add(checkbox.dataset.select) : state.selected.delete(checkbox.dataset.select); render(); });
elements.cards.addEventListener('click', async (event) => { const button = event.target.closest('button[data-action]'); if (!button || !state.reviewLoaded || state.pendingWrites) return; const id = button.dataset.id; const action = button.dataset.action; const saved = await queueReviewUpdates([{ url: id, status: action === 'bookmark' ? 'bookmarked' : 'unreviewed' }]); if (!saved) return; state.selected.delete(id); displayStatus(action === 'bookmark' ? 'Discussion bookmarked.' : action === 'unbookmark' ? 'Bookmark removed; discussion returned to Home.' : 'Discussion restored to Home.'); render(); });
document.querySelector('#clear-selection').addEventListener('click', () => { state.selected.clear(); render(); });
document.querySelector('#dismiss-selected').addEventListener('click', () => { elements.dialogCount.textContent = String(state.selected.size); elements.dialog.showModal(); });
document.querySelector('#cancel-dismiss').addEventListener('click', () => elements.dialog.close());
document.querySelector('#confirm-dismiss').addEventListener('click', async () => { const selected = [...state.selected]; if (!selected.length || state.pendingWrites) return; const saved = await queueReviewUpdates(selected.map((url) => ({ url, status: 'dismissed' }))); if (!saved) return; state.selected.clear(); elements.dialog.close(); displayStatus(selected.length + (selected.length === 1 ? ' discussion dismissed.' : ' discussions dismissed.')); render(); });
elements.toastClose.addEventListener('click', () => hideNotification({ restoreFocus: true }));
async function initialize() {
  if (!state.dataAvailable) { render(); return; }
  if (persistentReview) {
    setReviewAvailability(false);
    try { const response = await fetch('/api/review-state', { cache: 'no-store' }); const result = await response.json(); if (!response.ok) throw new Error(result.error || 'The saved review state could not be loaded.'); applyReviewState(result); setReviewAvailability(true); }
    catch (error) { const message = 'Saved review decisions are unavailable: ' + error.message; setReviewAvailability(false, message); displayStatus(message, { kind: 'error' }); return; }
  }
  render();
}
elements.loadRetry?.addEventListener('click', initialize);
initialize();
`;
}

export function prototypeDocument(records, { persistentReview = false, dataError = '', emptyMessage = '' } = {}) {
  const topics = [...new Set(records.map((record) => record.topic))].sort((a, b) => a.localeCompare(b));
  const options = topics.map((topic) => `<option value="${escapeHtmlAttribute(topic)}">${escapeHtmlText(topic)}</option>`).join('');
  const data = JSON.stringify(records).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Infineon Forum Digest | FAE Review</title><style>${prototypeStyles}</style></head>
<body><a class="skip-link" href="#view-heading">Skip to discussions</a><header class="app-header"><h1>Infineon Forum Digest</h1><p>${persistentReview ? 'Local persistent interface for Field Application Engineer discussion review.' : 'Prototype interface for Field Application Engineer discussion review.'}</p><nav id="primary-nav" class="primary-nav" aria-label="Primary"><button type="button" data-view="home" aria-current="page">Home</button><button type="button" data-view="bookmarked" aria-current="false">Bookmarks</button><button type="button" data-view="dismissed" aria-current="false">Dismissed</button></nav></header>
<main><p class="prototype-note">${persistentReview ? 'Review decisions are saved locally by this review application. Forum status is informational only. Bookmark retention protection is active for collector retention.' : 'Nonpersistent prototype: review decisions are held in memory and reset when this file is reloaded. Use npm.cmd run review to save review decisions. Forum status is informational only.'}</p><p id="review-load-error" class="empty-state" role="alert" hidden><span id="review-load-error-text"></span> <button id="retry-review-load" type="button">Retry loading decisions</button></p><search id="controls" class="controls"><label for="search">Search discussions<input id="search" type="search" placeholder="Title, topic, author, or summary"></label><label for="topic-filter">Forum topic<select id="topic-filter"><option value="">All topics</option>${options}</select></label><label for="sort-order">Sort by<select id="sort-order"><option value="newest">Posting date: newest first</option><option value="oldest">Posting date: oldest first</option><option value="title">Discussion title: A–Z</option></select></label></search><div class="view-heading"><h2 id="view-heading" tabindex="-1">Discussions for review</h2><p id="record-count" class="count"></p></div><section id="cards" class="cards" aria-labelledby="view-heading"></section></main>
<section id="selection-toolbar" class="selection-toolbar" aria-label="Selected discussion actions" aria-controls="cards" hidden><strong id="selected-count">0 selected</strong><div role="group" aria-label="Selection actions"><button id="clear-selection" type="button">Clear selection</button><button id="dismiss-selected" class="primary" type="button">Dismiss selected</button></div></section><section class="notification-region" aria-label="Notifications"><div id="toast" class="toast" hidden><p id="toast-message" role="status" aria-live="polite"></p><button id="toast-close" type="button">Close</button></div></section>
<dialog id="dismiss-dialog" aria-labelledby="dismiss-title"><h2 id="dismiss-title">Dismiss selected discussions?</h2><p><span id="dismiss-count"></span> selected discussion(s) will be removed from Home${persistentReview ? ' and saved to the local review state.' : ' for this browser session.'} They remain available in the Dismissed view.</p><menu><button id="cancel-dismiss" type="button">Cancel</button><button id="confirm-dismiss" class="danger" type="button">Dismiss</button></menu></dialog><script>${prototypeScript(data, { persistentReview, dataError, emptyMessage })}</script></body></html>`;
}

function escapeHtmlText(value) { return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function escapeHtmlAttribute(value) { return escapeHtmlText(value).replace(/"/g, '&quot;'); }
