import { api } from './api.js';
import { $, dialog, escapeHtml, formatBytes, icon, toast } from './ui.js';

const FIELDS = ['gemini_chat_model', 'gemini_embed_model', 'ollama_chat_model', 'ollama_embed_model', 'gemini_key', 'ollama_url', 'search_passages', 'system_prompt'];

const form = () => $('#settings-form');
const providers = { chat_provider: 'gemini', embed_provider: 'gemini' };
let defaults = {};
let saved = {};
let ollamaTimer = null;
let onChange = () => {};
let unsaved = false;

export function isDirty() {
  return unsaved;
}

function dirty(on) {
  unsaved = on;
  $('#save-state').textContent = on ? 'Unsaved changes' : '';
}

function applyVisibility() {
  for (const group of document.querySelectorAll('#settings-form .segmented[data-field]')) {
    for (const b of group.querySelectorAll('button')) b.classList.toggle('active', b.dataset.value === providers[group.dataset.field]);
  }
  for (const el of document.querySelectorAll('#settings-form [data-show]')) {
    const [field, value] = el.dataset.show.split('=');
    el.hidden = providers[field] !== value;
  }
  for (const el of document.querySelectorAll('#settings-form [data-show-any]')) {
    el.hidden = !Object.values(providers).includes(el.dataset.showAny);
  }
}

function fillSelect(select, models, current) {
  const names = models.map((m) => m.name);
  const options = names.map((n) => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`);
  if (current && !names.includes(current)) options.unshift(`<option value="${escapeHtml(current)}">${escapeHtml(current)} (not installed)</option>`);
  if (!current) options.unshift('<option value="">Choose a model</option>');
  select.innerHTML = options.join('');
  select.value = current;
}

async function loadGeminiModels() {
  try {
    const { chat, embed } = await api.get('/api/gemini/models');
    const fill = (id, list) => {
      $(id).innerHTML = list.map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.name)}</option>`).join('');
    };
    fill('#gemini-chat-models', [{ id: 'gemini-flash-latest', name: 'Newest Flash' }, ...chat]);
    fill('#gemini-embed-models', embed);
  } catch {
    $('#gemini-chat-models').innerHTML = '<option value="gemini-flash-latest"></option>';
  }
}

function pullRow(name, pull) {
  if (pull?.state === 'running') {
    const pct = pull.total ? Math.round((pull.completed / pull.total) * 100) : 0;
    return `<div class="progress" title="${escapeHtml(pull.status)}"><span style="width:${pct}%"></span></div><small>${pct}%</small>`;
  }
  if (pull?.state === 'failed') return `<span class="pill bad" title="${escapeHtml(pull.error)}">Failed</span><button class="btn small" type="button" data-pull="${escapeHtml(name)}">Retry</button>`;
  return `<button class="btn small" type="button" data-pull="${escapeHtml(name)}">${icon('download')}Download</button>`;
}

function renderOllama(data) {
  const state = $('#ollama-state');
  if (data.reachable) {
    state.className = 'pill ok';
    state.textContent = `Running · ${data.version}`;
  } else if (!data.local) {
    state.className = 'pill bad';
    state.textContent = 'Not reachable';
  } else if (data.binary) {
    state.className = 'pill warn';
    state.textContent = 'Not running';
  } else {
    state.className = 'pill bad';
    state.textContent = 'Not installed';
  }

  const actions = $('#ollama-actions');
  actions.innerHTML = '';
  if (!data.reachable && data.local && data.binary) {
    actions.innerHTML = `<button class="btn small" type="button" id="ollama-start">${icon('play')}Start Ollama</button>`;
  } else if (!data.reachable && data.local) {
    actions.innerHTML = '<small>Install Ollama from <a href="https://ollama.com/download" target="_blank" rel="noopener noreferrer">ollama.com/download</a>, then reload this page.</small>';
  }

  const used = { [saved.ollama_chat_model]: 'answers', [saved.ollama_embed_model]: 'search' };
  $('#ollama-installed').innerHTML = data.models.length
    ? data.models
        .map((m) => `
          <div class="model">
            <div class="grow"><strong>${escapeHtml(m.name)}</strong><small>${formatBytes(m.size)}${used[m.name] ? ` · used for ${used[m.name]}` : ''}</small></div>
            <button class="icon-btn danger" type="button" data-remove="${escapeHtml(m.name)}" title="Delete">${icon('trash')}</button>
          </div>`)
        .join('')
    : `<small>${data.reachable ? 'No models yet. Download one below.' : 'Start Ollama to see its models.'}</small>`;

  $('#ollama-suggested').innerHTML = data.suggested
    .filter((m) => !m.installed || data.pulls[m.name]?.state === 'running')
    .map((m) => `
      <div class="model">
        <div class="grow"><strong>${escapeHtml(m.name)}</strong><small>${m.kind === 'chat' ? 'Answers' : 'Search'} · ${m.size} · ${escapeHtml(m.note)}</small></div>
        ${pullRow(m.name, data.pulls[m.name])}
      </div>`)
    .join('');

  const custom = Object.entries(data.pulls).filter(([name, p]) => p.state !== 'done' && !data.suggested.some((m) => m.name === name));
  for (const [name, pull] of custom) {
    $('#ollama-suggested').insertAdjacentHTML('beforeend', `<div class="model"><div class="grow"><strong>${escapeHtml(name)}</strong></div>${pullRow(name, pull)}</div>`);
  }

  fillSelect(form().elements.ollama_chat_model, data.models, form().elements.ollama_chat_model.value || saved.ollama_chat_model);
  fillSelect(form().elements.ollama_embed_model, data.models, form().elements.ollama_embed_model.value || saved.ollama_embed_model);
}

async function loadOllama() {
  clearTimeout(ollamaTimer);
  if (!Object.values(providers).includes('ollama') || !$('#tab-settings').classList.contains('active')) return;
  try {
    const data = await api.get('/api/ollama');
    renderOllama(data);
    const pulling = Object.values(data.pulls).some((p) => p.state === 'running');
    if (pulling || !data.reachable) ollamaTimer = setTimeout(loadOllama, pulling ? 1500 : 4000);
  } catch (err) {
    toast(err.message, 'bad');
  }
}

async function pull(model) {
  try {
    await api.post('/api/ollama/pull', { model });
    loadOllama();
  } catch (err) {
    toast(err.message, 'bad');
  }
}

export async function load() {
  if (unsaved) {
    loadOllama();
    return;
  }
  const data = await api.get('/api/settings');
  saved = data.settings;
  defaults = data.defaults;
  providers.chat_provider = saved.chat_provider;
  providers.embed_provider = saved.embed_provider;
  const f = form();
  for (const name of FIELDS) {
    if (name.startsWith('ollama_') && name.endsWith('_model')) fillSelect(f.elements[name], [], saved[name]);
    else f.elements[name].value = saved[name];
  }
  f.elements.chunking.value = saved.chunking;
  dirty(false);
  $('#key-note').hidden = false;
  if (saved.gemini_key_from_env) f.elements.gemini_key.placeholder = 'Using GEMINI_API_KEY from the environment';
  applyVisibility();
  if (saved.gemini_key || saved.gemini_key_from_env) loadGeminiModels();
  loadOllama();
}

export function init({ changed }) {
  onChange = changed;
  const f = form();

  for (const group of document.querySelectorAll('#settings-form .segmented[data-field]')) {
    group.addEventListener('click', (e) => {
      const value = e.target.closest('button')?.dataset.value;
      if (!value) return;
      providers[group.dataset.field] = value;
      dirty(true);
      applyVisibility();
      loadOllama();
    });
  }

  f.addEventListener('input', (e) => {
    if (e.target.id === 'pull-name') return;
    if (e.target.name === 'gemini_key') $('#key-result').hidden = true;
    dirty(true);
  });

  $('#toggle-key').addEventListener('click', () => {
    const input = f.elements.gemini_key;
    input.type = input.type === 'password' ? 'text' : 'password';
  });

  $('#check-key').addEventListener('click', async () => {
    const result = $('#key-result');
    const button = $('#check-key');
    if (!f.elements.gemini_key.value.trim() && !saved.gemini_key_from_env) {
      result.hidden = false;
      result.className = 'bad-text';
      result.textContent = 'Paste a key first.';
      return;
    }
    button.disabled = true;
    result.hidden = false;
    result.className = '';
    result.textContent = 'Checking…';
    try {
      const { chat, embed } = await api.post('/api/gemini/check', { key: f.elements.gemini_key.value });
      result.className = 'ok-text';
      result.textContent = `The key works: ${chat} answer models and ${embed} search models available.`;
    } catch (err) {
      result.className = 'bad-text';
      result.textContent = err.message;
    } finally {
      button.disabled = false;
    }
  });

  $('#reset-prompt').addEventListener('click', () => {
    f.elements.system_prompt.value = defaults.system_prompt;
    dirty(true);
    toast('Default instructions restored. Save to apply.');
  });

  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const patch = { ...providers, chunking: f.elements.chunking.value };
    for (const name of FIELDS) patch[name] = f.elements[name].value;
    try {
      const data = await api.put('/api/settings', patch);
      saved = data.settings;
      f.elements.gemini_key.value = saved.gemini_key;
      dirty(false);
      toast(data.outdated ? `Saved. ${data.outdated} documents need re-indexing for the new search model.` : 'Settings saved');
      if (saved.gemini_key) loadGeminiModels();
      loadOllama();
      onChange();
    } catch (err) {
      toast(err.message, 'bad');
    }
  });

  $('#settings-form').addEventListener('click', async (e) => {
    const button = e.target.closest('button');
    if (!button) return;
    if (button.id === 'ollama-start') {
      try {
        await api.post('/api/ollama/start');
        toast('Starting Ollama…');
        setTimeout(loadOllama, 2000);
      } catch (err) {
        toast(err.message, 'bad');
      }
    } else if (button.dataset.pull) {
      pull(button.dataset.pull);
    } else if (button.dataset.remove) {
      const model = button.dataset.remove;
      if (!(await dialog({ title: 'Delete model?', body: `${model} will be removed from Ollama.`, ok: 'Delete', danger: true }))) return;
      try {
        await api.del('/api/ollama/models', { model });
        toast('Model deleted');
        loadOllama();
      } catch (err) {
        toast(err.message, 'bad');
      }
    }
  });

  $('#pull-custom').addEventListener('click', () => {
    const name = $('#pull-name').value.trim();
    if (!name) return;
    $('#pull-name').value = '';
    pull(name);
  });
}
