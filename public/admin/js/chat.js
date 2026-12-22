import { renderMarkdown } from '/widget/markdown.js';
import { streamChat } from '/widget/stream.js';
import { markAsked } from './knowledge.js';
import { $, autosize, escapeHtml, icon, toast } from './ui.js';

let history = [];
let mode = 'knowledge';
let controller = null;

function add(role, html) {
  $('#chat-empty').hidden = true;
  const el = document.createElement('div');
  el.className = `message ${role}`;
  el.innerHTML = html;
  $('#chat-log').append(el);
  el.scrollIntoView({ block: 'end' });
  return el;
}

function sourcesBlock(sources) {
  if (!sources.length) return '<div class="sources">No matching passages were found.</div>';
  const items = sources
    .map((s) => `<div class="source"><b>${escapeHtml(s.section)} · ${escapeHtml(s.document)} · ${s.score.toFixed(2)}</b>${escapeHtml(s.text)}</div>`)
    .join('');
  return `<details class="sources"><summary>${sources.length} ${sources.length === 1 ? 'passage' : 'passages'} used</summary>${items}</details>`;
}

function busy(on) {
  $('#chat-send').hidden = on;
  $('#chat-stop').hidden = !on;
  $('#chat-input').disabled = on;
}

function copyButton(text) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'icon-btn copy';
  button.title = 'Copy the answer';
  button.setAttribute('aria-label', 'Copy the answer');
  button.innerHTML = icon('copy');
  button.addEventListener('click', async () => {
    await navigator.clipboard.writeText(text);
    toast('Answer copied');
  });
  return button;
}

async function send(message) {
  add('user', escapeHtml(message));
  const reply = add('bot', '<span class="note">Thinking…</span>');
  let text = '';
  let note = 'Thinking';
  let sources = null;
  controller = new AbortController();
  busy(true);
  const paint = () => {
    reply.innerHTML = (text ? renderMarkdown(text) : `<span class="note">${escapeHtml(note)}…</span>`) + (sources ? sourcesBlock(sources) : '');
    reply.scrollIntoView({ block: 'end' });
  };
  try {
    await streamChat('/api/chat', { message, history, mode }, {
      signal: controller.signal,
      onEvent(event) {
        if (event.type === 'token') text += event.text;
        else if (event.type === 'status') note = event.text;
        else if (event.type === 'sources') {
          sources = event.sources;
          note = 'Writing the answer';
        }
        else if (event.type === 'error') throw new Error(event.message);
        paint();
      },
    });
    history.push({ role: 'user', content: message }, { role: 'assistant', content: text });
    reply.append(copyButton(text));
    markAsked();
  } catch (err) {
    if (err.name === 'AbortError') {
      text += text ? '\n\n*Stopped.*' : '*Stopped.*';
      paint();
    } else {
      reply.remove();
      const link = /Settings/.test(err.message) ? ' <a href="#settings">Open Settings</a>' : '';
      add('error', escapeHtml(err.message) + link);
    }
  } finally {
    controller = null;
    busy(false);
    $('#chat-input').focus();
  }
}

export function init() {
  const input = $('#chat-input');
  const fit = autosize(input);

  $('#chat-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const message = input.value.trim();
    if (!message || controller) return;
    input.value = '';
    fit();
    send(message);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      $('#chat-form').requestSubmit();
    }
  });
  $('#chat-stop').addEventListener('click', () => controller?.abort());
  $('#chat-clear').addEventListener('click', () => {
    controller?.abort();
    history = [];
    $('#chat-log').replaceChildren($('#chat-empty'));
    $('#chat-empty').hidden = false;
  });
  for (const button of document.querySelectorAll('[data-mode]')) {
    button.addEventListener('click', () => {
      mode = button.dataset.mode;
      for (const b of document.querySelectorAll('[data-mode]')) b.classList.toggle('active', b === button);
    });
  }
}
