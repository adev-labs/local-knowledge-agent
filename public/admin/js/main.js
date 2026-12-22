import { api } from './api.js';
import * as chat from './chat.js';
import * as knowledge from './knowledge.js';
import * as logs from './logs.js';
import { enhanceSelect } from './select.js';
import * as settings from './settings.js';
import { $, renderIcons, toast } from './ui.js';
import * as widget from './widget.js';

const TABS = { knowledge, chat, widget, settings, logs };
let timer = null;

function paint(name, state) {
  const label = state ? (state.model ? `${state.model} · ${state.provider === 'gemini' ? 'Gemini' : 'Ollama'}` : 'not set') : 'offline';
  $(`#status-${name}`).textContent = label;
  $(`#dot-${name}`).className = `dot ${state?.ok ? 'ok' : 'bad'}`;
  $(`#status-${name}`).parentElement.title = state?.problem ?? label;
}

async function refreshStatus() {
  clearTimeout(timer);
  let status = null;
  try {
    status = await api.get('/api/status');
  } catch {
    status = null;
  }
  paint('chat', status?.chat);
  paint('embed', status?.embed);
  if (status) knowledge.renderSetup(status);
  timer = setTimeout(refreshStatus, 15000);
}

function show() {
  const name = location.hash.slice(1) in TABS ? location.hash.slice(1) : 'knowledge';
  for (const link of document.querySelectorAll('[data-tab]')) link.classList.toggle('active', link.dataset.tab === name);
  for (const tab of document.querySelectorAll('.tab')) tab.classList.toggle('active', tab.id === `tab-${name}`);
  document.querySelector('main').scrollTop = 0;
  TABS[name].load?.()?.catch((err) => toast(err.message, 'bad'));
}

renderIcons();
for (const select of document.querySelectorAll('select')) enhanceSelect(select);
for (const module of Object.values(TABS)) module.init({ changed: refreshStatus });
window.addEventListener('hashchange', show);
window.addEventListener('beforeunload', (e) => {
  if (settings.isDirty() || widget.isDirty()) e.preventDefault();
});
show();
refreshStatus();
