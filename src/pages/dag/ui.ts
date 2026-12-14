import { uiText } from './locale';
import css from './ui.css?inline';

const paths = {
  folder: 'M3.5 7.5A2 2 0 0 1 5.5 5.5h4.1l1.9 2h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z',
  plus: 'M12 5.5v13M5.5 12h13',
  more: 'M6 12h.01M12 12h.01M18 12h.01',
  arrow: 'm9.5 6.5 5.5 5.5-5.5 5.5',
  down: 'm6.5 9.5 5.5 5.5 5.5-5.5',
  close: 'm7 7 10 10M17 7 7 17',
  export: 'M12 14.5V4m-4 4 4-4 4 4M4.5 15v2.5A2 2 0 0 0 6.5 19.5h11a2 2 0 0 0 2-2V15',
  chart: 'M4.5 19h15M7 15.5v-4M12 15.5v-9M17 15.5v-6',
  chat: 'M5 6.5A2 2 0 0 1 7 4.5h10a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2H9.5L5 19.5z',
  image:
    'M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5zM5 16.5l4.5-5 3.5 3.5 2.5-2.5 3.5 4',
  check: 'm5 12.5 4.5 4.5L19 7.5',
  refresh: 'M20 12a8 8 0 1 1-2.35-5.65M20 4.5v4.5h-4.5',
  external:
    'M14 5h5v5M10 14 19 5M18 13.5V18a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 18V7.5A1.5 1.5 0 0 1 6 6h4.5',
  code: 'm8.5 8-4 4 4 4M15.5 8l4 4-4 4',
} as const;

type Icon = keyof typeof paths;

const sheet = new CSSStyleSheet();
sheet.replaceSync(css);

export function node<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text) el.textContent = text;
  return el;
}

export function dark() {
  const root = document.documentElement;
  if (document.body?.classList.contains('dark-theme')) return true;
  if (document.body?.classList.contains('light-theme')) return false;
  const theme = root.getAttribute('data-theme');
  if (theme === 'dark' || theme === 'light') return theme === 'dark';
  if (root.classList.contains('dark')) return true;
  if (root.classList.contains('light')) return false;
  return matchMedia('(prefers-color-scheme:dark)').matches;
}

export function watchTheme(signal: AbortSignal) {
  let current = dark();
  function update() {
    const next = dark();
    if (current === next) return;
    current = next;
    for (const el of document.querySelectorAll('[data-dag-ui]'))
      el.toggleAttribute('data-dark', next);
  }
  const observer = new MutationObserver(update);
  observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme', 'class'],
  });
  matchMedia('(prefers-color-scheme:dark)').addEventListener?.('change', update, { signal });
  signal.addEventListener('abort', () => observer.disconnect(), { once: true });
}

export function surface(name: string) {
  const el = document.createElement('dag-' + name);
  el.dataset.dagUi = name;
  el.toggleAttribute('data-dark', dark());
  const root = el.attachShadow({ mode: 'open' });
  root.adoptedStyleSheets = [sheet];
  return { el, root };
}

export function icon(name: Icon) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(svg.namespaceURI, 'path');
  p.setAttribute('d', paths[name]);
  if (name === 'more') p.setAttribute('stroke-width', '2.8');
  svg.append(p);
  return svg;
}

type Act = () => unknown;

export function run(act: Act) {
  try {
    void Promise.resolve(act()).catch((e) => notice(e instanceof Error ? e.message : String(e)));
  } catch (e) {
    notice(e instanceof Error ? e.message : String(e));
  }
}

export function button(
  label: string,
  act: Act,
  opts: { icon?: Icon; small?: boolean; cls?: string } = {},
) {
  const b = node('button', opts.cls ?? '');
  b.type = 'button';
  b.title = label;
  b.setAttribute('aria-label', label);
  if (opts.icon) b.append(icon(opts.icon));
  if (opts.small) b.classList.add('icon');
  else b.append(node('span', 'truncate', label));
  b.addEventListener('click', () => run(act));
  return b;
}

let timer = 0;
let toast: HTMLElement | undefined;

export function notice(text: string, action?: { label: string; run: Act }) {
  clearTimeout(timer);
  toast?.remove();
  const s = surface('notice');
  toast = s.el;
  const n = node('div', 'notice', text);
  n.setAttribute('role', 'status');
  if (action) {
    n.append(
      button(action.label, () => {
        s.el.remove();
        return action.run();
      }),
    );
  }
  s.root.append(n);
  document.body.append(s.el);
  timer = window.setTimeout(() => s.el.remove(), action ? 8000 : 3600);
}

export function dialog(title: string, opts: { wide?: boolean } = {}) {
  const s = surface('dialog');
  const box = node('dialog', opts.wide ? 'wide' : '');
  const bar = node('div', 'bar dialog-head');
  const heading = node('h2', '', title);
  box.setAttribute('aria-label', title);
  const close = () => box.close();
  bar.append(heading, button(uiText('Close', '关闭'), close, { icon: 'close', small: true }));
  const body = node('div', 'dialog-body');
  const foot = node('div', 'foot');
  box.append(bar, body, foot);
  s.root.append(box);
  document.body.append(s.el);
  box.addEventListener('click', (e) => {
    if (e.target === box) close();
  });
  box.showModal();
  box.addEventListener('close', () => s.el.remove(), { once: true });
  return { body, foot, close, box };
}

let activeMenu: HTMLElement | undefined;

export function menu(anchor: HTMLButtonElement, items: [string, Act][]) {
  if (activeMenu?.isConnected) {
    const same = activeMenu.previousElementSibling === anchor;
    activeMenu.remove();
    activeMenu = undefined;
    if (same) return;
  }
  const id = '--dag-' + crypto.randomUUID();
  anchor.style.setProperty('anchor-name', id);
  const m = node('div', 'menu');
  m.popover = 'auto';
  m.style.setProperty('position-anchor', id);
  m.setAttribute('aria-label', anchor.title);
  anchor.after(m);
  activeMenu = m;
  for (const [text, act] of items) {
    const destructive = /^(Remove|Delete|移除|删除|批量删除)/.test(text);
    m.append(
      button(
        text,
        () => {
          m.hidePopover();
          return act();
        },
        { cls: destructive ? 'danger-item' : '' },
      ),
    );
  }
  m.addEventListener('toggle', () => {
    if (!m.matches(':popover-open')) {
      m.remove();
      if (activeMenu === m) activeMenu = undefined;
    }
  });
  m.addEventListener('keydown', (e) => {
    const buttons = [...m.querySelectorAll('button')];
    const i = buttons.indexOf(e.target as HTMLButtonElement);
    if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
      e.preventDefault();
      buttons[(i + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
    }
  });
  m.showPopover();
  m.querySelector('button')?.focus();
}

export { saveFile } from '../shared/download';
