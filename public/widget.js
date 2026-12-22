(() => {
  const script = document.currentScript;
  if (!script || window.__localKnowledgeAgent) return;
  window.__localKnowledgeAgent = true;
  const origin = new URL(script.src).origin;

  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;bottom:20px;z-index:2147483000;';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
    <style>
      .launcher { width: 56px; height: 56px; border: 0; border-radius: 50%; cursor: pointer; display: grid; place-items: center;
        background: var(--accent, #6366f1); color: var(--accent-text, #fff); box-shadow: 0 8px 24px rgba(0,0,0,.2); }
      .launcher svg { width: 26px; height: 26px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
      .panel { position: absolute; bottom: 72px; width: 380px; height: 560px; max-height: calc(100vh - 110px);
        border: 0; border-radius: 16px; overflow: hidden; background: #fff; box-shadow: 0 16px 48px rgba(0,0,0,.25); display: none; }
      :host([data-side="right"]) .panel { right: 0; }
      :host([data-side="left"]) .panel { left: 0; }
      .panel.open { display: block; }
      .panel iframe { width: 100%; height: 100%; border: 0; }
      @media (max-width: 480px) { .panel { position: fixed; inset: 0; width: auto; height: auto; max-height: none; border-radius: 0; } }
    </style>
    <div class="panel" part="panel"><iframe title="Chat" loading="lazy"></iframe></div>
    <button class="launcher" type="button" aria-label="Open chat">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.9A8 8 0 1 1 21 12z"/></svg>
    </button>`;

  const panel = root.querySelector('.panel');
  const frame = root.querySelector('iframe');
  const launcher = root.querySelector('.launcher');

  function toggle(open) {
    if (open && !frame.src) frame.src = `${origin}/widget/?embedded=1`;
    panel.classList.toggle('open', open);
    launcher.setAttribute('aria-label', open ? 'Close chat' : 'Open chat');
  }

  launcher.addEventListener('click', () => toggle(!panel.classList.contains('open')));
  window.addEventListener('message', (event) => {
    if (event.origin === origin && event.data?.type === 'lka:close') toggle(false);
  });

  function mount(config) {
    const side = config.position === 'left' ? 'left' : 'right';
    host.dataset.side = side;
    host.style[side] = '20px';
    host.style.setProperty('--accent', config.color);
    host.style.setProperty('--accent-text', config.textColor);
    launcher.setAttribute('title', config.title);
    if (document.body) document.body.append(host);
    else document.addEventListener('DOMContentLoaded', () => document.body.append(host));
  }

  fetch(`${origin}/api/widget/config`)
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.statusText))))
    .then(mount)
    .catch(() => {});
})();
