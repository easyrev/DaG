import { uiText } from './locale';
import { request } from './bridge';
import { currentId, questionText, sharedPage, turns, type Turn, waitFor } from './gemini';
import { outlineView, type Entry } from './outline-view';

export function mergeQuestions(old: Entry[], mounted: Entry[]) {
  const entries = new Map(old.map((v) => [v.id, v])),
    order = old.map((v) => v.id);
  let before: string | undefined;
  for (let i = mounted.length - 1; i >= 0; i--) {
    const entry = mounted[i];
    if (!entries.has(entry.id)) {
      const at = before ? order.indexOf(before) : -1;
      order.splice(at < 0 ? order.length : at, 0, entry.id);
    }
    entries.set(entry.id, entry);
    before = entry.id;
  }
  return order.map((k) => entries.get(k)!);
}
function viewport(el: HTMLElement) {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement)
    if (/^(auto|scroll|overlay)$/.test(getComputedStyle(p).overflowY)) return p;
  return document.scrollingElement ?? document.documentElement;
}
export function directory(
  account: () => string | null,
  openExport: () => void,
  signal: AbortSignal,
) {
  let entries: Entry[] = [],
    mounted: Turn[] = [],
    stars = new Set<string>();
  let key = '',
    route = '',
    fingerprint = '',
    jump = 0,
    hiTimer = 0,
    frame = 0;
  let openChanged = false,
    starRevision = 0;
  let scroll: Element | null = null;
  const owners = new WeakMap<HTMLElement, Entry & { route: string; key: string }>();
  const hi = 'dag-jump';
  function storageKey() {
    const a = account() || (sharedPage() ? 'dag:public' : '');
    return a ? a + ':stars:' + (currentId() || location.pathname) : '';
  }
  const view = outlineView(
    go,
    async (id) => {
      if (!key || key !== storageKey() || route !== location.pathname)
        throw new Error(uiText('Wait for Gemini to load this chat', '请等待 Gemini 载入当前对话'));
      await request('star', { key, id, value: !stars.has(id) });
    },
    (value) => {
      openChanged = true;
      void chrome.storage.local.set({ dagOutlineOpen: value });
    },
    openExport,
  );
  const questions = () => turns().filter((t) => t.role === 'user');
  function track() {
    frame = 0;
    if (!mounted.length || !scroll) return;
    const global = scroll === document.scrollingElement || scroll === document.documentElement;
    const bounds = global ? null : scroll.getBoundingClientRect();
    const top = Math.max(0, bounds?.top ?? 0),
      bottom = Math.min(innerHeight, bounds?.bottom ?? innerHeight);
    const line = top + Math.max(0, bottom - top) * 0.33;
    // DOM order is reading order. A binary search reads only a handful of rects on each scroll.
    let lo = 0,
      high = mounted.length;
    while (lo < high) {
      const mid = (lo + high) >>> 1;
      if (mounted[mid].el.getBoundingClientRect().top <= line) lo = mid + 1;
      else high = mid;
    }
    const atEnd =
      scroll.scrollHeight > scroll.clientHeight + 2 &&
      scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 2;
    view.setActive(mounted[atEnd ? mounted.length - 1 : Math.max(0, lo - 1)].id);
  }
  function schedule() {
    if (!frame && !signal.aborted && mounted.length) frame = requestAnimationFrame(track);
  }
  function rebind(next: Element | null) {
    if (next === scroll) return;
    scroll?.removeEventListener('scroll', schedule);
    scroll = next;
    scroll?.addEventListener('scroll', schedule, { passive: true, signal });
  }
  window.addEventListener('resize', schedule, { passive: true, signal });
  window.addEventListener('scroll', schedule, { passive: true, signal });
  async function go(id: string) {
    const ticket = ++jump,
      page = location.pathname;
    let turn = mounted.find((t) => t.id === id && t.el.isConnected);
    if (!turn && scroll) {
      const target = entries.findIndex((e) => e.id === id);
      for (let n = 0; n < 25 && !turn && scroll; n++) {
        if (ticket !== jump || signal.aborted || location.pathname !== page) return;
        const first = mounted[0] ? entries.findIndex((e) => e.id === mounted[0].id) : 0;
        scroll.scrollBy({
          top: (target < first ? -1 : 1) * Math.max(520, scroll.clientHeight * 0.9),
          behavior: 'instant',
        });
        try {
          turn = await waitFor(() => questions().find((t) => t.id === id), 160);
        } catch {
          /* Continue while Gemini mounts earlier turns. */
        }
      }
    }
    if (ticket !== jump || location.pathname !== page || signal.aborted) return;
    if (!turn)
      throw new Error(
        uiText(
          'Gemini has not loaded this turn yet. Expand earlier messages first.',
          'Gemini 尚未加载这一轮，可先展开更早的记录',
        ),
      );
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    turn.el.scrollIntoView({ block: 'start', behavior: reduced ? 'instant' : 'smooth' });
    const range = new Range();
    range.selectNodeContents(turn.body);
    CSS.highlights.set(hi, new Highlight(range));
    clearTimeout(hiTimer);
    hiTimer = window.setTimeout(() => CSS.highlights.delete(hi), 2200);
    schedule();
  }
  function setStars(value: unknown) {
    stars = new Set(
      Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [],
    );
    view.update(entries, stars);
  }
  const changed = (c: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area !== 'local') return;
    if (key && c[key]) {
      starRevision++;
      setStars(c[key].newValue);
    }
    if (c.dagOutlineOpen) {
      openChanged = true;
      view.setOpen(c.dagOutlineOpen.newValue === true);
    }
  };
  chrome.storage.onChanged.addListener(changed);
  void chrome.storage.local.get('dagOutlineOpen').then((v) => {
    if (!signal.aborted && !openChanged) view.setOpen(v.dagOutlineOpen === true);
  });
  signal.addEventListener('abort', () => {
    if (chrome.runtime?.id) chrome.storage.onChanged.removeListener(changed);
    jump++;
    clearTimeout(hiTimer);
    cancelAnimationFrame(frame);
    CSS.highlights.delete(hi);
    view.el.remove();
  });
  return (all: Turn[]) => {
    const next = storageKey();
    if (key !== next || route !== location.pathname) {
      key = next;
      route = location.pathname;
      entries = [];
      stars = new Set();
      view.setActive('');
      view.update(entries, stars);
      view.resetFilter();
      fingerprint = '';
      jump++;
      CSS.highlights.delete(hi);
      const revision = ++starRevision;
      if (key)
        void chrome.storage.local.get(key).then((v) => {
          if (revision === starRevision && !signal.aborted) setStars(v[next]);
        });
    }
    const previous = mounted[0]?.el;
    const list: Entry[] = [];
    mounted = [];
    for (const t of all) {
      if (t.role !== 'user') continue;
      const label = questionText(t.el).replace(/\s+/g, ' ') || uiText('Question', '提问');
      const prior = owners.get(t.el);
      // Gemini can advance the URL while the previous conversation is still on screen.
      if (
        prior &&
        (prior.route !== route || (prior.key && key && prior.key !== key)) &&
        !/^\/(?:u\/\d+\/)?app\/?$/.test(prior.route) &&
        prior.id === t.id &&
        prior.label === label
      )
        continue;
      owners.set(t.el, { route, key: key || prior?.key || '', id: t.id, label });
      list.push({ id: t.id, label });
      mounted.push(t);
    }
    if (previous !== mounted[0]?.el || (scroll && !scroll.contains(previous ?? null)))
      rebind(mounted[0] ? viewport(mounted[0].el) : null);
    const mark = JSON.stringify(list);
    if (mark !== fingerprint) {
      fingerprint = mark;
      entries = mergeQuestions(entries, list);
      view.update(entries, stars);
    }
    if (entries.length && !view.el.isConnected) document.body.append(view.el);
    if (!entries.length) view.el.remove();
    schedule();
  };
}
