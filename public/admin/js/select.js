import { escapeHtml } from './ui.js';

const valueProperty = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
const CHEVRON = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
let count = 0;

// Replaces the native picker, which macOS draws on top of the field, with a list that opens below it.
// The hidden <select> stays in the form and keeps the value.
export function enhanceSelect(select) {
  const id = `select-list-${++count}`;
  const wrap = document.createElement('div');
  wrap.className = 'select';
  select.before(wrap);
  wrap.append(select);
  select.hidden = true;
  select.tabIndex = -1;

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'select-button';
  button.setAttribute('aria-haspopup', 'listbox');
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-controls', id);
  const name = select.getAttribute('aria-label') ?? select.closest('label')?.firstChild?.textContent?.trim();
  if (name) button.setAttribute('aria-label', name);
  button.innerHTML = `<span class="select-value"></span>${CHEVRON}`;

  const list = document.createElement('ul');
  list.className = 'select-list';
  list.id = id;
  list.setAttribute('role', 'listbox');
  list.hidden = true;
  wrap.append(button, list);

  let active = -1;
  const options = () => [...select.options];

  function renderButton() {
    const option = select.selectedOptions[0];
    button.querySelector('.select-value').textContent = option?.textContent ?? '';
    button.disabled = select.disabled;
  }

  function renderList() {
    list.innerHTML = options()
      .map((o, i) => `<li role="option" id="${id}-${i}" data-index="${i}" aria-selected="${o.selected}"${o.disabled ? ' aria-disabled="true"' : ''}>${escapeHtml(o.textContent)}</li>`)
      .join('');
  }

  function highlight(index) {
    const items = [...list.children];
    if (!items.length) return;
    active = Math.max(0, Math.min(index, items.length - 1));
    items.forEach((li, i) => li.classList.toggle('active', i === active));
    button.setAttribute('aria-activedescendant', items[active].id);
    items[active].scrollIntoView({ block: 'nearest' });
  }

  function open() {
    if (!list.hidden || select.disabled) return;
    renderList();
    list.hidden = false;
    wrap.classList.remove('up');
    const rect = button.getBoundingClientRect();
    if (rect.bottom + list.offsetHeight + 8 > window.innerHeight && rect.top > list.offsetHeight + 8) wrap.classList.add('up');
    button.setAttribute('aria-expanded', 'true');
    highlight(select.selectedIndex);
    document.addEventListener('pointerdown', outside, true);
  }

  function close() {
    if (list.hidden) return;
    list.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    button.removeAttribute('aria-activedescendant');
    document.removeEventListener('pointerdown', outside, true);
  }

  function outside(event) {
    if (!wrap.contains(event.target)) close();
  }

  function choose(index) {
    const option = options()[index];
    if (!option || option.disabled) return;
    close();
    button.focus();
    if (option.selected) return;
    valueProperty.set.call(select, option.value);
    renderButton();
    select.dispatchEvent(new Event('input', { bubbles: true }));
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }

  button.addEventListener('click', () => (list.hidden ? open() : close()));
  list.addEventListener('pointerdown', (e) => e.preventDefault());
  list.addEventListener('click', (e) => {
    const item = e.target.closest('li');
    if (item) choose(Number(item.dataset.index));
  });
  list.addEventListener('pointermove', (e) => {
    const item = e.target.closest('li');
    if (item && Number(item.dataset.index) !== active) highlight(Number(item.dataset.index));
  });

  button.addEventListener('keydown', (e) => {
    const closed = list.hidden;
    switch (e.key) {
      case 'ArrowDown':
      case 'ArrowUp':
        e.preventDefault();
        if (closed) open();
        else highlight(active + (e.key === 'ArrowDown' ? 1 : -1));
        break;
      case 'Home':
      case 'End':
        if (closed) return;
        e.preventDefault();
        highlight(e.key === 'Home' ? 0 : options().length - 1);
        break;
      case 'Enter':
      case ' ':
        e.preventDefault();
        if (closed) open();
        else choose(active);
        break;
      case 'Escape':
        if (!closed) {
          e.preventDefault();
          close();
        }
        break;
      case 'Tab':
        close();
        break;
      default:
        if (e.key.length === 1 && !e.metaKey && !e.ctrlKey) {
          const letter = e.key.toLowerCase();
          const all = options();
          const start = closed ? select.selectedIndex : active;
          for (let step = 1; step <= all.length; step++) {
            const i = (start + step) % all.length;
            if (all[i].textContent.trim().toLowerCase().startsWith(letter)) {
              if (closed) choose(i);
              else highlight(i);
              break;
            }
          }
        }
    }
  });

  Object.defineProperty(select, 'value', {
    configurable: true,
    get: () => valueProperty.get.call(select),
    set: (value) => {
      valueProperty.set.call(select, value);
      renderButton();
    },
  });
  new MutationObserver(() => {
    renderButton();
    if (!list.hidden) renderList();
  }).observe(select, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'selected'] });
  renderButton();
}
