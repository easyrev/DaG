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
const DEBOUNCE_MS = 160;
const MAX_WAIT_MS = 1500;
const SLOT_PREFIX = 'dag:draft-slot:';
const NEW_SLOT_RE = /^new-[\w-]+$/;
const NEW_KEY_RE = /:draft:new(?:-[\w-]+)?$/;
const norm = (t: string) => t.replace(/\s+/g, ' ').trim();
const now = () => performance.timeOrigin + performance.now();
function isBlockLineEditor(el: HTMLElement) {
  return (
    el.matches('.ql-editor') &&
    el.children.length > 0 &&
    [...el.children].every((c) => c.matches('p,div'))
  );
}
function isEmptyLine(line: Element) {
  return line.childNodes.length === 1 && line.firstChild?.nodeName === 'BR';
}
function offsetWithinNode(root: Node, target: Node, targetOffset: number): number | null {
  if (root === target) {
    if (root.nodeType === Node.TEXT_NODE) return targetOffset;
    let total = 0;
    const limit = Math.min(targetOffset, root.childNodes.length);
    for (let i = 0; i < limit; i++) total += (root.childNodes[i].textContent ?? '').length;
    return total;
  }
  if (!root.contains(target)) return null;
  let total = 0;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    if (node === target) return total + targetOffset;
    total += (node.textContent ?? '').length;
  }
  if (target.nodeType === Node.ELEMENT_NODE) {
    const range = document.createRange();
    range.setStart(root, 0);
    range.setEnd(target, Math.min(targetOffset, target.childNodes.length));
    return range.toString().length;
  }
  return null;
}
function offsetInEditor(el: HTMLElement, target: Node, targetOffset: number): number | null {
  if (!el.contains(target)) return null;
  if (isBlockLineEditor(el)) {
    const lines = [...el.children];
    if (target === el) {
      let total = 0;
      const limit = Math.min(targetOffset, lines.length);
      for (let i = 0; i < limit; i++) {
        if (i > 0) total += 1;
        total += isEmptyLine(lines[i]) ? 0 : (lines[i].textContent ?? '').length;
      }
      return total;
    }
    let total = 0;
    for (let i = 0; i < lines.length; i++) {
      if (i > 0) total += 1;
      const line = lines[i];
      if (line === target || line.contains(target)) {
        if (isEmptyLine(line)) return total;
        const inner = offsetWithinNode(line, target, targetOffset);
        return inner === null ? total : total + inner;
      }
      total += isEmptyLine(line) ? 0 : (line.textContent ?? '').length;
    }
    return total;
  }
  return offsetWithinNode(el, target, targetOffset);
}
function readSelection(el: HTMLElement): [number, number] | undefined {
  if (el instanceof HTMLTextAreaElement) {
    if (document.activeElement !== el) return undefined;
    return [el.selectionStart ?? 0, el.selectionEnd ?? 0];
  }
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || !sel.anchorNode || !sel.focusNode) return undefined;
  const start = offsetInEditor(el, sel.anchorNode, sel.anchorOffset);
  const end = offsetInEditor(el, sel.focusNode, sel.focusOffset);
  if (start === null || end === null) return undefined;
  return start <= end ? [start, end] : [end, start];
}
function pointInNode(root: Node, offset: number): [Node, number] {
  let remaining = Math.max(0, offset);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let lastText: Node | null = null;
  let node: Node | null;
  while ((node = walker.nextNode())) {
    lastText = node;
    const len = (node.textContent ?? '').length;
    if (remaining <= len) return [node, remaining];
    remaining -= len;
  }
  if (lastText) return [lastText, (lastText.textContent ?? '').length];
  return [root, 0];
}
function pointInEditor(el: HTMLElement, offset: number): [Node, number] {
  let remaining = Math.max(0, offset);
  if (isBlockLineEditor(el)) {
    const lines = [...el.children];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const len = isEmptyLine(line) ? 0 : (line.textContent ?? '').length;
      if (remaining <= len || i === lines.length - 1) {
        if (isEmptyLine(line)) return [line, 0];
        return pointInNode(line, Math.min(remaining, len));
      }
      remaining -= len + 1;
    }
  }
  return pointInNode(el, remaining);
}
function applySelection(el: HTMLElement, selection: [number, number] | undefined, textLen: number) {
  if (!selection) return;
  const start = Math.max(0, Math.min(selection[0], textLen));
  const end = Math.max(start, Math.min(selection[1], textLen));
  if (el instanceof HTMLTextAreaElement) {
    el.setSelectionRange(start, end);
    return;
  }
  const sel = window.getSelection();
  if (!sel) return;
  const [startNode, startOffset] = pointInEditor(el, start);
  const [endNode, endOffset] = pointInEditor(el, end);
  const range = document.createRange();
  range.setStart(startNode, startOffset);
  range.setEnd(endNode, endOffset);
  sel.removeAllRanges();
  sel.addRange(range);
}
function sameSelection(a?: [number, number], b?: [number, number]) {
  return (a?.[0] ?? -1) === (b?.[0] ?? -1) && (a?.[1] ?? -1) === (b?.[1] ?? -1);
}
function promptMatches(rendered: string, draft: string) {
  const q = norm(rendered);
  const d = norm(draft);
  if (!q || !d) return false;
  if (q === d) return true;
  return d.length >= 24 && (q.startsWith(d.slice(0, 24)) || d.startsWith(q.slice(0, 24)));
}
export function watchDrafts(account: () => string | null, signal: AbortSignal) {
  const writer = crypto.randomUUID();
  const fallbackSlots = new Map<string, string>();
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
    | { key: string; account: string; isNew: boolean; before: Set<Element>; draft: Draft }
    | undefined;
  function getNewSlot(acct: string) {
    try {
      const saved = window.sessionStorage.getItem(SLOT_PREFIX + acct);
      if (saved && NEW_SLOT_RE.test(saved)) return saved;
      const created = 'new-' + crypto.randomUUID();
      window.sessionStorage.setItem(SLOT_PREFIX + acct, created);
      return created;
    } catch {
      let slot = fallbackSlots.get(acct);
      if (!slot) {
        slot = 'new-' + crypto.randomUUID();
        fallbackSlots.set(acct, slot);
      }
      return slot;
    }
  }
  function rotateNewSlot(acct: string) {
    fallbackSlots.delete(acct);
    try {
      window.sessionStorage.removeItem(SLOT_PREFIX + acct);
    } catch {
      // Ignore storage access errors in restricted frames.
    }
  }
  const scope = () => {
    const a = account();
    return a && chatPage() ? a + ':draft:' + (currentId() || getNewSlot(a)) : '';
  };
  function write(k: string, d: Draft) {
    return request('draft', { key: k, value: d });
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
      void write(key, last).catch(() => notice('草稿暂未保存'));
    }
  }
  function mark() {
    if (!bound || !key || key !== scope() || restore) return;
    edited = true;
    needsRestore = false;
    restoring = false;
    pendingSelection = undefined;
    const value = composerText(bound);
    if (!value && sending?.key === key) return;
    const selection = readSelection(bound);
    last = selection
      ? { text: value, at: now(), writer, selection }
      : { text: value, at: now(), writer };
    clearTimeout(timer);
    if (!active) {
      // Persist the first keystroke immediately; drain subsequent edits on pause, max-wait, or hide.
      active = true;
      dirty = false;
      void write(key, last).catch(() => notice('草稿暂未保存'));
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
    if (!value) return;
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
      isNew: NEW_KEY_RE.test(key),
      before: new Set(document.querySelectorAll(questionSelector)),
      draft: last,
    };
  }
  function confirm() {
    if (!sending) return;
    const pending = sending,
      k = scope();
    if (!k || (!pending.isNew && pending.key !== k) || k.split(':draft:')[0] !== pending.account) {
      sending = undefined;
      return;
    }
    const added = [...document.querySelectorAll<HTMLElement>(questionSelector)].some(
      (e) => !pending.before.has(e) && promptMatches(questionText(e), pending.draft.text),
    );
    if (!added || composerText(editor()) === pending.draft.text) return;
    sending = undefined;
    if (
      key === pending.key &&
      last?.at === pending.draft.at &&
      last?.writer === pending.draft.writer
    ) {
      dirty = false;
      active = false;
      clearTimers();
    }
    if (pending.isNew) rotateNewSlot(pending.account);
    void request('draft', {
      key: pending.key,
      expected: pending.draft,
      value: { text: '', at: now(), writer },
    }).catch(() => {});
  }
  function beginRestore(target: HTMLElement, targetKey: string) {
    needsRestore = false;
    restoring = true;
    const token = ++restoreToken;
    void chrome.storage.local.get(targetKey).then((values) => {
      if (token === restoreToken) restoring = false;
      const saved = values[targetKey] as Draft | undefined;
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
      if (editor()?.contains(e.target as Node)) composing = true;
    },
    { capture: true, signal },
  );
  document.addEventListener(
    'compositionend',
    (e) => {
      if (!editor()?.contains(e.target as Node)) return;
      composing = false;
      sync();
      if (!restoring && !needsRestore) mark();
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
      last = { ...last, at: now(), writer, selection };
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
    'click',
    (e) => {
      if (e.target instanceof Element && e.target.closest(sendSelector)) attempt();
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
