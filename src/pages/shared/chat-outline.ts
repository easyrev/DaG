import { uiText } from '../dag/locale';
import { lastAtOrBefore, outlineView, type Entry } from '../dag/outline-view';
import { run } from '../dag/ui';
import { chatScroller, scrollRange, type ChatAdapter, type ChatTurn } from './chat';
import { extensionApi } from './sites';

interface Question extends Entry {
  index: number | null;
  offset: number;
}

function viewportTop(scroller: HTMLElement) {
  return scroller === document.scrollingElement ? 0 : scroller.getBoundingClientRect().top;
}

export function chatOutline(site: ChatAdapter) {
  const browser = extensionApi();
  const view = outlineView(jump, (id) => run(() => toggleStar(id)));
  const questions = new Map<string, Question>();
  const rowIds = new Map<number, string>();
  const owners = new WeakMap<HTMLElement, { path: string; id: string }>();
  const pins = new Map<string, boolean | null>();
  let entries: Question[] = [];
  let indexed = false;
  let mounted: ChatTurn[] = [];
  let route: string | null = null;
  let scroller: HTMLElement | null = null;
  let frame = 0;
  let jumpTicket = 0;

  // Independent keys let two tabs pin different questions without overwriting each other.
  const prefix = () => 'dag:' + site.id + ':stars:' + route + ':';
  function render() {
    const stars = new Set<string>();
    let loaded = true;
    for (const entry of entries) {
      const starred = pins.get(entry.id);
      if (starred == null) loaded = false;
      if (starred) stars.add(entry.id);
    }
    view.update(entries, loaded ? stars : null);
  }
  async function loadPins(ids: string[]) {
    const scope = prefix();
    const values = await browser.storage.local.get(ids.map((id) => scope + id));
    if (scope !== prefix()) return;
    for (const id of ids) {
      // An onChanged event may already have populated a newer value.
      if (pins.get(id) === null) pins.set(id, values[scope + id] === true);
    }
    render();
  }
  function changed(changes: Record<string, chrome.storage.StorageChange>, area: string) {
    if (area !== 'local' || !route) return;
    let dirty = false;
    for (const [key, change] of Object.entries(changes)) {
      if (!key.startsWith(prefix())) continue;
      const id = key.slice(prefix().length);
      if (!pins.has(id)) continue;
      pins.set(id, change.newValue === true);
      dirty = true;
    }
    if (dirty) render();
  }
  browser.storage.onChanged.addListener(changed);

  async function toggleStar(id: string) {
    const prior = pins.get(id);
    if (prior == null || !questions.has(id) || location.pathname !== route) return;
    const key = prefix() + id;
    if (prior) await browser.storage.local.remove(key);
    else await browser.storage.local.set({ [key]: true });
  }

  function track() {
    frame = 0;
    if (!mounted.length || !scroller) return;
    const y = viewportTop(scroller);
    const top = Math.max(0, y);
    const bottom = Math.min(innerHeight, y + scroller.clientHeight);
    const line = top + Math.max(0, bottom - top) / 3;
    const atBottom =
      scroller.scrollHeight > scroller.clientHeight + 2 &&
      scroller.scrollTop >= scrollRange(scroller).end - 2;
    let pos = atBottom
      ? mounted.length - 1
      : Math.max(
          0,
          lastAtOrBefore(mounted, line, (turn) => turn.row.getBoundingClientRect().top),
        );
    const { index } = mounted[pos];
    // The question belonging to an indexed answer may already have been unmounted.
    if (index !== null) {
      const question = indexed
        ? entries[lastAtOrBefore(entries, index, (entry) => entry.index!)]
        : entries.findLast((entry) => entry.index !== null && entry.index <= index);
      view.setActive(question?.id ?? entries[0]?.id ?? '');
      return;
    }
    while (pos >= 0 && mounted[pos].role !== 'user') pos--;
    view.setActive(mounted[pos]?.id ?? entries[0]?.id ?? '');
  }
  function schedule() {
    if (!frame && scroller) frame = requestAnimationFrame(track);
  }
  function bind(next: HTMLElement | null) {
    if (next === scroller) return;
    scroller?.removeEventListener('scroll', schedule);
    scroller = next;
    scroller?.addEventListener('scroll', schedule, { passive: true });
  }
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule, { passive: true });

  function reveal(turn: ChatTurn) {
    const body = turn.el.querySelector<HTMLElement>(
      '.cds-user-message-body, [data-user-message-bubble], .user-message-bubble, .whitespace-pre-wrap',
    );
    view.jumpTo(turn.el, body ?? turn.el);
    view.setActive(turn.id);
  }

  async function jump(id: string) {
    const question = questions.get(id);
    if (!question || !scroller || route !== location.pathname) return;
    const ticket = ++jumpTicket;
    const scroll = scroller;
    const current = mounted.find(
      (turn) => turn.id === id && turn.el.isConnected && scroll.contains(turn.el),
    );
    if (current) return reveal(current);
    let live = site.mountedTurns().find((turn) => turn.id === id);
    if (live) return reveal(live);
    const before = scroll.scrollTop;
    let { start: low, end: high } = scrollRange(scroll);
    let offset = Math.min(high, Math.max(low, question.offset));
    // Try the last measured location first. If layout changed, use the mounted row
    // indexes to bisect the scroll range. This runs only on an explicit jump.
    for (let attempt = 0; attempt < 18 && high >= low; attempt++) {
      scroll.scrollTop = offset;
      await new Promise((resolve) => setTimeout(resolve, 100));
      if (jumpTicket !== ticket || route !== location.pathname || scroller !== scroll) return;
      const rows = site.mountedTurns();
      live = rows.find((turn) => turn.id === id);
      if (live) return reveal(live);
      if (question.index === null) break;
      const top = viewportTop(scroll);
      const visible = rows.find(
        (turn) => turn.index !== null && turn.row.getBoundingClientRect().bottom > top,
      );
      if (visible?.index == null || visible.index === question.index) break;
      if (visible.index > question.index) high = offset - 1;
      else low = offset + 1;
      offset = Math.round((low + high) / 2);
    }
    scroll.scrollTop = before;
    throw new Error(
      uiText('This question is no longer available here.', '当前对话中未找到这条提问。'),
    );
  }

  function hide() {
    jumpTicket++;
    cancelAnimationFrame(frame);
    frame = 0;
    bind(null);
    mounted = [];
    view.resetRail();
    view.el.remove();
  }
  function sync(path: string | null, turns: ChatTurn[], enabled: boolean) {
    if (route !== path) {
      hide();
      route = path;
      entries = [];
      questions.clear();
      rowIds.clear();
      pins.clear();
      view.setActive('');
      render();
    }
    if (!enabled || !path) {
      if (view.el.isConnected || scroller) hide();
      return;
    }
    mounted = turns.filter((turn) => {
      // An SPA can change the URL while the previous chat is still on screen.
      const prior = owners.get(turn.el);
      if (prior && prior.path !== path && prior.id === turn.id) return false;
      owners.set(turn.el, { path, id: turn.id });
      return true;
    });
    if (!mounted.length) return;
    bind(chatScroller(mounted[0].row) ?? document.documentElement);
    const top = scroller ? viewportTop(scroller) : 0;
    const origin = (scroller?.scrollTop ?? 0) - top;
    let dirty = false;
    const missing: string[] = [];
    // A regenerated branch can replace the row at an existing index. Later cached
    // questions then belong to the old branch until seen again on the new one.
    const conflict = mounted.find(
      ({ index, id }) => index !== null && rowIds.has(index) && rowIds.get(index) !== id,
    );
    const row = mounted[0].row;
    const size = Number(
      (row.matches('[aria-setsize]')
        ? row
        : row.querySelector('[role="article"][aria-setsize]')
      )?.getAttribute('aria-setsize'),
    );
    const end = Number.isSafeInteger(size) && size > 0 ? size : Infinity;
    const first = Math.min(conflict?.index ?? Infinity, end);
    if (conflict || (entries.at(-1)?.index ?? -1) >= first) {
      for (const index of rowIds.keys()) if (index >= first) rowIds.delete(index);
      for (const [id, entry] of questions)
        if (entry.index !== null && entry.index >= first) questions.delete(id);
      jumpTicket++;
      dirty = true;
    }
    for (const turn of mounted) {
      if (turn.index !== null) rowIds.set(turn.index, turn.id);
      if (turn.role !== 'user') continue;
      const label = turn.text.replace(/\s+/g, ' ').trim() || uiText('Question', '提问');
      const old = questions.get(turn.id);
      dirty ||= !old || old.label !== label || old.index !== turn.index;
      const offset = origin + turn.row.getBoundingClientRect().top;
      questions.set(turn.id, { id: turn.id, index: turn.index, label, offset });
      if (!pins.has(turn.id)) {
        pins.set(turn.id, null);
        missing.push(turn.id);
      }
    }
    if (dirty) {
      entries = [...questions.values()].sort((a, b) =>
        a.index !== null && b.index !== null ? a.index - b.index : a.offset - b.offset,
      );
      indexed = entries.every((entry) => entry.index !== null);
      render();
    }
    if (missing.length) void loadPins(missing).catch(() => {});
    if (entries.length) view.mount();
    else view.el.remove();
    schedule();
  }
  function dispose() {
    hide();
    route = null;
    try {
      browser.storage.onChanged.removeListener(changed);
    } catch {
      /* Extension context invalidated after reload. */
    }
    window.removeEventListener('scroll', schedule);
    window.removeEventListener('resize', schedule);
  }
  return { sync, render, schedule, dispose };
}
