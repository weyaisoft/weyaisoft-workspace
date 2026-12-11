// trace: BRN-0042 REQ-0053 ARC-0025 IMP-0029
'use strict';

const systemTheme = window.matchMedia('(prefers-color-scheme: dark)');
let themePreference = null;
try { themePreference = localStorage.getItem('capsuleer-theme'); } catch { /* Storage is optional. */ }
function applyTheme() {
  const dark = ['light', 'dark'].includes(themePreference) ? themePreference === 'dark' : systemTheme.matches;
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  const button = document.getElementById('theme-toggle');
  if (button) {
    button.setAttribute('aria-pressed', String(dark));
    button.title = dark ? 'Switch to light mode' : 'Switch to dark mode';
    button.textContent = dark ? '☀' : '☾';
  }
}
applyTheme();
systemTheme.addEventListener('change', applyTheme);
window.addEventListener('storage', event => {
  if (event.key === 'capsuleer-theme' || event.key === null) { themePreference = event.newValue; applyTheme(); }
});
document.addEventListener('DOMContentLoaded', () => {
applyTheme();
document.getElementById('theme-toggle').addEventListener('click', () => {
  themePreference = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem('capsuleer-theme', themePreference); } catch { /* Keep the choice for this page when storage is unavailable. */ }
  applyTheme();
});

const $ = (selector, root = document) => root.querySelector(selector);
const main = $('#main');
const titles = { overview: 'Overview', plan: 'Plan', work: 'Active work', verification: 'Verification', documents: 'Documents', records: 'Decisions & history' };
const stages = { BRN: 'Ideas', REQ: 'Requirements', ARC: 'Architecture', IMP: 'Delivery', TST: 'Acceptance tests' };
const statuses = { draft: 'Draft', accepted: 'Accepted', implemented: 'Implemented', verified: 'Verified', in_progress: 'In progress', open: 'Open', blocked: 'Blocked', retired: 'Retired', superseded: 'Superseded', closed: 'Closed' };
let saved = {};
try { saved = JSON.parse(sessionStorage.getItem('capsuleer-atlas') || '{}'); } catch { /* Storage can be disabled. */ }
const state = { tab: 'overview', query: '', status: '', stage: '', record: 'history', folder: '', recordDate: '', ...saved };
if (!titles[state.tab]) state.tab = 'overview';
const expanded = new Set();
let snapshot = null;
let itemIndex = new Map();
let documentPaths = new Set();
let inFlight = false;
let changedNote = '';
let readerPath = '';
let readerRequest = 0;
let readerOpener = null;

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (value !== null && value !== undefined) node.setAttribute(key, String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child !== null && child !== undefined) node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}
function persist() { try { sessionStorage.setItem('capsuleer-atlas', JSON.stringify(state)); } catch { /* Storage is optional. */ } }
function friendly(value) { return String(value ?? '').replaceAll('_', ' ').replace(/^[a-z]/, c => c.toUpperCase()); }
function badge(status) {
  const style = ['verified', 'closed'].includes(status) ? 'good' : ['implemented', 'in_progress'].includes(status) ? 'progress' : status === 'blocked' ? 'warning' : ['retired', 'superseded'].includes(status) ? 'retired' : '';
  return el('span', { class: `badge ${style}`, 'data-status': status || 'unknown' }, statuses[status] || friendly(status || 'unknown'));
}
function sourceButton(path, label = path) { return el('button', { type: 'button', class: 'text-button source', 'data-document': path }, label); }
function gotoButton(tab, text, fields = {}) { return el('button', { type: 'button', class: 'text-button', onclick: () => navigate(tab, fields) }, text); }
function collection(name) { return snapshot?.collections?.[name] || []; }
function planned(stage) { return snapshot.items.filter(item => item.stage === stage); }
function complete(item) { return ['implemented', 'verified'].includes(item.status); }
function active(items) { return items.filter(item => item.status !== 'retired'); }
function matches(value) { return !state.query || JSON.stringify(value).toLocaleLowerCase().includes(state.query.toLocaleLowerCase()); }
function statusMatches(row) { return !state.status || row.status === state.status; }
function noRows(text = 'No records match these filters.') { return el('div', { class: 'empty' }, text); }
function time(value, withTime = false) {
  if (!value) return 'Date not recorded';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London', ...(withTime ? { hour: '2-digit', minute: '2-digit', timeZoneName: 'short', hour12: false } : {}) }).format(date);
}
function selectedOptions(options, current) { return options.map(([value, label]) => el('option', { value, ...(value === current ? { selected: '' } : {}) }, label)); }
function filter(label, key, options) {
  return el('label', { class: 'field' }, label, el('select', { id: `filter-${key}`, onchange: event => { state[key] = event.target.value; persist(); render(); } }, selectedOptions(options, state[key])));
}
function toolbar(extra = [], statusRows = null) {
  const search = el('input', { id: 'search', type: 'search', placeholder: 'Search titles, IDs and content…', value: state.query,
    oninput: event => { state.query = event.target.value; persist(); render(); } });
  const fields = [el('label', { class: 'field search' }, 'Search this view', search), ...extra];
  if (statusRows) {
    const values = [...new Set(statusRows.map(row => row.status || 'unknown'))].sort();
    fields.push(filter('Status', 'status', [['', 'All statuses'], ...values.map(status => [status, statuses[status] || friendly(status)])]));
  }
  fields.push(el('div', { class: 'chips' },
    el('button', { type: 'button', class: 'text-button', onclick: () => main.querySelectorAll('details.record').forEach(node => { node.open = true; }) }, 'Expand shown'),
    el('button', { type: 'button', class: 'text-button', onclick: () => main.querySelectorAll('details.record').forEach(node => { node.open = false; }) }, 'Collapse shown')));
  return el('div', { class: 'toolbar' }, fields);
}
let openHelp = null;
let helpCloseTimer;
function helpElements() {
  if (!openHelp) return {};
  return { button: document.getElementById(`help-button-${openHelp.key}`), popup: document.getElementById(`help-content-${openHelp.key}`) };
}
function closeHelp() {
  clearTimeout(helpCloseTimer);
  const { button, popup } = helpElements();
  if (popup?.matches(':popover-open')) popup.hidePopover();
  button?.setAttribute('aria-expanded', 'false');
  openHelp = null;
}
function placeTooltip(popup, anchor) {
  const view = window.visualViewport;
  const x = view?.offsetLeft || 0, y = view?.offsetTop || 0;
  const width = view?.width || innerWidth, height = view?.height || innerHeight;
  if (width <= 24 || height <= 24 || anchor.bottom < y || anchor.top > y + height || anchor.right < x || anchor.left > x + width) return false;
  const cssWidth = parseFloat(getComputedStyle(popup).width);
  const zoom = popup.currentCSSZoom || (cssWidth > 0 ? popup.getBoundingClientRect().width / cssWidth : 1);
  popup.style.maxWidth = `${Math.min(340, (width - 24) / zoom)}px`;
  popup.style.maxHeight = `${(height - 24) / zoom}px`;
  const box = popup.getBoundingClientRect();
  const left = Math.max(x + 12, Math.min((anchor.left + anchor.right - box.width) / 2, x + width - box.width - 12));
  const above = anchor.top - box.height - 8;
  const top = above >= y + 12 ? above : anchor.bottom + 8;
  // Top-layer fixed positioning starts at the viewport origin, but CSS zoom still scales its offsets.
  popup.style.left = `${left / zoom}px`;
  popup.style.top = `${Math.max(y + 12, Math.min(top, y + height - box.height - 12)) / zoom}px`;
  return true;
}
function positionHelp() {
  const { button, popup } = helpElements();
  if (!button || !popup?.matches(':popover-open')) return;
  if (!placeTooltip(popup, button.getBoundingClientRect())) closeHelp();
}
let activeChartTip = null;
function closeChartTip(target = null) {
  if (!activeChartTip || (target && activeChartTip.target !== target)) return;
  if (activeChartTip.popup.matches(':popover-open')) activeChartTip.popup.hidePopover();
  activeChartTip = null;
}
function positionChartTip() {
  if (!activeChartTip) return;
  const { target, popup, point } = activeChartTip;
  if (!target.isConnected) { closeChartTip(); return; }
  const bounds = target.getBoundingClientRect();
  if (point && (point.x < bounds.left || point.x > bounds.right || point.y < bounds.top || point.y > bounds.bottom)) { closeChartTip(); return; }
  const bar = target.querySelector('.chart-bar')?.getBoundingClientRect();
  const anchor = point ? { left: point.x, right: point.x, top: point.y, bottom: point.y }
    : bar?.width && bar?.height ? bar : bounds;
  if (!placeTooltip(popup, anchor)) closeChartTip();
}
function positionTooltips() { positionHelp(); positionChartTip(); }
function showHelp(key, pinned = false) {
  closeChartTip();
  clearTimeout(helpCloseTimer);
  const same = openHelp?.key === key;
  const keepPinned = same && openHelp.pinned;
  if (!same) closeHelp();
  openHelp = { key, pinned: pinned || keepPinned };
  const { button, popup } = helpElements();
  if (!button || !popup) { openHelp = null; return; }
  button.setAttribute('aria-expanded', 'true');
  if (!popup.matches(':popover-open')) popup.showPopover();
  positionHelp();
}
function delayHelpClose(key) {
  clearTimeout(helpCloseTimer);
  helpCloseTimer = setTimeout(() => {
    if (openHelp?.key !== key || openHelp.pinned) return;
    const { button, popup } = helpElements();
    if (document.activeElement !== button && !button?.matches(':hover') && !popup?.matches(':hover')) closeHelp();
  }, 150);
}
function headingLabel(tag, title, text, key, attrs = {}) {
  if (!text) return el(tag, attrs, title);
  const button = el('button', { type: 'button', id: `help-button-${key}`, class: 'help-button',
    'data-help-key': key, 'aria-label': `Help: ${title}`, 'aria-describedby': `help-content-${key}`, 'aria-expanded': 'false' }, '?');
  const popup = el('span', { id: `help-content-${key}`, class: 'help-popup', role: 'tooltip', popover: 'manual' }, text);
  button.addEventListener('pointerenter', event => { if (event.pointerType !== 'touch') showHelp(key); });
  button.addEventListener('focus', () => showHelp(key));
  button.addEventListener('pointerleave', () => delayHelpClose(key));
  button.addEventListener('blur', () => delayHelpClose(key));
  button.addEventListener('click', () => {
    if (openHelp?.key === key && openHelp.pinned) closeHelp(); else showHelp(key, true);
  });
  popup.addEventListener('pointerenter', () => clearTimeout(helpCloseTimer));
  popup.addEventListener('pointerleave', () => delayHelpClose(key));
  return el('div', { class: 'heading-label' }, el(tag, attrs, title), button, popup);
}
const pageHelp = {
  overview: 'Read-only view of the repository files. File changes appear automatically. This page does not run tests.',
  plan: 'Expand an item to read its description, dependencies, evidence and source file. Search by title, ID or content.',
  work: 'Tasks from memory.yaml. Expand a task for its acceptance check, blockers and evidence.',
  verification: 'This page reads recorded evidence. It does not run tests or validate the repository. Older results may not apply to the current code.',
  documents: 'Archives are listed but not opened or executed. File times use UK local time.',
  records: 'Completed work is in changelog.yaml, decisions in decisions.yaml, lessons in patterns.yaml and project context in memory.yaml.',
};
function heading(title, action = null, help = '', key = '') {
  return el('div', { class: 'section-heading' }, headingLabel('h2', title, help, key), action);
}
const readerTitle = $('#reader-title');
readerTitle.replaceWith(headingLabel('h2', readerTitle.textContent, 'This shows the saved file. Markdown also has an expandable original-text view.', 'reader', { id: 'reader-title' }));
function details(title, contents, key = '') {
  const node = el('details', { class: 'nested' }, el('summary', {}, title));
  if (key) {
    node.dataset.expand = key;
    node.open = expanded.has(key);
  }
  node.append(el('div', { class: 'nested-content' }, contents));
  return node;
}
function safeLink(label, destination, source = '') {
  if (/^https?:\/\//i.test(destination)) {
    try {
      const url = new URL(destination);
      if (url.username || url.password) return document.createTextNode(label);
      return el('a', { href: url.href, target: '_blank', rel: 'noopener noreferrer' }, label);
    } catch { return document.createTextNode(label); }
  }
  const plain = destination.replace(/#.*$/, '').replace(/:\d+$/, '');
  const candidates = [plain];
  if (source) {
    try { candidates.unshift(decodeURIComponent(new URL(plain, `https://source.invalid/${source}`).pathname.slice(1))); } catch { /* Invalid links remain text. */ }
  }
  const path = candidates.find(candidate => documentPaths.has(candidate));
  return path ? sourceButton(path, label) : document.createTextNode(label);
}
function inline(text, source = '') {
  const fragment = document.createDocumentFragment();
  const pattern = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\)|\b(?:BRN|REQ|ARC|IMP|TST)-\d{4,}\b)/g;
  let position = 0;
  for (const match of String(text).matchAll(pattern)) {
    fragment.append(String(text).slice(position, match.index));
    const token = match[0];
    if (token.startsWith('`')) fragment.append(el('code', {}, token.slice(1, -1)));
    else if (token.startsWith('**')) fragment.append(el('strong', {}, token.slice(2, -2)));
    else if (token.startsWith('[')) {
      const parts = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      fragment.append(safeLink(parts[1], parts[2], source));
    } else if (itemIndex.has(token)) fragment.append(el('button', { type: 'button', class: 'trace-link', 'data-item': token }, token));
    else fragment.append(token);
    position = match.index + token.length;
  }
  fragment.append(String(text).slice(position));
  return fragment;
}
function valueNode(value, source = '') {
  if (Array.isArray(value)) return value.length ? el('ul', {}, value.map(row => el('li', {}, valueNode(row, source)))) : el('span', {}, 'None recorded');
  if (value && typeof value === 'object') {
    return el('dl', {}, Object.entries(value).map(([key, child]) => [el('dt', {}, friendly(key)), el('dd', {}, valueNode(child, source))]));
  }
  const text = String(value ?? 'Not recorded');
  if (documentPaths.has(text)) return sourceButton(text);
  if (/^https?:\/\/\S+$/.test(text)) return safeLink(text, text);
  return el('span', {}, inline(text, source));
}
function box(title, value, source = '') { return el('div', { class: 'detail-box' }, el('h3', {}, title), valueNode(value, source)); }
function linkedItems(item) {
  const links = item.links || [];
  const downstream = snapshot.items.filter(candidate => candidate.links?.some(link => link.id === item.id));
  return [links.length ? box('Builds on', elLinks(links.map(link => ({ ...link, title: itemIndex.get(link.id)?.title })))) : null,
    downstream.length ? box('Used by', elLinks(downstream)) : null];
}
function elLinks(rows) {
  return rows.map(row => `${row.id}${row.title ? `: ${row.title}` : ''}${row.relation ? ` (${friendly(row.relation)})` : ''}`);
}
function itemBody(item) {
  const body = el('div', { class: 'record-body prose' }, el('p', {}, inline(item.description || 'No description recorded.', item.source)));
  const links = linkedItems(item).filter(Boolean);
  if (links.length) body.append(el('div', { class: 'detail-grid' }, links));
  if (item.evidence?.length) body.append(box('Recorded evidence', item.evidence, item.source));
  else body.append(el('p', { class: 'record-meta' }, 'No verification evidence recorded on this item.'));
  const files = collection('files').filter(file => file.references?.some(ref => ref.id === item.id));
  if (files.length) body.append(details(`Mapped files (${files.length})`, valueNode(files.map(file => file.path)), `files:${item.id}`));
  if (item.history?.length) body.append(details(`Revision history (${item.history.length})`, valueNode(item.history), `history:${item.id}`));
  const remainder = Object.fromEntries(Object.entries(item).filter(([key]) => !['id', 'title', 'status', 'description', 'links', 'evidence', 'history', 'source', 'stage', 'revision'].includes(key)));
  if (Object.keys(remainder).length) body.append(details('Other recorded fields', valueNode(remainder), `fields:${item.id}`));
  body.append(sourceButton(item.source, `Source: ${item.source}`));
  return body;
}
function record(row, key, title, meta, body) {
  const node = el('details', { class: 'record', 'data-expand': key });
  node.open = expanded.has(key);
  node.append(el('summary', {}, el('span', {}, el('span', { class: 'record-title' }, title), meta ? el('span', { class: 'record-meta' }, meta) : null), row.status ? badge(row.status) : null));
  let loaded = false;
  function populate() { if (!loaded) { node.append(body()); loaded = true; } }
  if (node.open) populate();
  node.addEventListener('toggle', () => { if (node.open) populate(); });
  return node;
}
function itemRow(item) { return record(item, item.id, item.title, `${item.id} · ${stages[item.stage] || item.stage} · Revision ${item.revision ?? 'not recorded'}`, () => itemBody(item)); }
function genericRow(row, key, title, source, omitted = []) {
  return record(row, key, title, [row.id, row.date ? time(row.date) : null].filter(Boolean).join(' · '), () => {
    const fields = Object.fromEntries(Object.entries(row).filter(([name]) => !['title', 'name', 'summary', 'id', 'status', 'date', ...omitted].includes(name)));
    return el('div', { class: 'record-body prose' }, valueNode(fields, source), sourceButton(source, `Source: ${source}`));
  });
}
function metric(label, number, note) { return el('div', { class: 'metric' }, el('span', { class: 'value' }, number), headingLabel('span', label, note, `metric-${label.toLowerCase().replace(/\W+/g, '-')}`, { class: 'label' })); }
function sourceOK(path) { return !snapshot.errors.some(error => error.path === path); }
function countOrUnknown(path, count) { return sourceOK(path) ? count : '—'; }
function svg(tag, attrs = {}, ...children) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
  for (const child of children.flat(Infinity)) node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  return node;
}
function chartPanel(id, title, description) {
  const tooltip = el('div', { id: `tip-${id}`, class: 'chart-tooltip', role: 'tooltip', popover: 'manual' });
  return el('section', { class: 'chart-panel', 'data-chart': id, 'aria-labelledby': `chart-title-${id}` },
    headingLabel('h3', title, description, `chart-${id}`, { id: `chart-title-${id}` }), tooltip);
}
function chartTarget(target, panel, value, label, action) {
  const tooltip = $('.chart-tooltip', panel);
  target.setAttribute('aria-describedby', tooltip.id);
  target.setAttribute('aria-label', `${value} ${label}. Open matching records.`);
  const show = event => {
    const pointer = event?.type.startsWith('pointer');
    if (activeChartTip?.target !== target) {
      closeChartTip();
      tooltip.replaceChildren(el('strong', {}, value), ' ', label);
    }
    activeChartTip = { target, popup: tooltip, point: pointer ? { x: event.clientX, y: event.clientY } : null };
    if (!tooltip.matches(':popover-open')) tooltip.showPopover();
    positionChartTip();
  };
  target.addEventListener('pointerenter', show);
  target.addEventListener('pointermove', show);
  target.addEventListener('focus', show);
  target.addEventListener('pointerleave', () => { if (document.activeElement === target) show(); else closeChartTip(target); });
  target.addEventListener('blur', () => closeChartTip(target));
  target.addEventListener('keydown', event => {
    if (event.key === 'Escape') { closeChartTip(target); event.preventDefault(); }
    if (target.namespaceURI.includes('svg') && ['Enter', ' '].includes(event.key)) { event.preventDefault(); action(); }
  });
  target.addEventListener('click', action);
  return target;
}
function chartTable(id, headingText, rows, firstColumn) {
  const table = el('table', {}, el('caption', {}, headingText),
    el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, firstColumn), el('th', { scope: 'col' }, 'Count'))),
    el('tbody', {}, rows.map(row => el('tr', {}, el('th', { scope: 'row' }, row.label), el('td', {}, row.count)))));
  return details('Data table', el('div', { class: 'chart-table' }, table), `chart-table:${id}`);
}
function statusChart(stage, id, title) {
  const panel = chartPanel(id, title, 'Current status, excluding retired items. Select a bar to read the records.');
  if (!sourceOK('PRD/implementation.yaml')) {
    panel.append(el('p', { class: 'notice' }, 'Source unavailable. Status counts are unknown.'));
    return panel;
  }
  const all = planned(stage), rows = active(all);
  const counts = new Map(['draft', 'accepted', 'implemented', 'verified'].map(status => [status, 0]));
  rows.forEach(row => counts.set(row.status, (counts.get(row.status) || 0) + 1));
  const values = [...counts].map(([status, count]) => ({ status, label: statuses[status] || friendly(status), count }));
  const maximum = Math.max(1, ...values.map(row => row.count));
  panel.append(el('div', { class: 'chart-scale', 'aria-hidden': 'true' }, el('span', {}, '0'), el('span', {}, `${maximum} items`)));
  for (const row of values) {
    const plot = svg('svg', { viewBox: '0 0 100 12', preserveAspectRatio: 'none', 'aria-hidden': 'true', class: 'row-plot' },
      svg('rect', { x: 0, y: 0, width: 100, height: 12, rx: 4, class: 'chart-track' }),
      svg('path', { d: horizontalBar(row.count / maximum * 100), class: 'chart-bar' }));
    const target = el('button', { type: 'button', class: 'chart-row', id: `chart-${id}-${encodeURIComponent(row.status)}`, 'data-status': row.status, 'data-count': row.count },
      el('span', { class: 'chart-row-label' }, row.label), plot, el('span', { class: 'chart-count' }, row.count));
    panel.append(chartTarget(target, panel, row.count, `${title.toLowerCase()}: ${row.label.toLowerCase()}`, () => {
      navigate(stage === 'TST' ? 'verification' : 'plan', { stage: stage === 'TST' ? '' : stage, status: row.status });
      main.focus({ preventScroll: true });
    }));
  }
  $('.help-popup', panel).append(` ${rows.length} current items; ${all.length - rows.length} retired excluded.`);
  panel.append(chartTable(id, title, values, 'Status'));
  return panel;
}
function horizontalBar(width) {
  const radius = Math.min(4, width / 2);
  return width > 0 ? `M0 0 H${width - radius} Q${width} 0 ${width} ${radius} V${12 - radius} Q${width} 12 ${width - radius} 12 H0 Z` : '';
}
function completionRows() {
  const counts = new Map();
  let undated = 0;
  for (const entry of collection('entries')) {
    if (entry.status !== 'verified') continue;
    const day = entry.date;
    const parsed = typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) ? new Date(`${day}T12:00:00Z`) : null;
    if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== day) { undated++; continue; }
    counts.set(day, (counts.get(day) || 0) + 1);
  }
  return { rows: [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([date, count]) => ({ date, count, label: time(date) })), undated };
}
function completionsChart() {
  const panel = chartPanel('completions', 'Changelog by date', 'Counts verified changelog entries, not individual tasks or release progress. Only recorded dates are plotted. Select a bar to read the entries.');
  if (!sourceOK('changelog.yaml')) {
    panel.append(el('p', { class: 'notice' }, 'Changelog unavailable. Historical counts are unknown.'));
    return panel;
  }
  const { rows, undated } = completionRows();
  const action = row => () => { navigate('records', { record: 'history', recordDate: row.date, status: 'verified' }); main.focus({ preventScroll: true }); };
  if (!rows.length) panel.append(el('p', { class: 'chart-empty' }, 'No dated, verified entries recorded.'));
  else if (rows.length === 1) {
    const row = rows[0];
    panel.append(chartTarget(el('button', { type: 'button', class: 'single-date date-mark', 'data-date': row.date, 'data-count': row.count, id: `chart-date-${row.date}` },
      el('strong', {}, row.count), el('span', {}, `verified ${row.count === 1 ? 'entry' : 'entries'}`), el('span', {}, row.label)), panel, row.count, `verified entries on ${row.label}`, action(row)));
  } else {
    const maximum = Math.max(...rows.map(row => row.count));
    const width = Math.max(260, rows.length * 48 + 40), baseline = 138, top = 25, step = (width - 40) / rows.length;
    const plot = svg('svg', { width, height: 174, viewBox: `0 0 ${width} 174`, class: 'date-plot', role: 'group', 'aria-label': 'Verified changelog entries by date' },
      svg('line', { x1: 30, x2: width - 5, y1: baseline, y2: baseline, class: 'chart-axis' }),
      svg('line', { x1: 30, x2: width - 5, y1: top, y2: top, class: 'chart-axis' }),
      svg('text', { x: 23, y: baseline + 4, 'text-anchor': 'end', class: 'chart-label' }, '0'),
      svg('text', { x: 23, y: top + 4, 'text-anchor': 'end', class: 'chart-label' }, maximum));
    rows.forEach((row, index) => {
      const x = 30 + step * index + step / 2, height = row.count / maximum * (baseline - top), y = baseline - height;
      const radius = Math.min(4, height / 2);
      const bar = svg('path', { d: `M${x - 9} ${baseline} V${y + radius} Q${x - 9} ${y} ${x - 9 + radius} ${y} H${x + 9 - radius} Q${x + 9} ${y} ${x + 9} ${y + radius} V${baseline} Z`, class: 'chart-bar' });
      const label = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'Europe/London' }).format(new Date(`${row.date}T12:00:00Z`));
      const group = svg('g', { tabindex: 0, role: 'button', class: 'chart-mark date-mark', id: `chart-date-${row.date}`, 'data-date': row.date, 'data-count': row.count },
        svg('rect', { x: x - step / 2 + 2, y: 0, width: step - 4, height: 174, class: 'chart-hit' }), bar,
        svg('text', { x, y: 160, 'text-anchor': 'middle', class: 'chart-label' }, label));
      if (row.count === maximum || index === rows.length - 1) group.append(svg('text', { x, y: y - 8, 'text-anchor': 'middle', class: 'chart-label' }, row.count));
      plot.append(chartTarget(group, panel, row.count, `verified entries on ${row.label}`, action(row)));
    });
    panel.append(el('div', { class: 'date-scroll', tabindex: 0, 'aria-label': 'Completion chart; scroll horizontally for all recorded dates' }, plot));
  }
  if (undated) panel.append(el('p', { class: 'chart-note' }, `${undated} verified ${undated === 1 ? 'entry has' : 'entries have'} no valid date and ${undated === 1 ? 'is' : 'are'} not plotted.`));
  if (rows.length) panel.append(el('p', { class: 'chart-note' }, `${time(rows[0].date)} to ${time(rows.at(-1).date)}`));
  panel.append(chartTable('completions', 'Verified changelog entries by recorded date', rows, 'Recorded date'));
  return panel;
}
function liveCharts() {
  const patterns = svg('svg', { width: 0, height: 0, class: 'chart-definitions', 'aria-hidden': 'true' },
    svg('defs', {}, svg('pattern', { id: 'chart-hatch', width: 6, height: 6, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' },
      svg('line', { x1: 0, x2: 0, y1: 0, y2: 6, class: 'chart-hatch' }))));
  return el('div', { class: 'live-charts', 'aria-label': 'Live progress charts' }, patterns,
    statusChart('IMP', 'delivery', 'Delivery status'), statusChart('TST', 'tests', 'Acceptance tests'), completionsChart());
}
function overview() {
  const delivery = active(planned('IMP'));
  const tests = active(planned('TST'));
  const tasks = collection('active_tasks');
  const release = itemIndex.get('REQ-0022');
  if (release) main.append(el('section', { class: 'release', 'aria-label': 'First release' },
    el('div', { class: 'release-intro' }, el('div', {},
      headingLabel('h2', 'CAS · Capsule App Shell', 'First release. Accepted means agreed scope. Implementation and verification are counted separately; these are not overall release percentages.', 'release'),
      el('button', { type: 'button', class: 'text-button', 'data-item': release.id }, 'Read release requirement')), badge(release.status))));
  main.append(el('section', { class: 'metrics', 'aria-label': 'Recorded project status' },
    metric('Delivery items implemented', countOrUnknown('PRD/implementation.yaml', `${delivery.filter(complete).length} / ${delivery.length}`), 'Implemented or verified; retired excluded'),
    metric('Acceptance tests verified', countOrUnknown('PRD/implementation.yaml', `${tests.filter(row => row.status === 'verified').length} / ${tests.length}`), 'Recorded evidence, not a fresh test run'),
    metric('Active tasks', countOrUnknown('memory.yaml', tasks.filter(row => row.status !== 'verified').length), 'From memory.yaml'),
    metric('Verified changelog entries', countOrUnknown('changelog.yaml', collection('entries').filter(row => row.status === 'verified').length), 'From changelog.yaml')));
  main.append(liveCharts());
  const plan = el('section', {}, heading('Plan status', gotoButton('plan', 'View plan'), 'Counts the statuses recorded in each planning document.', 'plan-status'), el('div', { class: 'stage-list' },
    Object.entries(stages).map(([stage, label]) => {
      const rows = planned(stage);
      const counts = new Map();
      rows.forEach(row => counts.set(row.status, (counts.get(row.status) || 0) + 1));
      return el('div', { class: 'stage-row' }, el('button', { type: 'button', onclick: () => navigate(stage === 'TST' ? 'verification' : 'plan', { stage }) }, label),
        el('span', { class: 'count' }, `${rows.length} items`), el('span', { class: 'stage-status' },
          [...counts].map(([status, count]) => `${count} ${statuses[status]?.toLowerCase() || status}`).join(' · ') || 'Source unavailable'));
    })));
  const working = tasks.filter(task => task.status === 'in_progress' || task.status === 'blocked' || task.blockers?.length);
  const current = el('section', {}, heading('Needs attention', gotoButton('work', 'All active work'), 'Tasks marked in progress or blocked, plus tasks with recorded blockers.', 'attention'), el('div', { class: 'panel compact-list' },
    working.length ? working.map(task => el('div', { class: 'compact-item' }, badge(task.status),
      el('h3', {}, el('button', { class: 'trace-link', type: 'button', onclick: () => navigate('work', { query: task.id }) }, friendly(task.id))),
      task.blockers?.length ? el('p', {}, task.blockers.join(' ')) : null)) : el('p', { class: 'empty' }, 'No tasks needing attention are recorded.')));
  const activity = el('section', {}, heading('Latest changes', gotoButton('records', 'Full history', { record: 'history' }), 'Entries with the newest recorded date in changelog.yaml.', 'latest-changes'));
  const entries = [...collection('entries')].map((row, index) => ({ row, index })).reverse();
  const newestDate = entries.reduce((latest, { row }) => String(row.date || '') > latest ? String(row.date) : latest, '');
  const newest = entries.filter(({ row }) => String(row.date) === newestDate);
  activity.append(el('div', { class: 'item-list' }, newest.map(({ row, index }) => genericRow(row, `change:${index}`, row.summary, 'changelog.yaml'))));
  main.append(el('div', { class: 'overview-grid' }, plan, current, activity));
}
function planView() {
  const rows = snapshot.items.filter(row => row.stage !== 'TST');
  main.append(toolbar([filter('Planning stage', 'stage', [['', 'All stages'], ...Object.entries(stages).filter(([key]) => key !== 'TST')])], rows));
  const filtered = rows.filter(row => (!state.stage || row.stage === state.stage) && statusMatches(row) && matches(row));
  main.append(el('p', { class: 'record-meta' }, `${filtered.length} of ${rows.length} items`));
  main.append(filtered.length ? el('div', { class: 'item-list' }, filtered.map(itemRow)) : noRows());
}
function workView() {
  const tasks = collection('active_tasks');
  main.append(toolbar([], tasks));
  const filtered = tasks.filter(row => statusMatches(row) && matches(row));
  main.append(filtered.length ? el('div', { class: 'item-list' }, filtered.map(task => record(task, `task:${task.id}`, friendly(task.id), task.id, () =>
    el('div', { class: 'record-body prose' }, el('p', {}, inline(task.outcome || 'No outcome recorded.')),
      box('Acceptance check', task.acceptance_check || 'Not recorded'), task.blockers?.length ? box('Blockers', task.blockers) : null,
      task.evidence?.length ? details('Work recorded so far', valueNode(task.evidence), `task-evidence:${task.id}`) : null,
      details('All task fields', valueNode(task), `task-fields:${task.id}`), sourceButton('memory.yaml'))))) : noRows('No active tasks match this view.'));
  const questions = collection('open_questions');
  main.append(heading('Open questions', null, 'Open questions from memory.yaml.', 'open-questions'));
  main.append(questions.length ? valueNode(questions) : el('p', { class: 'record-meta' }, sourceOK('memory.yaml') ? 'No open questions recorded.' : 'Task source unavailable.'));
}
function verificationView() {
  const tests = planned('TST');
  main.append(toolbar([], tests));
  const filtered = tests.filter(row => statusMatches(row) && matches(row));
  main.append(el('div', { class: 'item-list' }, filtered.length ? filtered.map(itemRow) : noRows()));
  main.append(heading('Schema and compiler failure log', null, 'Schema gaps and compiler faults recorded in the CAS failure log. An empty log is not a release sign-off.', 'failure-log'));
  const failures = collection('failures').filter(matches);
  main.append(failures.length ? el('div', { class: 'item-list' }, failures.map(row => genericRow(row, `failure:${row.id}`, row.what_failed || row.id, 'packages/cas/failures.yaml'))) :
    el('p', { class: 'record-meta' }, sourceOK('packages/cas/failures.yaml') ? 'No matching failures recorded.' : 'Failure log unavailable.'));
  main.append(sourceButton('packages/cas/failures.yaml'));
  main.append(heading('File traceability', null, 'Files mapped to planning items. This page does not revalidate their hashes or links.', 'file-traceability'));
  main.append(el('p', { class: 'record-meta' }, `${collection('files').length} file-map entries`), sourceButton('PRD/traceability.yaml', 'Read the complete file map'));
}
function docGroup(path) {
  if (path.startsWith('PRD/research/')) return 'Research & audits';
  if (path.startsWith('PRD/experiments/')) return 'Experiments';
  if (path.startsWith('PRD/tradesniper')) return 'Reference material';
  if (path.startsWith('PRD/')) return 'Planning';
  if (!path.includes('/')) return 'Project records';
  return 'Repository guides';
}
function documentsView() {
  const docs = snapshot.documents;
  const groups = [...new Set(docs.map(doc => docGroup(doc.path)))].sort();
  main.append(toolbar([filter('Collection', 'folder', [['', 'All collections'], ...groups.map(group => [group, group])])]));
  const filtered = docs.filter(doc => (!state.folder || docGroup(doc.path) === state.folder) && matches(doc));
  main.append(el('p', { class: 'record-meta' }, `${filtered.length} of ${docs.length} sources`));
  for (const group of groups) {
    const rows = filtered.filter(doc => docGroup(doc.path) === group);
    if (!rows.length) continue;
    main.append(heading(`${group} (${rows.length})`));
    main.append(el('div', { class: 'document-grid' }, rows.map(doc => el('article', { class: 'doc-card' },
      el('span', { class: 'file-type' }, doc.path.split('.').pop()),
      el('h3', {}, doc.readable ? sourceButton(doc.path, friendly(doc.title)) : friendly(doc.title)), el('p', {}, doc.path),
      el('p', {}, `${time(doc.modified, true)}${doc.readable ? '' : ' · Archive; view in the repository'}`)))));
  }
  if (!filtered.length) main.append(noRows());
}
function recordsView() {
  const kinds = { history: 'Completed work', decisions: 'Decisions', patterns: 'Lessons', context: 'Project context' };
  main.append(el('div', { class: 'chips', 'aria-label': 'Record collection' }, Object.entries(kinds).map(([key, label]) =>
    el('button', { class: 'chip', type: 'button', 'aria-pressed': String(state.record === key), onclick: () => { state.record = key; state.query = ''; state.status = ''; state.recordDate = ''; persist(); render(); } }, label))));
  const source = { history: 'changelog.yaml', decisions: 'decisions.yaml', patterns: 'patterns.yaml', context: 'memory.yaml' }[state.record];
  if (state.record === 'context') {
    main.append(toolbar());
    const values = Object.entries(snapshot.memory).filter(([key, value]) => matches({ [key]: value }));
    main.append(el('div', { class: 'item-list' }, values.map(([key, value]) => record({}, `context:${key}`, friendly(key), 'memory.yaml', () => el('div', { class: 'record-body prose' }, valueNode(value), sourceButton(source))))));
    return;
  }
  const rows = collection(state.record === 'history' ? 'entries' : state.record);
  main.append(toolbar([], rows));
  if (state.record === 'history' && state.recordDate) {
    main.append(el('p', { class: 'notice date-filter' }, `Recorded on ${time(state.recordDate)}. `,
      el('button', { type: 'button', class: 'text-button', onclick: () => { state.recordDate = ''; persist(); render(); } }, 'Clear date filter')));
  }
  const filtered = rows.map((row, index) => ({ row, index })).filter(({ row }) => matches(row) && statusMatches(row)
    && (state.record !== 'history' || !state.recordDate || row.date === state.recordDate));
  if (state.record === 'history') filtered.sort((a, b) => String(b.row.date).localeCompare(String(a.row.date)) || b.index - a.index);
  main.append(el('p', { class: 'record-meta' }, `${filtered.length} of ${rows.length} records`));
  main.append(filtered.length ? el('div', { class: 'item-list' }, filtered.map(({ row, index }) => genericRow(row,
    `${state.record}:${row.id || index}`, row.title || row.name || row.summary || row.id, source))) : noRows());
}
function render() {
  if (!snapshot) return;
  closeChartTip();
  const focus = document.activeElement;
  const focusId = focus?.id;
  let start = null, end = null;
  try { start = focus?.selectionStart; end = focus?.selectionEnd; } catch { /* Selects have no selection range. */ }
  const scroll = window.scrollY;
  main.replaceChildren(el('div', { class: 'page-heading' }, headingLabel('h1', titles[state.tab] === 'Overview' ? 'Project overview' : titles[state.tab], pageHelp[state.tab], `page-${state.tab}`)));
  if (changedNote) main.append(el('div', { class: 'update-note' }, changedNote));
  ({ overview, plan: planView, work: workView, verification: verificationView, documents: documentsView, records: recordsView })[state.tab]();
  $('#breadcrumb').textContent = `Project / ${titles[state.tab]}`;
  main.setAttribute('aria-labelledby', `tab-${state.tab}`);
  for (const tab of document.querySelectorAll('[data-tab]')) {
    const selected = tab.dataset.tab === state.tab;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
  }
  const restore = focusId && document.getElementById(focusId);
  if (restore) {
    restore.focus({ preventScroll: true });
    if (start !== null && typeof restore.setSelectionRange === 'function') restore.setSelectionRange(start, end);
  }
  window.scrollTo({ top: scroll, behavior: 'instant' });
  if (openHelp) showHelp(openHelp.key, openHelp.pinned);
}
function navigate(tab, fields = {}) {
  if (!titles[tab]) return;
  closeChartTip();
  closeHelp();
  Object.assign(state, { tab, query: '', status: '', stage: '', folder: '', recordDate: '' }, fields);
  persist();
  history.replaceState(null, '', `#${tab}`);
  render();
  window.scrollTo({ top: 0, behavior: 'instant' });
}
function openItem(id) {
  const item = itemIndex.get(id);
  if (!item) return;
  if ($('#reader').open) $('#reader').close();
  expanded.add(id);
  navigate(item.stage === 'TST' ? 'verification' : 'plan', { stage: item.stage === 'TST' ? '' : item.stage, query: id });
  const summary = main.querySelector(`details[data-expand="${id}"] > summary`);
  summary?.focus();
}
function markdown(text, source) {
  const container = el('div', { class: 'prose' });
  const lines = text.replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/);
  let index = 0;
  while (index < lines.length) {
    const line = lines[index++];
    if (!line.trim()) continue;
    if (/^```/.test(line)) {
      const code = [];
      while (index < lines.length && !/^```/.test(lines[index])) code.push(lines[index++]);
      index++;
      container.append(el('pre', {}, el('code', {}, code.join('\n'))));
    } else if (/^#{1,6} /.test(line)) {
      const level = Math.min(6, line.match(/^#+/)[0].length + 1);
      container.append(el(`h${level}`, {}, inline(line.replace(/^#+ /, ''), source)));
    } else if (line.includes('|') && index < lines.length && /^\s*\|?\s*:?-+/.test(lines[index])) {
      const cells = row => row.trim().replace(/^\||\|$/g, '').split('|').map(cell => cell.trim());
      const table = el('table', {}, el('thead', {}, el('tr', {}, cells(line).map(cell => el('th', { scope: 'col' }, inline(cell, source))))));
      index++;
      const body = el('tbody');
      while (index < lines.length && lines[index].includes('|') && lines[index].trim()) body.append(el('tr', {}, cells(lines[index++]).map(cell => el('td', {}, inline(cell, source)))));
      table.append(body); container.append(el('div', { class: 'table-scroll' }, table));
    } else if (/^\s*[-*] /.test(line)) {
      const list = el('ul');
      let value = line;
      do {
        const content = value.replace(/^\s*[-*] /, '');
        const check = /^\[([ xX])\] (.*)$/.exec(content);
        list.append(el('li', {}, check ? el('span', {}, check[1] === ' ' ? '☐ ' : '☑ ', inline(check[2], source)) : inline(content, source)));
        if (index >= lines.length || !/^\s*[-*] /.test(lines[index])) break;
        value = lines[index++];
      } while (true);
      container.append(list);
    } else {
      const paragraph = [line];
      while (index < lines.length && lines[index].trim() && !/^(#|```|\s*[-*] |\|)/.test(lines[index])) paragraph.push(lines[index++]);
      container.append(el('p', {}, inline(paragraph.join('\n'), source)));
    }
  }
  return container;
}
async function openDocument(path, quiet = false) {
  const dialog = $('#reader');
  const request = ++readerRequest;
  const scroll = dialog.scrollTop;
  if (!quiet) {
    closeChartTip();
    closeHelp();
    if (!dialog.open) readerOpener = document.activeElement;
    readerPath = path;
    $('#reader-title').textContent = friendly(path.split('/').pop().replace(/\.[^.]+$/, ''));
    $('#reader-path').textContent = path;
    $('#reader-content').replaceChildren(el('p', {}, 'Reading source…'));
    if (!dialog.open) dialog.showModal();
  }
  try {
    const response = await fetch(`/api/document?path=${encodeURIComponent(path)}`, { cache: 'no-store' });
    const doc = await response.json();
    if (!response.ok) throw new Error(doc.error || 'The document could not be read.');
    if (request !== readerRequest || !dialog.open) return;
    $('#reader-path').textContent = `${path} · File updated ${time(doc.modified, true)}`;
    const content = path.endsWith('.md') ? markdown(doc.text, path) : el('pre', { class: 'raw' }, doc.text);
    $('#reader-content').replaceChildren(content);
    if (path.endsWith('.md')) $('#reader-content').append(details('Original Markdown', el('pre', { class: 'raw' }, doc.text)));
    if (quiet) dialog.scrollTop = scroll;
  } catch (error) {
    if (request === readerRequest) $('#reader-content').replaceChildren(el('p', { class: 'notice' }, `Cannot read ${path}. ${error.message}`));
  }
}
async function refresh() {
  if (inFlight) return;
  inFlight = true;
  $('#refresh').disabled = true;
  try {
    const response = await fetch('/api/snapshot', { cache: 'no-store' });
    if (!response.ok) throw new Error('The source server did not return a snapshot.');
    const incoming = await response.json();
    const changed = !snapshot || incoming.fingerprint !== snapshot.fingerprint;
    if (snapshot && changed) {
      const updates = incoming.items.filter(item => itemIndex.has(item.id) && itemIndex.get(item.id).status !== item.status);
      changedNote = updates.length ? updates.map(item => `${item.id}: ${statuses[item.status] || item.status}`).join('; ') : 'Loaded updated files.';
    }
    snapshot = incoming;
    itemIndex = new Map(snapshot.items.map(item => [item.id, item]));
    documentPaths = new Set(snapshot.documents.filter(doc => doc.readable).map(doc => doc.path));
    const errors = $('#errors');
    errors.hidden = !snapshot.errors.length;
    errors.replaceChildren(el('strong', {}, 'Some sources could not be read. Counts are incomplete.'), el('ul', {}, snapshot.errors.map(error => el('li', {}, `${error.path}: ${error.message}`))));
    $('#sync').textContent = `${snapshot.errors.length ? 'Source errors' : 'Up to date'} · ${new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Europe/London', timeZoneName: 'short', hour12: false }).format(new Date())}`;
    if (changed) {
      render();
      if ($('#reader').open && readerPath) await openDocument(readerPath, true);
    }
  } catch {
    $('#sync').textContent = 'Disconnected · showing the last loaded records';
    $('#errors').hidden = false;
    $('#errors').replaceChildren(el('strong', {}, 'Source refresh failed. The displayed records may be out of date.'), el('p', {}, 'Check that scripts/docs_dashboard.py is running, then use Refresh.'));
    if (!snapshot) main.replaceChildren(noRows('No source data loaded. Start the local dashboard server to read the repository.'));
  } finally {
    inFlight = false;
    $('#refresh').disabled = false;
    positionTooltips();
  }
}

document.addEventListener('pointerdown', event => {
  const { button, popup } = helpElements();
  if (openHelp && !button?.contains(event.target) && !popup?.contains(event.target)) closeHelp();
}, true);
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && openHelp) { event.preventDefault(); event.stopPropagation(); closeHelp(); }
}, true);
window.addEventListener('resize', positionTooltips);
document.addEventListener('scroll', positionTooltips, true);
window.visualViewport?.addEventListener('resize', positionTooltips);
window.visualViewport?.addEventListener('scroll', positionTooltips);
const tooltipResize = new ResizeObserver(positionTooltips);
tooltipResize.observe(document.documentElement);
tooltipResize.observe(document.body);

document.addEventListener('click', event => {
  const tab = event.target.closest('[data-tab]');
  if (tab) navigate(tab.dataset.tab);
  const source = event.target.closest('[data-document]');
  if (source) openDocument(source.dataset.document);
  const item = event.target.closest('[data-item]');
  if (item) openItem(item.dataset.item);
});
main.addEventListener('toggle', event => {
  const key = event.target.dataset.expand;
  if (!key || !event.target.isConnected) return;
  if (event.target.open) expanded.add(key); else expanded.delete(key);
}, true);
$('#tabs').addEventListener('keydown', event => {
  if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const tabs = [...document.querySelectorAll('[data-tab]')];
  const current = tabs.indexOf(document.activeElement);
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (current + (['ArrowDown', 'ArrowRight'].includes(event.key) ? 1 : -1) + tabs.length) % tabs.length;
  tabs[next].focus(); navigate(tabs[next].dataset.tab);
});
$('#refresh').addEventListener('click', refresh);
$('#close-reader').addEventListener('click', () => $('#reader').close());
$('#reader').addEventListener('close', () => {
  closeHelp();
  readerPath = '';
  readerRequest++;
  const replacement = readerOpener?.dataset.document && main.querySelector(`[data-document="${CSS.escape(readerOpener.dataset.document)}"]`);
  const target = readerOpener?.isConnected ? readerOpener : replacement;
  if (target) target.focus({ preventScroll: true });
});
window.addEventListener('hashchange', () => { const tab = location.hash.slice(1); if (titles[tab]) navigate(tab); });
const initialTab = location.hash.slice(1);
if (titles[initialTab]) state.tab = initialTab;
refresh();
setInterval(() => { if (!document.hidden) refresh(); }, 3000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
});
