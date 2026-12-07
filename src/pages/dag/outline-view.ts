import { uiText } from './locale';
import css from './outline.css?inline';
import { button, node, surface } from './ui';

export interface Entry {
  id: string;
  label: string;
}
const sheet = new CSSStyleSheet();
sheet.replaceSync(css);

export function outlineView(
  go: (id: string) => Promise<void>,
  star: (id: string) => Promise<void>,
  saveOpen: (opened: boolean) => void,
  openExport: () => void,
) {
  const s = surface('outline');
  s.root.adoptedStyleSheets = [...s.root.adoptedStyleSheets, sheet];
  const nav = node('nav', 'navigator'),
    rail = node('div', 'markers'),
    panel = node('section', 'panel'),
    rows = node('div', 'questions'),
    preview = node('div', 'preview'),
    previewText = node('span'),
    search = node('input'),
    title = node('h2', '', uiText('Question outline', '提问目录'));
  nav.setAttribute('aria-label', uiText('Question navigation', '提问导航'));
  panel.id = 'dag-question-list';
  panel.setAttribute('aria-label', uiText('Question outline', '提问目录'));
  panel.hidden = true;
  preview.id = 'dag-question-preview';
  preview.append(previewText);
  preview.setAttribute('role', 'tooltip');
  preview.hidden = true;
  search.type = 'search';
  search.placeholder = uiText('Search questions', '查找提问');
  search.setAttribute('aria-label', uiText('Search questions', '查找提问'));
  const empty = node('p', 'minor');
  const toggle = button(
    uiText('Question outline', '提问目录'),
    () => {
      setOpen(!!panel.hidden);
      saveOpen(!panel.hidden);
      if (!panel.hidden) search.focus({ preventScroll: true });
    },
    { icon: 'list', small: true, cls: 'opener' },
  );
  toggle.setAttribute('aria-controls', panel.id);
  toggle.setAttribute('aria-expanded', 'false');
  let onlyStars = false,
    active = '',
    hovering = '';
  const filter = button(
    uiText('Starred only', '仅看星标'),
    () => {
      onlyStars = !onlyStars;
      applyFilter();
    },
    { icon: 'star', small: true },
  );
  const bar = node('div', 'bar');
  bar.append(
    title,
    filter,
    button(uiText('Export chat', '导出对话'), openExport, { icon: 'export', small: true }),
  );
  panel.append(bar, search, rows, empty);
  nav.append(toggle, rail, preview, panel);
  s.root.append(nav);
  search.addEventListener('input', applyFilter);
  nav.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    hidePreview();
    if (!panel.hidden) {
      setOpen(false);
      saveOpen(false);
      toggle.focus();
    }
  });
  function setOpen(open: boolean) {
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    hidePreview();
  }
  function resetFilter() {
    onlyStars = false;
    search.value = '';
    hidePreview();
    applyFilter();
    rows.scrollTop = rail.scrollTop = 0;
  }
  function applyFilter() {
    const query = search.value.trim().toLocaleLowerCase();
    let visible = 0;
    for (const item of views.values()) {
      item.row.hidden =
        (onlyStars && !item.mark.hasAttribute('data-starred')) ||
        !item.label.toLocaleLowerCase().includes(query);
      if (!item.row.hidden) visible++;
    }
    filter.setAttribute('aria-pressed', String(onlyStars));
    empty.hidden = visible > 0;
    empty.textContent = query
      ? uiText('No matching questions', '没有匹配的提问')
      : uiText('No starred questions yet', '还没有星标提问');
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
    if (!item || !panel.hidden) return;
    hovering = id;
    item.mark.setAttribute('data-preview', '');
    item.mark.setAttribute('aria-describedby', preview.id);
    previewText.textContent = item.mark.getAttribute('aria-label');
    preview.hidden = false;
  }
  const views = new Map<string, ReturnType<typeof create>>();
  function create(id: string) {
    const mark = button(uiText('Question', '提问'), () => go(id), { cls: 'marker' }),
      row = node('div', 'question');
    mark.replaceChildren(node('span', 'tick'));
    mark.dataset.id = id;
    const index = node('span', 'index'),
      text = node('span', 'excerpt');
    const jump = button(uiText('Jump to question', '跳到提问'), () => go(id), { cls: 'jump' });
    jump.replaceChildren(index, text);
    const fav = button(uiText('Star question', '添加星标'), () => star(id), {
      icon: 'star',
      small: true,
      cls: 'favorite',
    });
    row.append(jump, fav);
    mark.addEventListener('pointerenter', () => showPreview(id));
    mark.addEventListener('pointerleave', () => {
      if (s.root.activeElement !== mark) hidePreview();
    });
    mark.addEventListener('focus', () => showPreview(id));
    mark.addEventListener('blur', hidePreview);
    return { mark, row, index, text, jump, fav, label: '' };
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
    const ids = new Set(entries.map((e) => e.id));
    for (const [id, item] of views)
      if (!ids.has(id)) {
        if (id === hovering) hidePreview();
        item.mark.remove();
        item.row.remove();
        views.delete(id);
      }
    for (const [i, entry] of entries.entries()) {
      const item = views.get(entry.id) ?? create(entry.id);
      views.set(entry.id, item);
      if (rail.children[i] !== item.mark) rail.insertBefore(item.mark, rail.children[i] ?? null);
      if (rows.children[i] !== item.row) rows.insertBefore(item.row, rows.children[i] ?? null);
      const label = i + 1 + ' · ' + entry.label;
      if (item.mark.getAttribute('aria-label') !== label) {
        item.mark.setAttribute('aria-label', label);
        item.mark.removeAttribute('title');
        item.jump.setAttribute('aria-label', label);
        item.jump.title = entry.label;
        item.text.textContent = entry.label;
        item.index.textContent = String(i + 1);
        item.label = entry.label;
        if (hovering === entry.id) showPreview(entry.id);
      }
      const saved = stars.has(entry.id);
      item.mark.toggleAttribute('data-starred', saved);
      item.fav.setAttribute('aria-pressed', String(saved));
      item.fav.title = saved
        ? uiText('Unstar question', '取消星标')
        : uiText('Star question', '添加星标');
      item.fav.setAttribute('aria-label', item.fav.title + ' · ' + (i + 1));
      item.mark.tabIndex = entry.id === active || (!ids.has(active) && i === 0) ? 0 : -1;
    }
    applyFilter();
  }
  function setActive(id: string) {
    if (id === active) return;
    const old = views.get(active);
    old?.mark.removeAttribute('aria-current');
    old?.jump.removeAttribute('aria-current');
    if (old) old.mark.tabIndex = -1;
    active = id;
    const item = views.get(id);
    if (!item) return;
    item.mark.setAttribute('aria-current', 'location');
    item.jump.setAttribute('aria-current', 'location');
    item.mark.tabIndex = 0;
    if (rail.scrollHeight > rail.clientHeight && !rail.matches(':hover, :focus-within')) {
      const top = item.mark.offsetTop;
      if (top < rail.scrollTop || top + item.mark.offsetHeight > rail.scrollTop + rail.clientHeight)
        rail.scrollTop = top - rail.clientHeight / 2;
    }
    if (!panel.hidden && !item.row.hidden && !panel.matches(':hover, :focus-within')) {
      const top = item.row.offsetTop;
      if (top < rows.scrollTop || top + item.row.offsetHeight > rows.scrollTop + rows.clientHeight)
        rows.scrollTop = top - rows.clientHeight / 2;
    }
  }
  return { el: s.el, update, setActive, resetFilter, setOpen };
}
