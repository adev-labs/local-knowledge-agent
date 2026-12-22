import { renderMarkdown } from './markdown.js';
import { streamChat } from './stream.js';

const params = new URLSearchParams(location.search);
const embedded = params.has('embedded');
const STORE = 'lka-widget';

const messagesEl = document.getElementById('messages');
const form = document.getElementById('form');
const input = document.getElementById('input');
const send = document.getElementById('send');

let state = { session: null, history: [] };
let config = { title: 'Assistant', greeting: '', suggestions: [], color: '#6366f1', textColor: '#ffffff' };
let busy = false;

try {
  state = { ...state, ...JSON.parse(sessionStorage.getItem(STORE) ?? '{}') };
} catch {
  sessionStorage.removeItem(STORE);
}

function save() {
  sessionStorage.setItem(STORE, JSON.stringify(state));
}

function bubble(role, content) {
  const el = document.createElement('div');
  el.className = `msg ${role}`;
  if (role === 'bot') el.innerHTML = renderMarkdown(content);
  else el.textContent = content;
  messagesEl.append(el);
  messagesEl.scrollTop = messagesEl.scrollHeight;
  return el;
}

function suggestions() {
  const box = document.createElement('div');
  box.className = 'suggestions';
  for (const text of config.suggestions) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    button.addEventListener('click', () => !busy && ask(text));
    box.append(button);
  }
  messagesEl.append(box);
}

function render() {
  messagesEl.replaceChildren();
  if (config.greeting) bubble('bot', config.greeting);
  for (const m of state.history) bubble(m.role === 'user' ? 'user' : 'bot', m.content);
  if (!state.history.length && config.suggestions?.length) suggestions();
}

function applyConfig(next) {
  config = { ...config, ...next };
  document.title = config.title;
  document.getElementById('title').textContent = config.title;
  document.documentElement.style.setProperty('--accent', config.color);
  document.documentElement.style.setProperty('--accent-text', config.textColor);
}

function resize() {
  input.style.height = 'auto';
  input.style.height = `${Math.min(input.scrollHeight, 120)}px`;
}

async function ask(message) {
  busy = true;
  send.disabled = true;
  messagesEl.querySelector('.suggestions')?.remove();
  bubble('user', message);
  const reply = bubble('bot', '');
  reply.innerHTML = '<span class="typing"><span></span><span></span><span></span></span>';
  let text = '';
  try {
    await streamChat('/api/widget/chat', { message, history: state.history, session: state.session }, {
      onEvent(event) {
        if (event.type === 'token') {
          text += event.text;
          reply.innerHTML = renderMarkdown(text);
          messagesEl.scrollTop = messagesEl.scrollHeight;
        } else if (event.type === 'session') {
          state.session = event.session;
        } else if (event.type === 'error') {
          throw new Error(event.message);
        }
      },
    });
    state.history.push({ role: 'user', content: message }, { role: 'assistant', content: text });
    state.history = state.history.slice(-12);
    save();
  } catch (err) {
    reply.remove();
    bubble('error', err.message || 'Something went wrong. Please try again.');
  } finally {
    busy = false;
    send.disabled = false;
    input.focus();
  }
}

form.addEventListener('submit', (e) => {
  e.preventDefault();
  const message = input.value.trim();
  if (!message || busy) return;
  input.value = '';
  resize();
  ask(message);
});

input.addEventListener('input', resize);
input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    form.requestSubmit();
  }
});

document.getElementById('reset').addEventListener('click', () => {
  state = { session: null, history: [] };
  save();
  render();
});

if (embedded) {
  const close = document.getElementById('close');
  close.hidden = false;
  close.addEventListener('click', () => parent.postMessage({ type: 'lka:close' }, '*'));
}

window.addEventListener('message', (event) => {
  if (event.origin !== location.origin || event.source !== parent || event.data?.type !== 'lka:preview') return;
  applyConfig(event.data.config);
  if (!busy) render();
});

fetch('/api/widget/config')
  .then((r) => r.json())
  .then(applyConfig)
  .catch(() => {})
  .finally(render);
