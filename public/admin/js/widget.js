import { api } from './api.js';
import { $, toast } from './ui.js';

const FIELDS = ['widget_title', 'widget_greeting', 'widget_suggestions', 'widget_color', 'widget_text_color', 'widget_position', 'widget_public_url', 'widget_allowed_origins'];

let dirty = false;

export function isDirty() {
  return dirty;
}

function setDirty(on) {
  dirty = on;
  $('#widget-state').textContent = on ? 'Unsaved changes' : '';
}

function renderCode(settings) {
  const url = settings.widget_public_url || location.origin;
  $('#code-script').textContent = `<script src="${url}/widget.js" defer></script>`;
  $('#code-iframe').textContent = `<iframe src="${url}/widget/" title="Chat" style="width:100%;max-width:420px;height:600px;border:0;border-radius:16px"></iframe>`;
}

function preview() {
  const form = $('#widget-form');
  const config = {
    title: form.elements.widget_title.value,
    greeting: form.elements.widget_greeting.value,
    color: form.elements.widget_color.value,
    textColor: form.elements.widget_text_color.value,
    suggestions: form.elements.widget_suggestions.value.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 4),
  };
  $('#widget-preview').contentWindow.postMessage({ type: 'lka:preview', config }, location.origin);
}

export async function load() {
  if (dirty) return;
  const { settings } = await api.get('/api/settings');
  const form = $('#widget-form');
  for (const name of FIELDS) form.elements[name].value = settings[name];
  renderCode(settings);
}

export function init() {
  const form = $('#widget-form');
  form.addEventListener('input', () => {
    setDirty(true);
    preview();
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const patch = Object.fromEntries(FIELDS.map((name) => [name, form.elements[name].value]));
    try {
      const { settings } = await api.put('/api/settings', patch);
      renderCode(settings);
      setDirty(false);
      $('#widget-preview').contentWindow.location.reload();
      toast('Widget saved');
    } catch (err) {
      toast(err.message, 'bad');
    }
  });

  for (const button of document.querySelectorAll('[data-copy]')) {
    button.addEventListener('click', async () => {
      await navigator.clipboard.writeText($(`#${button.dataset.copy}`).textContent);
      toast('Copied');
    });
  }
}
