import { uiText } from './locale';
import { request } from './bridge';
import {
  composerText,
  editor,
  parseTime,
  questionSelector,
  questionText,
  sendSelector,
  stopSelector,
  turns,
  turnTime,
  type Turn,
} from './gemini';
import {
  historyPage,
  historyRead,
  historyReply,
  maxHistoryRows,
  responseId,
  validTurnTime,
} from './history-data';
import { node, surface } from './ui';

export function messageTools(account: () => string | null, signal: AbortSignal) {
  const labels = new Map<HTMLElement, { host: HTMLElement; time: HTMLTimeElement }>();
  const localTimes = new Map<string, string>();
  const serverTimes = new Map<string, number>();
  const format = new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  let key = '',
    enabled = false,
    mounted: Turn[] = [],
    stopButton: HTMLElement | undefined,
    generating = false,
    stopped = false;
  const storageKey = () => (account() ?? '') + ':time:' + location.pathname;
  let pending:
    | { account: string | null; path: string; at: string; prompt: string; before: Set<Element> }
    | undefined;
  function mark(composer: HTMLElement | undefined) {
    const prompt = composerText(composer).trim().replace(/\s+/g, ' ');
    if (prompt)
      pending = {
        account: account(),
        path: location.pathname,
        at: new Date().toISOString(),
        prompt,
        before: new Set(document.querySelectorAll(questionSelector)),
      };
  }
  document.addEventListener(
    'click',
    (e) => {
      if (!(e.target instanceof Element)) return;
      if (e.target.closest(stopSelector)) stopped = true;
      else if (enabled && e.target.closest(sendSelector)) mark(editor());
    },
    { capture: true, signal },
  );
  document.addEventListener(
    'keydown',
    (e) => {
      if (!enabled || e.key !== 'Enter' || e.isComposing || e.shiftKey) return;
      const composer = editor();
      if (composer?.contains(e.target as Node)) mark(composer);
    },
    { capture: true, signal },
  );
  function draw() {
    const keep = new Set<HTMLElement>();
    if (enabled && key === storageKey())
      for (const t of mounted) {
        if (!t.el.isConnected) continue;
        const serverId =
          t.role === 'user' &&
          responseId(t.el.closest('.conversation-container[id]')?.id || t.id.slice(2));
        const historyTime = serverId ? serverTimes.get(serverId) : undefined;
        const at =
          t.time ?? (historyTime ? new Date(historyTime).toISOString() : localTimes.get(t.id));
        if (!at) continue;
        const source = t.time
          ? uiText('Gemini message time', 'Gemini 消息时间')
          : historyTime
            ? uiText('Turn created in Gemini', 'Gemini 轮次创建时间')
            : t.role === 'user'
              ? uiText('Send time recorded on this device', '本机记录的发送时间')
              : uiText('Response completion recorded on this device', '本机记录的回答完成时间');
        keep.add(t.el);
        let label = labels.get(t.el);
        if (!label) {
          const s = surface('message'),
            time = node('time', 'message-time ' + t.role);
          s.root.append(time);
          label = { host: s.el, time };
          labels.set(t.el, label);
        }
        if (t.el.nextElementSibling !== label.host) t.el.after(label.host);
        if (label.time.dateTime !== at || label.time.dataset.source !== source) {
          label.time.dateTime = at;
          label.time.dataset.source = source;
          label.time.textContent = format.format(new Date(at));
          label.time.title = source + ' · ' + new Date(at).toLocaleString();
          label.time.setAttribute('aria-label', label.time.title);
        }
      }
    for (const [el, label] of labels)
      if (!keep.has(el)) {
        label.host.remove();
        labels.delete(el);
      }
  }
  window.addEventListener(
    historyReply,
    (e) => {
      if (
        !enabled ||
        key !== storageKey() ||
        !(e instanceof CustomEvent) ||
        typeof e.detail !== 'string' ||
        e.detail.length > maxHistoryRows * 100
      )
        return;
      let data;
      try {
        data = JSON.parse(e.detail);
      } catch {
        return;
      }
      const page = historyPage(location.pathname);
      if (
        !page ||
        data?.page !== page ||
        !Array.isArray(data.rows) ||
        data.rows.length > maxHistoryRows
      )
        return;
      for (const row of data.rows) {
        if (!Array.isArray(row) || typeof row[0] !== 'string' || !validTurnTime(row[1])) continue;
        const id = responseId(row[0]);
        if (id) serverTimes.set(id, row[1]);
      }
      draw();
    },
    { signal },
  );
  signal.addEventListener('abort', () => {
    labels.forEach((label) => label.host.remove());
    labels.clear();
  });
  function save(id: string, at: string) {
    localTimes.set(id, at);
    void request('time', { key, id, date: at }).catch(() => {});
  }
  function visible(el: HTMLElement) {
    return !el.closest('[hidden],[aria-hidden="true"]') && el.getBoundingClientRect().width > 0;
  }
  return (update: Turn[] | HTMLElement, show: boolean, notify: boolean) => {
    if (!show && !notify) stopButton = undefined;
    else if (!stopButton?.isConnected || !stopButton.matches(stopSelector) || !visible(stopButton))
      stopButton = [...document.querySelectorAll<HTMLElement>(stopSelector)].find(visible);
    const active = !!stopButton;
    // Streaming can replace a nested response container many times. Only a new native
    // timestamp or a generation transition needs a fresh view of the mounted messages.
    if (!Array.isArray(update)) {
      const response = update;
      const answer = show && mounted.findLast((t) => t.el.contains(response));
      if (active === generating && (!answer || answer.time === turnTime(answer.el))) return;
      update = turns();
    }
    const next = storageKey(),
      changed = next !== key;
    const hydrate = show && (changed || !enabled);
    enabled = show;
    mounted = update;
    if (changed) {
      key = next;
      serverTimes.clear();
      localTimes.clear();
      generating = false;
      stopped = false;
    }
    if (hydrate) {
      window.dispatchEvent(new Event(historyRead));
      if (account())
        void chrome.storage.local.get(next).then((v) => {
          if (signal.aborted || key !== next || storageKey() !== next || !enabled) return;
          for (const [id, value] of Object.entries(v[next] ?? {})) {
            const at = typeof value === 'string' && parseTime(value);
            if (at && !localTimes.has(id)) localTimes.set(id, at);
          }
          // The page may have remounted or the user may have toggled the setting during the read.
          draw();
        });
    }
    if (!show && !notify) {
      pending = undefined;
      generating = stopped = false;
      if (labels.size) draw();
      return;
    }
    if (pending) {
      const same =
        pending.account === account() &&
        (pending.path === location.pathname || /^\/(?:u\/\d+\/)?app\/?$/.test(pending.path));
      if (!show || !same || Date.now() - Date.parse(pending.at) >= 300000) pending = undefined;
      else {
        const before = pending.before;
        const q = mounted.findLast((t) => t.role === 'user' && !before.has(t.el));
        if (q && questionText(q.el).replace(/\s+/g, ' ') === pending.prompt) {
          if (account()) save(q.id, pending.at);
          pending = undefined;
        }
      }
    }
    if (generating && !active && !changed) {
      const answer = mounted.findLast((t) => t.role === 'assistant');
      if (answer && !stopped) {
        if (show && account()) save(answer.id, new Date().toISOString());
        if (notify && document.hidden) void request('complete').catch(() => {});
      }
      stopped = false;
    }
    generating = active;
    draw();
  };
}
