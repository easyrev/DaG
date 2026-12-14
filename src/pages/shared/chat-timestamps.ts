import { hashString } from '../dag/account';
import { parseTime } from '../dag/gemini';
import { uiText } from '../dag/locale';
import { surface } from '../dag/ui';
import type { ChatAdapter, ChatTurn } from './chat';
import { sites } from './sites';

const formatter = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function localKey(site: ChatAdapter, path: string, turn: ChatTurn) {
  // Older layouts without native ids can reuse an assistant's position after regeneration.
  const id =
    turn.role === 'assistant' && turn.positional
      ? turn.id + '-' + hashString(turn.el.textContent || '')
      : turn.id;
  return 'dag:' + site.id + ':time:' + path + ':' + turn.role + ':' + id;
}

export function chatTimestamps(
  site: ChatAdapter,
  storage: typeof chrome.storage,
  refresh: () => void,
  signal: AbortSignal,
) {
  const { chatPath, composer, sendButton, stopButton, mountedTurns, siteTurnTime } = site;
  const name = sites[site.id].name;
  let enabled = false;
  let path: string | null = null;
  let pending: { path: string | null; prompt: string; at: string; before: Set<string> } | undefined;
  const generating = new Set<string>();
  const labels = new Map<HTMLElement, { el: HTMLElement; time: HTMLTimeElement }>();
  // Each message has its own storage entry so writes in different tabs cannot lose a turn.
  let cache = new Map<string, string | null>();

  function markSend() {
    if (!enabled || (!chatPath() && !site.newChat.test(location.pathname))) return;
    const editor = document.querySelector<HTMLElement>(composer);
    const prompt = (
      editor instanceof HTMLTextAreaElement
        ? editor.value
        : (editor?.innerText ?? editor?.textContent ?? '')
    )
      .replace(/\s+/g, ' ')
      .trim();
    if (!prompt) return;
    pending = {
      path: chatPath(),
      prompt,
      at: new Date().toISOString(),
      before: new Set(
        mountedTurns()
          .filter((t) => t.role === 'user')
          .map((t) => t.id),
      ),
    };
  }
  document.addEventListener(
    'keydown',
    (event) => {
      if (
        event.key === 'Enter' &&
        !event.shiftKey &&
        !event.isComposing &&
        event.target instanceof Element &&
        event.target.closest(composer)
      )
        markSend();
    },
    { capture: true, signal },
  );
  let stopped = false;
  document.addEventListener(
    'click',
    (event) => {
      if (!(event.target instanceof Element)) return;
      if (event.target.closest(sendButton)) markSend();
      if (event.target.closest(stopButton)) stopped = true;
    },
    { capture: true, signal },
  );

  function remember(key: string, at: string) {
    cache.set(key, at);
    void storage.local.set({ [key]: at }).catch(() => {});
  }

  function sync(nextPath: string | null, turns: ChatTurn[], show: boolean) {
    if (path !== nextPath || enabled !== show) {
      cache = new Map();
      generating.clear();
      stopped = false;
      if (!show || (pending?.path && pending.path !== nextPath)) pending = undefined;
    }
    path = nextPath;
    enabled = show;

    const keep = new Set<HTMLElement>();
    const missing: string[] = [];
    if (enabled && path) {
      const lastUser = turns.findLast((t) => t.role === 'user');
      if (pending && Date.now() - Date.parse(pending.at) > 60_000) pending = undefined;
      if (
        pending &&
        lastUser &&
        !pending.before.has(lastUser.id) &&
        lastUser.text === pending.prompt &&
        (pending.path === path ||
          (pending.path === null && turns.find((turn) => turn.role === 'user') === lastUser))
      ) {
        remember(localKey(site, path, lastUser), pending.at);
        pending = undefined;
      }

      const stillGenerating = new Set<string>();
      for (const turn of turns) {
        if (turn.role === 'assistant' && turn.streaming) {
          stillGenerating.add(turn.id);
          continue;
        }
        const key = localKey(site, path, turn);
        if (generating.has(turn.id) && !stopped) remember(key, new Date().toISOString());
        const native = siteTurnTime(turn);
        if (!native && !cache.has(key)) {
          cache.set(key, null);
          missing.push(key);
        }
        const stamp = native ?? cache.get(key);
        if (!stamp) continue;
        keep.add(turn.el);
        let label = labels.get(turn.el);
        if (!label) {
          const host = surface('message');
          const time = document.createElement('time');
          host.root.append(time);
          label = { el: host.el, time };
          labels.set(turn.el, label);
        }
        if (turn.el.nextElementSibling !== label.el) turn.el.after(label.el);
        const time = label.time;
        const source = native
          ? uiText(name + ' message time', name + ' 消息时间')
          : turn.role === 'user'
            ? uiText('Send time recorded on this device', '本机记录的发送时间')
            : uiText('Response completion recorded on this device', '本机记录的回答完成时间');
        if (time.dateTime !== stamp || time.dataset.source !== source) {
          time.className = 'message-time ' + turn.role;
          time.dateTime = stamp;
          time.dataset.source = source;
          time.textContent = formatter.format(new Date(stamp));
          time.title = source + ' · ' + new Date(stamp).toLocaleString();
          time.setAttribute('aria-label', time.title);
        }
      }
      generating.clear();
      for (const id of stillGenerating) generating.add(id);
      if (!generating.size) stopped = false;
    }
    for (const [el, label] of labels) {
      if (!keep.has(el)) {
        label.el.remove();
        labels.delete(el);
      }
    }
    if (missing.length) {
      const initialCache = cache;
      void storage.local
        .get(missing)
        .then((stored) => {
          if (signal.aborted || cache !== initialCache) return;
          let changed = false;
          for (const key of missing) {
            const stamp = typeof stored[key] === 'string' && parseTime(stored[key]);
            if (stamp && !cache.get(key)) {
              cache.set(key, stamp);
              changed = true;
            }
          }
          if (changed) refresh();
        })
        .catch(() => {});
    }
  }

  const changed = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (!enabled || area !== 'local') return;
    let dirty = false;
    for (const [key, change] of Object.entries(changes)) {
      if (!cache.has(key)) continue;
      const value = typeof change.newValue === 'string' ? parseTime(change.newValue) : null;
      if (cache.get(key) === value) continue;
      cache.set(key, value);
      dirty = true;
    }
    if (dirty) refresh();
  };
  storage.onChanged.addListener(changed);
  signal.addEventListener('abort', () => {
    try {
      storage.onChanged.removeListener(changed);
    } catch {
      /* Extension context invalidated after reload. */
    }
    for (const label of labels.values()) label.el.remove();
  });
  return sync;
}
