import { uiText } from './locale';
import { readSelection, applySelection, sameSelection } from './draft-selection';
import { request } from './bridge';
import { extractConversationIdFromHref } from './identity';
import type { Draft } from './draft-store';
import {
  chatPage,
  currentId,
  editor,
  newSelector,
  questionSelector,
  sendSelector,
  stopSelector,
  composerText,
  questionText,
} from './gemini';
import { notice } from './ui';

const DEBOUNCE_MS = 160;
const MAX_WAIT_MS = 1500;
const SEND_CONFIRM_TIMEOUT_MS = 6000;
const SLOT_PREFIX = 'dag:draft-slot:';
const STREAM_SEND_EVENT = 'dag-stream-send';

const norm = (t: string) => t.replace(/\s+/g, ' ').trim();
const stripLeadingMentions = (t: string) =>
  norm(t.replace(/^(?:@[\w.-]+(?:\s+[\w.-]+){0,3}\s+)+/, ''));

function promptMatchesRenderedTurn(
  draftText: string,
  renderedText: string,
  streamStarted: boolean,
) {
  const expected = norm(draftText);
  const actual = norm(renderedText);
  if (!expected) return false;
  if (actual === expected) return true;
  if (!actual) return streamStarted;
  // Tolerate @mention chip extraction or attachment headers stripping leading tokens.
  const stripped = stripLeadingMentions(draftText);
  if (stripped.length >= 12 && actual === stripped) return true;
  if (
    expected.length >= 24 &&
    actual.length >= 16 &&
    (expected.endsWith(actual) || actual.endsWith(expected))
  ) {
    return true;
  }
  return false;
}

interface PendingSubmission {
  id: string;
  key: string;
  account: string;
  isNew: boolean;
  before: Set<Element>;
  draft: Draft;
  shown: boolean;
  quarantined: boolean;
  streamStarted: boolean;
  destination?: string;
  knownChats: Set<string | null>;
  timeoutId: number;
}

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

  const submissions = new Map<string, PendingSubmission>();

  const scope = () => {
    const a = account();
    return a && chatPage() ? a + ':draft:' + (currentId() || 'new') : '';
  };

  function rememberSlotHint(accountKey: string, slot: string | undefined) {
    if (!slot) return;
    try {
      sessionStorage.setItem(SLOT_PREFIX + accountKey, slot);
    } catch {
      /* The background still owns the tab slot. */
    }
  }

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
    rememberSlotHint(k.split(':draft:')[0], slot);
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

  function hasActiveSubmissionForKey(targetKey: string, draft?: Draft) {
    for (const sub of submissions.values()) {
      if (sub.key !== targetKey) continue;
      if (!draft || (sub.draft.at === draft.at && sub.draft.writer === draft.writer)) return true;
    }
    return false;
  }

  function removeSubmission(sub: PendingSubmission) {
    clearTimeout(sub.timeoutId);
    submissions.delete(sub.id);
  }

  function quarantineSubmission(sub: PendingSubmission, announceIfUnconfirmed = false) {
    if (sub.quarantined) return;
    sub.quarantined = true;
    if (key === sub.key && dirty) {
      flush(true);
    }
    if (key === sub.key && last?.at === sub.draft.at && last.writer === sub.draft.writer) {
      last = undefined;
    }
    if (sub.isNew) {
      const done = request<{ slot?: string } | undefined>('draft', {
        op: 'quarantine',
        key: sub.key,
        hint: slotHint(sub.key),
        expected: sub.draft,
        value: { text: '', at: now(), writer },
      })
        .then((res) => {
          rememberSlotHint(sub.account, res?.slot);
        })
        .catch(() => {
          void write(sub.key, { text: '', at: now(), writer }, sub.draft).catch(() => {});
        });
      promotion = { key: sub.key, done };
      void done.finally(() => {
        if (promotion?.done === done) promotion = undefined;
      });
    } else if (!sub.shown) {
      void write(sub.key, { text: '', at: now(), writer }, sub.draft).catch(() => {});
    }
    if (announceIfUnconfirmed && !sub.shown) {
      notice(
        uiText(
          'Send not confirmed — saved in “Recover unconfirmed messages”',
          '发送未确认，副本已保存在「找回待确认的消息」',
        ),
      );
    }
  }

  function mark(currentKey = scope()) {
    if (!bound || !key || key !== currentKey || restore) return;
    const value = composerText(bound);
    if (last?.text === value) return;
    if (!value && last && hasActiveSubmissionForKey(key, last)) return;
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
    for (const existing of submissions.values()) {
      if (existing.key === key && !existing.quarantined && existing.draft.text === value) {
        // Deduplicate paired send events (e.g. Enter keydown followed by form submit or button click).
        return;
      }
    }
    let snapshot: Draft | undefined = last;
    if (!snapshot || snapshot.text !== value) {
      const selection = readSelection(target);
      snapshot = selection
        ? { text: value, at: now(), writer, selection }
        : { text: value, at: now(), writer };
      last = snapshot;
      void write(key, snapshot);
    }
    for (const existing of [...submissions.values()]) {
      if (existing.key === key) {
        quarantineSubmission(existing, false);
        removeSubmission(existing);
      }
    }
    last = snapshot;
    const id = crypto.randomUUID();
    const sub: PendingSubmission = {
      id,
      key,
      account: key.split(':draft:')[0],
      isNew: key.endsWith(':draft:new'),
      shown: false,
      quarantined: false,
      streamStarted: false,
      knownChats: new Set<string | null>(
        key.endsWith(':draft:new')
          ? Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href]'), (a) =>
              a.origin === location.origin ? extractConversationIdFromHref(a.href) : null,
            )
          : [],
      ),
      before: new Set(document.querySelectorAll(questionSelector)),
      draft: snapshot,
      timeoutId: window.setTimeout(() => {
        const activeSub = submissions.get(id);
        if (!activeSub) return;
        quarantineSubmission(activeSub, !activeSub.shown);
        removeSubmission(activeSub);
      }, SEND_CONFIRM_TIMEOUT_MS),
    };
    submissions.set(id, sub);
    void request('draft', { op: 'remember', key, expected: snapshot }).catch(() =>
      notice(uiText('Could not save the message awaiting confirmation', '待确认的消息暂未保存')),
    );
  }

  function confirmSubmission(pending: PendingSubmission) {
    const k = scope();
    if (!k || k.split(':draft:')[0] !== pending.account) {
      quarantineSubmission(pending, false);
      removeSubmission(pending);
      return;
    }
    if (!pending.isNew && pending.key !== k) {
      return;
    }
    const destination = currentId();
    if (pending.isNew && destination) {
      if (
        (pending.destination && pending.destination !== destination) ||
        pending.knownChats.has(destination)
      ) {
        // User navigated into an already-known conversation instead of the new thread.
        // Quarantine the new-chat slot so future new chats start clean while keeping recovery intact.
        quarantineSubmission(pending, false);
        removeSubmission(pending);
        return;
      }
      pending.destination = destination;
    }
    if (!pending.shown || destination) {
      const questions = [...document.querySelectorAll<HTMLElement>(questionSelector)].filter(
        (e) => !e.parentElement?.closest(questionSelector),
      );
      const editorCleared = composerText(editor()) !== pending.draft.text;
      const added = questions.some(
        (e) =>
          !pending.before.has(e) &&
          promptMatchesRenderedTurn(
            pending.draft.text,
            questionText(e),
            pending.streamStarted && editorCleared && (!pending.isNew || Boolean(destination)),
          ),
      );
      const streamConfirmedNewChat =
        pending.isNew &&
        Boolean(destination) &&
        pending.streamStarted &&
        editorCleared &&
        questions.some((e) => !pending.before.has(e));
      if (
        (!added && !streamConfirmedNewChat) ||
        (pending.isNew && questions.length !== 1) ||
        (!pending.shown && !editorCleared)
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
    removeSubmission(pending);
    if (pending.isNew && !pending.quarantined) {
      pending.quarantined = true;
      flush();
      const done = request<{ slot?: string } | undefined>('draft', {
        op: 'promote',
        key: pending.key,
        hint: slotHint(pending.key),
        destination,
        expected: pending.draft,
        value: { text: '', at: now(), writer },
      });
      promotion = { key: k, done };
      void done
        .then((res) => {
          rememberSlotHint(pending.account, res?.slot);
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

  function confirmAll() {
    for (const sub of [...submissions.values()]) {
      confirmSubmission(sub);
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
          hasActiveSubmissionForKey(key)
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

  function sync(next = editor()) {
    confirmAll();
    const nextKey = scope();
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
      !hasActiveSubmissionForKey(key)
    ) {
      beginRestore(bound, key);
    }
    return nextKey;
  }

  window.addEventListener(
    STREAM_SEND_EVENT,
    () => {
      const latest = [...submissions.values()].at(-1);
      if (latest) {
        latest.streamStarted = true;
        confirmSubmission(latest);
      }
    },
    { signal },
  );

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
      if (restore) return;
      const target = bound?.isConnected && bound.contains(e.target as Node) ? bound : editor();
      if (!target?.contains(e.target as Node)) return;
      const currentKey = sync(target);
      if (composing || (e instanceof InputEvent && e.isComposing)) return;
      if ((restoring || needsRestore) && !edited && !composerText(bound)) return;
      mark(currentKey);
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
      if (!bound || !key || restore || composing || !last?.text) return;
      if (document.activeElement !== bound && !bound.contains(document.activeElement)) return;
      const selection = readSelection(bound);
      if (!selection || sameSelection(last.selection, selection)) return;
      if (composerText(bound) !== last.text || key !== scope()) return;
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
    'click',
    (e) => {
      if (!(e.target instanceof Element)) return;
      if (e.target.closest(sendSelector)) {
        attempt();
        return;
      }
      if (e.target.closest(newSelector) || e.target.closest('a[href]')) {
        // Navigating away or clicking "New chat" while a new-chat send is in flight
        // immediately quarantines and rotates its slot so the next new chat opens clean.
        for (const sub of [...submissions.values()]) {
          if (sub.isNew) {
            quarantineSubmission(sub, false);
            if (e.target.closest(newSelector)) {
              removeSubmission(sub);
              if (key === sub.key) {
                needsRestore = false;
                restoreToken++;
              }
            }
          }
        }
      }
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
  signal.addEventListener('abort', () => {
    for (const sub of submissions.values()) clearTimeout(sub.timeoutId);
    submissions.clear();
    flush();
  });
  return {
    sync,
    canSkipMutation(target: Node, record?: Pick<MutationRecord, 'addedNodes' | 'removedNodes'>) {
      // Gemini can clear the editor after mounting the sent turn, without firing input.
      if (submissions.size || needsRestore || !bound?.isConnected) return false;
      if (bound.contains(target)) return true;
      const el = target instanceof Element ? target : target.parentElement;
      if (
        (document.activeElement === bound || bound.contains(document.activeElement)) &&
        el?.closest('.send-button-container,.mic-button-container,.input-buttons-wrapper-bottom')
      ) {
        for (const n of [...(record?.addedNodes ?? []), ...(record?.removedNodes ?? [])]) {
          if (n instanceof Element && (n.matches(stopSelector) || n.querySelector(stopSelector)))
            return false;
        }
        return true;
      }
      return false;
    },
  };
}
