import { renderMarkdown } from '/widget/markdown.js';
import { api } from './api.js';
import { $, dialog, escapeHtml, formatDate, toast } from './ui.js';

let logs = [];

function threads(list) {
  const bySession = new Map();
  for (const log of list) {
    if (!bySession.has(log.session_id)) bySession.set(log.session_id, []);
    bySession.get(log.session_id).push(log);
  }
  return [...bySession.values()].map((items) => items.sort((a, b) => a.id - b.id));
}

function best(log) {
  return log.sources.reduce((max, s) => Math.max(max, s.score), 0);
}

function exchange(log) {
  const sources = log.sources.map((s) => `${s.section} (${s.document})`).join(', ');
  const match = log.sources.length
    ? `<span class="pill" title="Similarity of the closest passage">best match ${best(log).toFixed(2)}</span>`
    : '<span class="pill warn">No match in documents</span>';
  return `
    <div class="exchange">
      <div class="q">${escapeHtml(log.message)} ${match}</div>
      <div class="a">${renderMarkdown(log.response)}</div>
      ${sources ? `<div class="sources">Based on: ${escapeHtml(sources)}</div>` : ''}
    </div>`;
}

function card(items, { thread = true } = {}) {
  const el = document.createElement('article');
  el.className = 'card log';
  const first = items[0];
  const last = items.at(-1);
  const count = thread ? `<span>${items.length} ${items.length === 1 ? 'question' : 'questions'}</span>` : '';
  el.innerHTML = `
    <header><span>${formatDate(last.created_at)}</span><span>Visitor ${escapeHtml(first.session_id.slice(0, 8))}</span>${count}</header>
    ${items.map(exchange).join('')}`;
  return el;
}

function render() {
  const query = $('#logs-search').value.trim().toLowerCase();
  const weakest = $('#logs-order').value === 'weakest';
  const shown = logs.filter((l) => !query || `${l.message}\n${l.response}`.toLowerCase().includes(query));
  const cards = weakest
    ? [...shown].sort((a, b) => best(a) - best(b)).map((l) => card([l], { thread: false }))
    : threads(shown).map((items) => card(items));
  $('#logs').replaceChildren(...cards);
  $('#logs-empty').hidden = logs.length > 0;
  const visitors = new Set(logs.map((l) => l.session_id)).size;
  $('#logs-count').textContent = logs.length
    ? `${logs.length} ${logs.length === 1 ? 'question' : 'questions'} from ${visitors} ${visitors === 1 ? 'visitor' : 'visitors'}${shown.length !== logs.length ? ` · ${shown.length} shown` : ''}`
    : '';
}

function csvCell(value) {
  const text = String(value ?? '');
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function exportCsv() {
  if (!logs.length) return toast('There is nothing to export yet', 'bad');
  const rows = [['time', 'visitor', 'question', 'answer', 'best match', 'sources']];
  for (const l of [...logs].sort((a, b) => a.id - b.id)) {
    rows.push([l.created_at, l.session_id, l.message, l.response, best(l).toFixed(3), l.sources.map((s) => `${s.section} (${s.document})`).join('; ')]);
  }
  const blob = new Blob([`\uFEFF${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}`], { type: 'text/csv' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `conversations-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  URL.revokeObjectURL(link.href);
}

export async function load() {
  try {
    ({ logs } = await api.get('/api/logs'));
    render();
  } catch (err) {
    toast(err.message, 'bad');
  }
}

export function init() {
  $('#logs-refresh').addEventListener('click', load);
  $('#logs-export').addEventListener('click', exportCsv);
  $('#logs-search').addEventListener('input', render);
  $('#logs-order').addEventListener('change', render);
  $('#logs-clear').addEventListener('click', async () => {
    const confirmed = await dialog({ title: 'Delete all conversations?', body: 'This cannot be undone.', ok: 'Delete', danger: true });
    if (!confirmed) return;
    await api.del('/api/logs');
    toast('Conversations deleted');
    load();
  });
}
