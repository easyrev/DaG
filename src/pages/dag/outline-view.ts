import { uiText } from './locale';
import { createOutlinePopover } from './outline-popover';
import css from './outline.css?inline';
import { button, node, run, surface } from './ui';

export interface Entry {
  id: string;
  label: string;
}

const sheet = new CSSStyleSheet();
sheet.replaceSync(css);

export function outlineView(
  go: (id: string) => Promise<void>,
  toggleStar: (id: string) => void = () => {},
) {
  const s = surface('outline');
  s.root.adoptedStyleSheets = [...s.root.adoptedStyleSheets, sheet];

  const nav = node('nav', 'navigator');
  const rail = node('div', 'markers');
  const popover = createOutlinePopover({
    root: s.root,
    rail,
    onJump: (id) => run(() => go(id)),
    onToggleStar: toggleStar,
  });

  nav.append(rail, popover.el);
  s.root.append(nav);

  let active = '';
  let currentEntries: Entry[] = [];
  let currentStars: Set<string> | null = null;
  const indexById = new Map<string, number>();

  nav.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') popover.hideImmediate();
  });

  rail.addEventListener('scroll', () => popover.reposition(), { passive: true });

  function resetRail() {
    popover.hideImmediate();
    rail.scrollTop = 0;
  }

  function showForId(id: string) {
    const item = views.get(id);
    const idx = indexById.get(id);
    if (!item || idx === undefined) return;
    const entry = currentEntries[idx];
    if (!entry) return;
    popover.show(item.mark, {
      id: entry.id,
      index: idx + 1,
      total: currentEntries.length,
      label: entry.label,
      starred: currentStars?.has(entry.id) ?? null,
      active: entry.id === active,
    });
  }

  const views = new Map<string, ReturnType<typeof create>>();

  function create(id: string) {
    const mark = button(uiText('Question', '提问'), () => go(id), { cls: 'marker' });
    mark.replaceChildren(node('span', 'tick'));
    mark.dataset.id = id;
    mark.addEventListener('pointerenter', () => showForId(id));
    mark.addEventListener('pointerleave', () => {
      if (s.root.activeElement !== mark) popover.scheduleHide();
    });
    mark.addEventListener('focus', () => showForId(id));
    mark.addEventListener('blur', () => popover.scheduleHide());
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

  function update(entries: Entry[], stars: Set<string> | null) {
    currentEntries = entries;
    currentStars = stars;
    indexById.clear();
    entries.forEach((e, idx) => indexById.set(e.id, idx));

    nav.setAttribute('aria-label', uiText('Question navigation', '提问导航'));
    const ids = new Set(entries.map((e) => e.id));
    for (const [id, item] of views)
      if (!ids.has(id)) {
        if (id === popover.currentId) popover.hideImmediate();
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
      }
      item.mark.toggleAttribute('data-starred', stars?.has(entry.id) ?? false);
      item.mark.tabIndex = entry.id === active || (!ids.has(active) && i === 0) ? 0 : -1;
    }
    if (popover.currentId && ids.has(popover.currentId)) {
      showForId(popover.currentId);
    }
  }

  function setActive(id: string) {
    if (id === active) return;
    const old = views.get(active);
    old?.mark.removeAttribute('aria-current');
    if (old) old.mark.tabIndex = -1;
    active = id;
    const item = views.get(id);
    if (!item) {
      if (popover.currentId) showForId(popover.currentId);
      return;
    }
    item.mark.setAttribute('aria-current', 'location');
    item.mark.tabIndex = 0;
    if (popover.currentId) showForId(popover.currentId);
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
