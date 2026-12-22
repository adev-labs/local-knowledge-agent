import { api } from './api.js';
import { $, dialog, escapeHtml, formatBytes, formatDate, icon, toast } from './ui.js';

const STATUS = {
  queued: ['Waiting', 'busy'],
  processing: ['Indexing', 'busy'],
  ready: ['Ready', 'ok'],
  failed: ['Failed', 'bad'],
};

const ASKED = 'lka-asked';
const SETUP_HIDDEN = 'lka-setup-hidden';

let timer = null;
let onChange = () => {};
let documents = [];

function statusCell(doc) {
  if (doc.status === 'ready' && doc.outdated) return '<span class="pill warn">Needs re-index</span>';
  const [label, kind] = STATUS[doc.status] ?? [doc.status, ''];
  const detail = doc.progress && doc.status !== 'ready' ? ` · ${escapeHtml(doc.progress)}` : '';
  const error = doc.error ? `<span class="error">${escapeHtml(doc.error)}</span>` : '';
  return `<span class="pill ${kind}">${label}${detail}</span>${error}`;
}

function row(doc) {
  const tr = document.createElement('tr');
  tr.innerHTML = `
    <td class="name" title="${escapeHtml(doc.name)}">${escapeHtml(doc.name)}</td>
    <td>${statusCell(doc)}</td>
    <td class="num">${doc.chunks || '—'}</td>
    <td class="num">${formatBytes(doc.size)}</td>
    <td class="num">${formatDate(doc.created_at)}</td>
    <td class="actions">
      ${doc.chunks ? `<button class="icon-btn" data-action="view" title="Show chunks">${icon('eye')}</button>` : ''}
      ${doc.status === 'failed' ? `<button class="icon-btn" data-action="retry" title="Try again">${icon('retry')}</button>` : ''}
      <button class="icon-btn danger" data-action="delete" title="Delete">${icon('trash')}</button>
    </td>`;
  tr.addEventListener('click', (e) => {
    const action = e.target.closest('button')?.dataset.action;
    if (action) actions[action](doc).catch((err) => toast(err.message, 'bad'));
  });
  return tr;
}

const actions = {
  async view(doc) {
    const { chunks } = await api.get(`/api/documents/${doc.id}/chunks`);
    const list = document.createElement('div');
    list.className = 'chunks';
    for (const c of chunks) {
      const item = document.createElement('div');
      item.className = 'chunk';
      item.innerHTML = `<b>${c.position + 1}. ${escapeHtml(c.section)}</b>${escapeHtml(c.text)}`;
      list.append(item);
    }
    await dialog({ title: `${doc.name}: ${chunks.length} chunks`, body: list, cancel: null, ok: 'Close' });
  },
  async retry(doc) {
    await api.post(`/api/documents/${doc.id}/retry`);
    load();
  },
  async delete(doc) {
    const confirmed = await dialog({ title: 'Delete document?', body: `"${doc.name}" and its chunks will be removed.`, ok: 'Delete', danger: true });
    if (!confirmed) return;
    await api.del(`/api/documents/${doc.id}`);
    toast('Document deleted');
    load();
  },
};

function renderList() {
  const filter = $('#docs-filter').value.trim().toLowerCase();
  const shown = filter ? documents.filter((d) => d.name.toLowerCase().includes(filter)) : documents;
  $('#docs').replaceChildren(...shown.map(row));
  $('#docs-empty').hidden = documents.length > 0;
  $('#docs-table').hidden = documents.length === 0;
  $('#docs-filter').hidden = documents.length < 6;
  const chunks = documents.reduce((sum, d) => sum + d.chunks, 0);
  $('#docs-count').textContent = documents.length
    ? `${documents.length} ${documents.length === 1 ? 'document' : 'documents'} · ${chunks} chunks`
    : '';
}

export async function load() {
  clearTimeout(timer);
  let data;
  try {
    data = await api.get('/api/documents');
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }
  documents = data.documents;
  renderList();
  $('#outdated').hidden = !data.outdated;
  $('#outdated-text').textContent = `${data.outdated} ${data.outdated === 1 ? 'document was' : 'documents were'} indexed with another search model and will not be found until re-indexed.`;
  if (documents.some((d) => d.status === 'queued' || d.status === 'processing')) {
    timer = setTimeout(load, 1500);
  }
  onChange();
}

export function markAsked() {
  localStorage.setItem(ASKED, '1');
}

export function renderSetup(status) {
  const models = status.chat.ok && status.embed.ok;
  const docs = (status.documents.ready ?? 0) > 0;
  const asked = localStorage.getItem(ASKED) === '1';
  $('#step-models').classList.toggle('done', models);
  $('#step-docs').classList.toggle('done', docs);
  $('#step-chat').classList.toggle('done', asked);
  $('#step-models-text').textContent = models
    ? 'Answers and search are ready.'
    : [status.chat.problem, status.embed.problem].filter((p, i, all) => p && all.indexOf(p) === i).join(' ');
  $('#setup').hidden = (models && docs && asked) || localStorage.getItem(SETUP_HIDDEN) === '1';
  $('#docs-empty .add-example').hidden = !$('#setup').hidden;
}

async function addExample(button) {
  button.disabled = true;
  try {
    await api.post('/api/documents/example');
    toast('Example handbook added; indexing in the background');
    load();
  } catch (err) {
    toast(err.message, 'bad');
  } finally {
    button.disabled = false;
  }
}

async function upload(files) {
  if (!files.length) return;
  const form = new FormData();
  for (const file of files) form.append('files', file);
  const zone = $('#dropzone');
  const hint = $('#dropzone-hint');
  const before = hint.textContent;
  zone.classList.add('busy');
  hint.textContent = `Reading ${files.length} ${files.length === 1 ? 'file' : 'files'}…`;
  try {
    const { added, failed } = await api.post('/api/documents', form);
    if (added.length) toast(`Added ${added.length} ${added.length === 1 ? 'file' : 'files'}; indexing in the background`);
    for (const f of failed) toast(`${f.name}: ${f.error}`, 'bad');
  } catch (err) {
    toast(err.message, 'bad');
  } finally {
    zone.classList.remove('busy');
    hint.textContent = before;
  }
  load();
}

export function init({ changed }) {
  onChange = changed;
  const zone = $('#dropzone');
  const input = $('#files');
  input.addEventListener('change', () => {
    upload([...input.files]);
    input.value = '';
  });
  zone.addEventListener('dragover', (e) => {
    e.preventDefault();
    zone.classList.add('over');
  });
  zone.addEventListener('dragleave', () => zone.classList.remove('over'));
  zone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      input.click();
    }
  });
  zone.addEventListener('drop', (e) => {
    e.preventDefault();
    zone.classList.remove('over');
    upload([...e.dataTransfer.files]);
  });

  $('#note-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const content = $('#note-content').value.trim();
    if (!content) return toast('The note is empty', 'bad');
    try {
      await api.post('/api/documents/text', { title: $('#note-title').value, content });
      $('#note-form').reset();
      toast('Text added; indexing in the background');
      load();
    } catch (err) {
      toast(err.message, 'bad');
    }
  });

  $('#refresh-docs').addEventListener('click', load);
  $('#docs-filter').addEventListener('input', renderList);
  for (const button of document.querySelectorAll('.add-example')) button.addEventListener('click', () => addExample(button));
  $('#setup-hide').addEventListener('click', () => {
    localStorage.setItem(SETUP_HIDDEN, '1');
    $('#setup').hidden = true;
    $('#docs-empty .add-example').hidden = false;
  });
  $('#reindex').addEventListener('click', async () => {
    try {
      const { queued } = await api.post('/api/documents/reindex');
      toast(`Re-indexing ${queued} ${queued === 1 ? 'document' : 'documents'}`);
    } catch (err) {
      toast(err.message, 'bad');
    }
    load();
  });
}
