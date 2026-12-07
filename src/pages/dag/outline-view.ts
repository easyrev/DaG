import { uiText } from './locale';
import css from './outline.css?inline';
import { button, node, surface } from './ui';

export interface Entry {
  id: string;
  label: string;
}

const sheet = new CSSStyleSheet();
sheet.replaceSync(css);

export function outlineView(go: (id: string) => Promise<void>) {
  const s = surface('outline');
  s.root.adoptedStyleSheets = [...s.root.adoptedStyleSheets, sheet];

  const nav = node('nav', 'navigator');
  const rail = node('div', 'markers');
  const preview = node('div', 'preview');
  const previewText = node('span');

  preview.id = 'dag-question-preview';
  preview.append(previewText);
  preview.setAttribute('role', 'tooltip');
  preview.hidden = true;

  nav.append(rail, preview);
  s.root.append(nav);

  let active = '';
  let hovering = '';

  nav.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hidePreview();
  });

  function resetRail() {
    hidePreview();
    rail.scrollTop = 0;
  }

  function hidePreview() {
    const item = views.get(hovering);
    item?.mark.removeAttribute('data-preview');
    item?.mark.removeAttribute('aria-describedby');
    preview.hidden = true;
    hovering = '';
  }

  function showPreview(id: string) {
    hidePreview();
    const item = views.get(id);
    if (!item) return;
    hovering = id;
    item.mark.setAttribute('data-preview', '');
    item.mark.setAttribute('aria-describedby', preview.id);
    previewText.textContent = item.mark.getAttribute('aria-label');
    preview.hidden = false;
  }

  const views = new Map<string, ReturnType<typeof create>>();

  function create(id: string) {
    const mark = button(uiText('Question', '提问'), () => go(id), { cls: 'marker' });
    mark.replaceChildren(node('span', 'tick'));
    mark.dataset.id = id;
    mark.addEventListener('pointerenter', () => showPreview(id));
    mark.addEventListener('pointerleave', () => {
      if (s.root.activeElement !== mark) hidePreview();
    });
    mark.addEventListener('focus', () => showPreview(id));
    mark.addEventListener('blur', hidePreview);
    return { mark };
  }

  rail.addEventListener('keydown', (e) => {
    if (!(e.target instanceof HTMLButtonElement)) return;
    const sibling = {
      ArrowDown: e.target.nextElementSibling,
      ArrowUp: e.target.previousElementSibling,
      Home: rail.firstElementChild,
      End: rail.lastElementChild,
    }[e.key];
    if (sibling instanceof HTMLButtonElement) {
      e.preventDefault();
      sibling.focus();
    }
  });

  function update(entries: Entry[], stars: Set<string>) {
    nav.setAttribute('aria-label', uiText('Question navigation', '提问导航'));
    const ids = new Set(entries.map((e) => e.id));
    for (const [id, item] of views)
      if (!ids.has(id)) {
        if (id === hovering) hidePreview();
        item.mark.remove();
        views.delete(id);
      }
    for (const [i, entry] of entries.entries()) {
      const item = views.get(entry.id) ?? create(entry.id);
      views.set(entry.id, item);
      if (rail.children[i] !== item.mark) rail.insertBefore(item.mark, rail.children[i] ?? null);
      const label = i + 1 + ' · ' + entry.label;
      if (item.mark.getAttribute('aria-label') !== label) {
        item.mark.setAttribute('aria-label', label);
        item.mark.removeAttribute('title');
        if (hovering === entry.id) showPreview(entry.id);
      }
      item.mark.toggleAttribute('data-starred', stars.has(entry.id));
      item.mark.tabIndex = entry.id === active || (!ids.has(active) && i === 0) ? 0 : -1;
    }
  }

  function setActive(id: string) {
    if (id === active) return;
    const old = views.get(active);
    old?.mark.removeAttribute('aria-current');
    if (old) old.mark.tabIndex = -1;
    active = id;
    const item = views.get(id);
    if (!item) return;
    item.mark.setAttribute('aria-current', 'location');
    item.mark.tabIndex = 0;
    if (rail.scrollHeight > rail.clientHeight && !rail.matches(':hover, :focus-within')) {
      const top = item.mark.offsetTop;
      if (top < rail.scrollTop || top + item.mark.offsetHeight > rail.scrollTop + rail.clientHeight)
        rail.scrollTop = top - rail.clientHeight / 2;
    }
  }

  return {
    el: s.el,
    update,
    setActive,
    resetRail,
  };
}
