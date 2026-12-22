const DEFAULT_URL = 'http://127.0.0.1:3000';

const chat = document.getElementById('chat');
const setup = document.getElementById('setup');
const message = document.getElementById('message');
const input = document.getElementById('url');
const bar = document.getElementById('bar');

function normalize(value) {
  const url = new URL(value.trim());
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Use an http:// or https:// address.');
  return url.origin;
}

async function reachable(origin) {
  try {
    const response = await fetch(`${origin}/api/widget/config`, { signal: AbortSignal.timeout(4000) });
    return response.ok;
  } catch {
    return false;
  }
}

function showSetup(origin, text, error = false) {
  chat.hidden = true;
  chat.removeAttribute('src');
  bar.hidden = true;
  setup.hidden = false;
  input.value = origin;
  message.textContent = text;
  message.classList.toggle('error', error);
}

async function connect(origin) {
  if (!(await reachable(origin))) {
    showSetup(origin, `The agent is not reachable at ${origin}. Make sure it is running, then connect again.`, true);
    return;
  }
  setup.hidden = true;
  chat.src = `${origin}/widget/`;
  chat.hidden = false;
  bar.hidden = false;
  document.getElementById('server').textContent = new URL(origin).host;
}

document.getElementById('form').addEventListener('submit', async (event) => {
  event.preventDefault();
  let origin;
  try {
    origin = normalize(input.value);
  } catch (err) {
    showSetup(input.value, err.message || 'Enter a valid address.', true);
    return;
  }
  await chrome.storage.sync.set({ serverUrl: origin });
  connect(origin);
});

document.getElementById('settings').addEventListener('click', async () => {
  const { serverUrl = DEFAULT_URL } = await chrome.storage.sync.get('serverUrl');
  showSetup(serverUrl, 'Enter the address of your agent.');
});

const { serverUrl = DEFAULT_URL } = await chrome.storage.sync.get('serverUrl');
connect(serverUrl);
