import { request } from './bridge';
import type { Draft } from './draft-store';
import {
  chatPage,
  currentId,
  editor,
  questionSelector,
  sendSelector,
  composerText,
  questionText,
} from './gemini';
import { notice } from './ui';
export function watchDrafts(account: () => string | null, signal: AbortSignal) {
  const writer = crypto.randomUUID();
  let bound: HTMLElement | undefined,
    key = '',
    edited = false,
    last: Draft | undefined,
    timer = 0,
    saving = false,
    restore = false;
  let sending: { key: string; before: Set<Element>; draft: Draft } | undefined;
  const scope = () => {
    const a = account();
    return a && chatPage() ? a + ':draft:' + (currentId() || 'new') : '';
  };
  function write(k: string, d: Draft) {
    return request('draft', { key: k, value: d });
  }
  function flush() {
    clearTimeout(timer);
    if (saving && last && key) {
      saving = false;
      void write(key, last).catch(() => notice('草稿暂未保存'));
    }
  }
  function mark() {
    if (!bound || !key || key !== scope() || restore) return;
    edited = true;
    const value = composerText(bound);
    if (!value && sending?.key === key) return;
    last = { text: value, at: performance.timeOrigin + performance.now(), writer };
    const first = !saving;
    saving = true;
    clearTimeout(timer);
    // Persist the first keystroke immediately; drain subsequent edits on hide or after a brief pause.
    if (first) void write(key, last).catch(() => notice('草稿暂未保存'));
    timer = window.setTimeout(flush, 160);
  }
  function attempt() {
    if (!bound || !key || scope() !== key || !composerText(bound)) return;
    flush();
    const value = composerText(bound);
    if (!last || last.text !== value) {
      last = { text: value, at: performance.timeOrigin + performance.now(), writer };
      void write(key, last);
    }
    sending = { key, before: new Set(document.querySelectorAll(questionSelector)), draft: last };
  }
  function confirm() {
    if (!sending) return;
    const pending = sending,
      k = scope();
    if (
      !k ||
      (!pending.key.endsWith(':draft:new') && pending.key !== k) ||
      k.split(':draft:')[0] !== pending.key.split(':draft:')[0]
    ) {
      sending = undefined;
      return;
    }
    const norm = (t: string) => t.replace(/\s+/g, ' ').trim();
    const added = [...document.querySelectorAll<HTMLElement>(questionSelector)].some(
      (e) => !pending.before.has(e) && norm(questionText(e)) === norm(pending.draft.text),
    );
    if (!added || composerText(editor()) === pending.draft.text) return;
    sending = undefined;
    if (
      key === pending.key &&
      last?.at === pending.draft.at &&
      last?.writer === pending.draft.writer
    ) {
      saving = false;
      clearTimeout(timer);
    }
    void request('draft', {
      key: pending.key,
      expected: pending.draft,
      value: { ...pending.draft, text: '', at: performance.timeOrigin + performance.now() },
    }).catch(() => {});
  }
  function sync() {
    confirm();
    const next = editor(),
      nextKey = scope();
    if (next === bound && key === nextKey) return;
    flush();
    bound = next;
    key = nextKey;
    edited = false;
    last = undefined;
    if (!next || !nextKey || composerText(next)) return;
    void chrome.storage.local.get(nextKey).then((values) => {
      const saved = values[nextKey] as Draft | undefined;
      if (
        !saved?.text ||
        signal.aborted ||
        next !== bound ||
        key !== scope() ||
        key !== nextKey ||
        edited ||
        composerText(next) ||
        sending?.key === key
      )
        return;
      restore = true;
      try {
        if (next instanceof HTMLTextAreaElement) {
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
            next,
            saved.text,
          );
        } else {
          const lines = saved.text.split('\n').map((t) => {
            const p = document.createElement('p');
            if (t) p.textContent = t;
            else p.append(document.createElement('br'));
            return p;
          });
          next.replaceChildren(...lines);
        }
        next.dispatchEvent(
          new InputEvent('input', { bubbles: true, inputType: 'insertText', data: saved.text }),
        );
        last = saved;
      } finally {
        restore = false;
      }
      notice('已恢复未发送的草稿');
    });
  }
  document.addEventListener(
    'input',
    (e) => {
      if (editor()?.contains(e.target as Node)) {
        sync();
        mark();
      }
    },
    { capture: true, signal },
  );
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && bound?.contains(e.target as Node))
        attempt();
    },
    { capture: true, signal },
  );
  document.addEventListener(
    'click',
    (e) => {
      if (e.target instanceof Element && e.target.closest(sendSelector)) attempt();
    },
    { capture: true, signal },
  );
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) flush();
    },
    { signal },
  );
  window.addEventListener('pagehide', flush, { signal });
  signal.addEventListener('abort', flush);
  return sync;
}
