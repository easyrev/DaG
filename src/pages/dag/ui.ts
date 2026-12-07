import { uiText } from './locale';
import css from './ui.css?inline';
const paths = {
  refresh: 'M20 12a8 8 0 1 1-2.35-5.65M20 4.5v4.5h-4.5',
  external: 'M14 5h5v5M10 14l9-9M18 13v5H5V7h6',
  folder: 'M3 7V5h6l2 2h10v12H3z',
  plus: 'M12 5v14M5 12h14',
  more: 'M5 12h.1m6.9 0h.1m6.9 0h.1',
  arrow: 'm8 5 7 7-7 7',
  down: 'm5 9 7 7 7-7',
  list: 'M8 6h12M8 12h12M8 18h12M3 6h.1M3 12h.1M3 18h.1',
  star: 'm12 3 2.8 5.7L21 9.6l-4.5 4.4 1 6.2-5.5-2.9-5.5 2.9 1-6.2L3 9.6l6.2-.9z',
  close: 'm6 6 12 12M18 6 6 18',
  export: 'M12 15V3m-5 5 5-5 5 5M4 14v6h16v-6',
  chart: 'M4 19h16M6 15v-4m6 4V5m6 10V8',
  chat: 'M4 4h16v13H8l-4 4z',
  image: 'M3 4h18v16H3zM4 17l6-7 4 4 3-3 4 5',
  check: 'm4 12 5 5L20 6',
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
  return (
    document.body?.classList.contains('dark-theme') ||
    document.documentElement.getAttribute('data-theme') === 'dark' ||
    (!document.body?.classList.contains('light-theme') &&
      matchMedia('(prefers-color-scheme:dark)').matches)
  );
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
  if (name === 'more') p.setAttribute('stroke-width', '3.8');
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
let timer = 0,
  toast: HTMLElement | undefined;
export function notice(text: string) {
  clearTimeout(timer);
  toast?.remove();
  const s = surface('notice');
  toast = s.el;
  const n = node('div', 'notice', text);
  n.setAttribute('role', 'status');
  s.root.append(n);
  document.body.append(s.el);
  timer = window.setTimeout(() => s.el.remove(), 3800);
}
export function dialog(title: string) {
  const s = surface('dialog'),
    box = node('dialog'),
    bar = node('div', 'bar'),
    heading = node('h2', '', title);
  box.setAttribute('aria-label', title);
  const close = () => box.close();
  bar.append(heading, button(uiText('Close', '关闭'), close, { icon: 'close', small: true }));
  const body = node('div', 'dialog-body'),
    foot = node('div', 'foot');
  box.append(bar, body, foot);
  s.root.append(box);
  document.body.append(s.el);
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
  for (const [text, act] of items)
    m.append(
      button(text, () => {
        m.hidePopover();
        return act();
      }),
    );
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
export function saveFile(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob),
    a = node('a');
  a.href = url;
  a.download = name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 185);
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
