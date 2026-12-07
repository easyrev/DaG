import { uiText } from './locale';
import { readSelection, applySelection, sameSelection } from './draft-selection';
import { request } from './bridge';
import { extractConversationIdFromHref } from './identity';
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
const DEBOUNCE_MS = 160;
const MAX_WAIT_MS = 1500;
const SLOT_PREFIX = 'dag:draft-slot:';
const norm = (t: string) => t.replace(/\s+/g, ' ').trim();
export function watchDrafts(account: () => string | null, signal: AbortSignal) {
  const writer = crypto.randomUUID();
  let previousTime = 0;
  function now() {
    previousTime = Math.max(performance.timeOrigin + performance.now(), previousTime + 0.001);
    return previousTime;
  }
  let promotion: { key: string; done: Promise<unknown> } | undefined;
  let selectionOnly = false;
  let compositionStart: string | undefined;
  let bound: HTMLElement | undefined,
    key = '',
    edited = false,
    last: Draft | undefined,
    timer = 0,
    maxTimer = 0,
    active = false,
    dirty = false,
    restore = false,
    needsRestore = false,
    restoring = false,
    restoreToken = 0,
    composing = false,
    pointerFocusing = false,
    pendingSelection: [number, number] | undefined;
  let sending:
    | {
        key: string;
        account: string;
        isNew: boolean;
        before: Set<Element>;
        draft: Draft;
        shown: boolean;
        destination?: string;
        knownChats: Set<string | null>;
      }
    | undefined;
  const scope = () => {
    const a = account();
    return a && chatPage() ? a + ':draft:' + (currentId() || 'new') : '';
  };
  function slotHint(k: string) {
    try {
      if (!k.endsWith(':draft:new')) return undefined;
      const storageKey = SLOT_PREFIX + k.split(':draft:')[0];
      const stored = sessionStorage.getItem(storageKey);
      if (stored) return stored;
      const created = 'new-' + crypto.randomUUID();
      sessionStorage.setItem(storageKey, created);
      return created;
    } catch {
      return undefined;
    }
  }
  function write(k: string, d: Draft, expected?: Draft) {
    return request('draft', { key: k, hint: slotHint(k), value: d, expected });
  }
  async function read(k: string) {
    if (promotion?.key === k) await promotion.done;
    const { draft, slot } = await request<{ draft?: Draft; slot?: string }>('draft', {
      op: 'read',
      key: k,
      hint: slotHint(k),
    });
    if (!slot) return draft;
    try {
      sessionStorage.setItem(SLOT_PREFIX + k.split(':draft:')[0], slot);
    } catch {
      /* The background still owns the tab slot. */
    }
    return draft;
  }
  function clearTimers() {
    clearTimeout(timer);
    timer = 0;
    clearTimeout(maxTimer);
    maxTimer = 0;
  }
  function flush(keepActive = false) {
    clearTimers();
    if (!keepActive) active = false;
    if (dirty && last && key) {
      dirty = false;
      void write(key, last, selectionOnly ? last : undefined).catch(() =>
        notice(uiText('Draft could not be saved', '草稿暂未保存')),
      );
    }
  }
  function mark() {
    if (!bound || !key || key !== scope() || restore) return;
    const value = composerText(bound);
    if (last?.text === value) return;
    if (
      !value &&
      sending?.key === key &&
      last &&
      last.at === sending.draft.at &&
      last.writer === sending.draft.writer
    )
      return;
    selectionOnly = false;
    edited = true;
    needsRestore = false;
    restoring = false;
    pendingSelection = undefined;
    const selection = readSelection(bound);
    last = selection
      ? { text: value, at: now(), writer, selection }
      : { text: value, at: now(), writer };
    clearTimeout(timer);
    if (!active) {
      // Persist the first keystroke immediately; drain subsequent edits on pause, max-wait, or hide.
      active = true;
      dirty = false;
      void write(key, last).catch(() => notice(uiText('Draft could not be saved', '草稿暂未保存')));
    } else {
      dirty = true;
      if (!maxTimer) maxTimer = window.setTimeout(() => flush(true), MAX_WAIT_MS);
    }
    timer = window.setTimeout(() => flush(false), DEBOUNCE_MS);
  }
  function attempt() {
    sync();
    const target = bound ?? editor();
    const k = scope();
    if (!target || !k || k !== key) return;
    const value = composerText(target);
    if (!norm(value)) return;
    flush();
    if (!last || last.text !== value) {
      const selection = readSelection(target);
      last = selection
        ? { text: value, at: now(), writer, selection }
        : { text: value, at: now(), writer };
      void write(key, last);
    }
    sending = {
      key,
      account: key.split(':draft:')[0],
      isNew: key.endsWith(':draft:new'),
      shown: false,
      knownChats: new Set<string | null>(
        key.endsWith(':draft:new')
          ? Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href]'), (a) =>
              a.origin === location.origin ? extractConversationIdFromHref(a.href) : null,
            )
          : [],
      ),
      before: new Set(document.querySelectorAll(questionSelector)),
      draft: last,
    };
    void request('draft', { op: 'remember', key, expected: last }).catch(() =>
      notice(uiText('Could not save the message awaiting confirmation', '待确认的消息暂未保存')),
    );
  }
  function confirm() {
    if (!sending) return;
    const pending = sending,
      k = scope();
    if (!k || (!pending.isNew && pending.key !== k) || k.split(':draft:')[0] !== pending.account) {
      sending = undefined;
      return;
    }
    const destination = currentId();
    if (pending.isNew && destination) {
      if (
        (pending.destination && pending.destination !== destination) ||
        pending.knownChats.has(destination)
      ) {
        sending = undefined;
        return;
      }
      pending.destination = destination;
    }
    if (!pending.shown || destination) {
      const questions = [...document.querySelectorAll<HTMLElement>(questionSelector)].filter(
        (e) => !e.parentElement?.closest(questionSelector),
      );
      const added = questions.some(
        (e) => !pending.before.has(e) && norm(questionText(e)) === norm(pending.draft.text),
      );
      if (
        !added ||
        (pending.isNew && questions.length !== 1) ||
        (!pending.shown && composerText(editor()) === pending.draft.text)
      )
        return;
    }
    if (!pending.shown) {
      pending.shown = true;
      void request('draft', { op: 'forget', key: pending.key, expected: pending.draft }).catch(
        () => {},
      );
      flush();
      if (
        key === pending.key &&
        last?.at === pending.draft.at &&
        last.writer === pending.draft.writer
      )
        last = undefined;
      void write(pending.key, { text: '', at: now(), writer }, pending.draft).catch(() =>
        notice(uiText('Draft could not be saved', '草稿暂未保存')),
      );
    }
    if (pending.isNew && !destination) return;
    sending = undefined;
    if (pending.isNew) {
      flush();
      const done = request('draft', {
        op: 'promote',
        key: pending.key,
        hint: slotHint(pending.key),
        destination,
        expected: pending.draft,
        value: { text: '', at: now(), writer },
      });
      promotion = { key: k, done };
      void done
        .then(() => {
          if (!signal.aborted && !edited && key === k && bound && !composerText(bound)) {
            needsRestore = true;
            sync();
          }
        })
        .catch(() => notice(uiText('Draft could not be moved', '草稿暂未迁移')))
        .finally(() => {
          if (promotion?.done === done) promotion = undefined;
        });
    }
  }
  function beginRestore(target: HTMLElement, targetKey: string) {
    needsRestore = false;
    restoring = true;
    const token = ++restoreToken;
    void read(targetKey)
      .then((saved) => {
        if (token === restoreToken) restoring = false;
        if (token === restoreToken && composing) needsRestore = true;
        if (
          !saved?.text ||
          signal.aborted ||
          token !== restoreToken ||
          target !== bound ||
          key !== scope() ||
          key !== targetKey ||
          edited ||
          composing ||
          composerText(target) ||
          sending?.key === key
        )
          return;
        restore = true;
        try {
          if (target instanceof HTMLTextAreaElement) {
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
              target,
              saved.text,
            );
          } else {
            const lines = saved.text.split('\n').map((t) => {
              const p = document.createElement('p');
              if (t) p.textContent = t;
              else p.append(document.createElement('br'));
              return p;
            });
            target.replaceChildren(...lines);
          }
          target.dispatchEvent(
            new InputEvent('input', { bubbles: true, inputType: 'insertText', data: saved.text }),
          );
          if (saved.selection) {
            if (target instanceof HTMLTextAreaElement || document.activeElement === target) {
              applySelection(target, saved.selection, saved.text.length);
              pendingSelection = undefined;
            } else {
              pendingSelection = saved.selection;
            }
          }
          last = saved;
        } finally {
          restore = false;
        }
      })
      .catch(() => {
        if (token === restoreToken) restoring = false;
      });
  }
  function sync() {
    confirm();
    const next = editor(),
      nextKey = scope();
    if (next !== bound || key !== nextKey) {
      flush();
      bound = next;
      key = nextKey;
      edited = false;
      composing = false;
      compositionStart = undefined;
      last = undefined;
      pendingSelection = undefined;
      restoreToken++;
      restoring = false;
      needsRestore = Boolean(next && nextKey);
    }
    if (
      needsRestore &&
      bound &&
      key &&
      !edited &&
      !composing &&
      !composerText(bound) &&
      sending?.key !== key
    ) {
      beginRestore(bound, key);
    }
  }
  document.addEventListener(
    'compositionstart',
    (e) => {
      if (!editor()?.contains(e.target as Node)) return;
      sync();
      compositionStart = composerText(bound);
      composing = true;
    },
    { capture: true, signal },
  );
  document.addEventListener(
    'compositionend',
    (e) => {
      if (!editor()?.contains(e.target as Node)) return;
      const originalKey = key;
      const originalEditor = bound;
      const original = compositionStart;
      composing = false;
      compositionStart = undefined;
      sync();
      if (
        original !== undefined &&
        originalKey === key &&
        originalEditor === bound &&
        composerText(bound) !== original
      )
        mark();
    },
    { capture: true, signal },
  );
  document.addEventListener(
    'input',
    (e) => {
      if (restore || !editor()?.contains(e.target as Node)) return;
      sync();
      if (composing || (e instanceof InputEvent && e.isComposing)) return;
      if ((restoring || needsRestore) && !edited && !composerText(bound)) return;
      mark();
    },
    { capture: true, signal },
  );
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (bound?.contains(e.target as Node)) {
        pointerFocusing = true;
        pendingSelection = undefined;
      }
    },
    { capture: true, signal },
  );
  document.addEventListener(
    'focusin',
    (e) => {
      const wasPointer = pointerFocusing;
      pointerFocusing = false;
      if (!bound || !pendingSelection || wasPointer || !bound.contains(e.target as Node)) return;
      const sel = pendingSelection;
      pendingSelection = undefined;
      applySelection(bound, sel, composerText(bound).length);
    },
    { capture: true, signal },
  );
  document.addEventListener(
    'selectionchange',
    () => {
      if (!bound || !key || restore || composing || !last?.text || key !== scope()) return;
      if (document.activeElement !== bound && !bound.contains(document.activeElement)) return;
      const selection = readSelection(bound);
      if (!selection || sameSelection(last.selection, selection)) return;
      if (composerText(bound) !== last.text) return;
      // A caret move can update metadata only on the text revision it belongs to.
      if (!dirty) selectionOnly = true;
      last = { ...last, selection };
      dirty = true;
      clearTimeout(timer);
      timer = window.setTimeout(() => flush(false), DEBOUNCE_MS);
    },
    { signal },
  );
  // Capture on window so DaG runs before Gemini's own document capture listeners can clear the editor.
  window.addEventListener(
    'keydown',
    (e) => {
      if (
        e.key === 'Enter' &&
        !e.shiftKey &&
        !e.isComposing &&
        !composing &&
        e.keyCode !== 229 &&
        (bound ?? editor())?.contains(e.target as Node)
      )
        attempt();
    },
    { capture: true, signal },
  );
  window.addEventListener(
    'popstate',
    () => {
      sending = undefined;
    },
    { signal },
  );
  window.addEventListener(
    'click',
    (e) => {
      if (!(e.target instanceof Element)) return;
      if (e.target.closest(sendSelector)) attempt();
      else if (e.target.closest('a[href]')) sending = undefined;
    },
    { capture: true, signal },
  );
  window.addEventListener(
    'submit',
    (e) => {
      if (e.target instanceof Element && e.target.contains(bound ?? editor() ?? null)) attempt();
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
  window.addEventListener('pagehide', () => flush(), { signal });
  signal.addEventListener('abort', () => flush());
  return sync;
}
