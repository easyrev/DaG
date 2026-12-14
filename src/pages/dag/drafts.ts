import { uiText } from './locale';
import { draftRecovery } from './draft-recovery';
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
const HOST_RESET_WINDOW_MS = 1000;
const SEND_CONFIRM_TIMEOUT_MS = 6000;
const SLOT_PREFIX = 'dag:draft-slot:';
const STREAM_SEND_EVENT = 'dag-stream-send';

const norm = (t: string) => t.replace(/\s+/g, ' ').trim();
const hasEmbeddedContent = (target: HTMLElement) =>
  Boolean(target.querySelector('[contenteditable="false"],img'));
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
  cleared: boolean;
  quarantined: boolean;
  streamStarted: boolean;
  destination?: string;
  knownChats: Set<string | null>;
  timeoutId: number;
}

function replaceComposerText(target: HTMLElement, text: string) {
  if (target instanceof HTMLTextAreaElement) {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
      target,
      text,
    );
  } else {
    const lines = text.split('\n').map((line) => {
      const p = document.createElement('p');
      if (line) p.textContent = line;
      else p.append(document.createElement('br'));
      return p;
    });
    target.replaceChildren(...lines);
  }
  target.dispatchEvent(
    new InputEvent('input', {
      bubbles: true,
      inputType: text ? 'insertText' : 'deleteContentBackward',
      data: text || null,
    }),
  );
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
  let carried: { key: string; text: string } | undefined;
  let recent: { key: string; sent: Draft; until: number; shown: boolean } | undefined;
  let retryResetUntil = 0;
  let navigatingUntil = 0;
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
  const recovery = draftRecovery(account, signal, putBack);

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

  function forgetCopy(sub: PendingSubmission) {
    void request('draft', { op: 'forget', key: sub.key, expected: sub.draft }).catch(() => {});
  }

  function finishPending(sub: PendingSubmission, announce: boolean) {
    confirmSubmission(sub);
    if (!submissions.has(sub.id)) return;
    // Enter may be consumed by a suggestion menu without ever sending the draft.
    if (
      !sub.shown &&
      !sub.cleared &&
      !sub.streamStarted &&
      key === sub.key &&
      scope() === sub.key &&
      bound?.isConnected &&
      composerText(bound) === sub.draft.text
    ) {
      forgetCopy(sub);
    } else {
      quarantineSubmission(sub, announce);
    }
    removeSubmission(sub);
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
    const done = request<{ slot?: string; backedUp: boolean }>('draft', {
      op: 'quarantine',
      key: sub.key,
      hint: slotHint(sub.key),
      expected: sub.draft,
      value: { text: '', at: now(), writer },
    })
      .then(({ slot, backedUp }) => {
        rememberSlotHint(sub.account, slot);
        if (
          !signal.aborted &&
          announceIfUnconfirmed &&
          !sub.shown &&
          backedUp &&
          account() === sub.account
        ) {
          notice(uiText('Send unconfirmed. A copy was saved.', '发送未确认，已保留副本'), {
            label: uiText('View copy', '查看副本'),
            run: () => account() === sub.account && recovery.open(),
          });
        }
      })
      .catch(() => {
        if (!signal.aborted) notice(uiText('Could not update the draft', '草稿暂未更新'));
      });
    if (sub.isNew) {
      promotion = { key: sub.key, done };
      void done.finally(() => {
        if (promotion?.done === done) promotion = undefined;
      });
    }
  }

  function mark(currentKey = scope()) {
    if (!bound || !key || key !== currentKey || restore) return;
    const value = composerText(bound);
    if (last?.text === value) return;
    if (!value && hasActiveSubmissionForKey(key, last)) return;
    selectionOnly = false;
    edited = true;
    carried = undefined;
    retryResetUntil = 0;
    navigatingUntil = 0;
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
    if (composing || restore) return;
    sync();
    const target = bound ?? editor();
    const k = scope();
    if (!target || !k || k !== key) return;
    const value = composerText(target);
    if (!norm(value)) return;
    restoreToken++;
    needsRestore = restoring = false;
    retryResetUntil = 0;
    carried = undefined;
    pendingSelection = undefined;
    recent = undefined;
    flush();
    for (const existing of submissions.values()) {
      if (
        existing.key === key &&
        !existing.cleared &&
        !existing.quarantined &&
        existing.draft.text === value
      ) {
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
      void write(key, snapshot).catch(() =>
        notice(uiText('Draft could not be saved', '草稿暂未保存')),
      );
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
      cleared: false,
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
        finishPending(activeSub, true);
      }, SEND_CONFIRM_TIMEOUT_MS),
    };
    submissions.set(id, sub);
    void request('draft', { op: 'remember', key, expected: snapshot }).catch(() =>
      notice(uiText('Could not save the message awaiting confirmation', '待确认的消息暂未保存')),
    );
  }

  function noteReset(pending: PendingSubmission) {
    pending.cleared = true;
    // A second message may have exactly the same text. Give it a fresh revision.
    if (
      key === pending.key &&
      last?.at === pending.draft.at &&
      last.writer === pending.draft.writer
    )
      last = undefined;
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
      const current = editor();
      const text = composerText(current);
      if (current && !text) noteReset(pending);
      const editorCleared = pending.cleared || text !== pending.draft.text;
      if (!pending.shown && !editorCleared) return;
      if (!pending.shown) {
        // The new thread URL can arrive before its first question bubble.
        recent = {
          key: k,
          sent: pending.draft,
          until: performance.now() + SEND_CONFIRM_TIMEOUT_MS,
          shown: false,
        };
      }
      const questions = [...document.querySelectorAll<HTMLElement>(questionSelector)].filter(
        (e) => !e.parentElement?.closest(questionSelector),
      );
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
      if ((!added && !streamConfirmedNewChat) || (pending.isNew && questions.length !== 1)) return;
    }
    recent = {
      key: k,
      sent: pending.draft,
      until: performance.now() + SEND_CONFIRM_TIMEOUT_MS,
      shown: true,
    };
    if (!pending.shown) {
      pending.shown = true;
      forgetCopy(pending);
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
      const done = request<{ slot?: string; moved?: Draft }>('draft', {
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
          rememberSlotHint(pending.account, res.slot);
          if (signal.aborted || edited || key !== k || !bound || key !== scope()) return;
          const text = composerText(bound);
          if (res.moved && text === res.moved.text) {
            last = res.moved;
            needsRestore = false;
          } else if (!text && !restoring) {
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

  function display(target: HTMLElement, draft?: Draft) {
    restore = true;
    try {
      const text = draft?.text ?? '';
      replaceComposerText(target, text);
      last = draft;
      const selection: [number, number] = draft?.selection ?? [text.length, text.length];
      if (target instanceof HTMLTextAreaElement || document.activeElement === target) {
        applySelection(target, selection, text.length);
        pendingSelection = undefined;
      } else {
        pendingSelection = text ? selection : undefined;
      }
    } finally {
      restore = false;
    }
  }

  function putBack(copy: Draft) {
    if (signal.aborted || !copy.text) return false;
    sync();
    const target = bound;
    const current = key;
    if (
      !target ||
      !current ||
      composing ||
      restoring ||
      needsRestore ||
      hasActiveSubmissionForKey(current) ||
      composerText(target) ||
      hasEmbeddedContent(target)
    )
      return false;

    const end = copy.text.length;
    const draft: Draft = { text: copy.text, at: now(), writer, selection: [end, end] };
    flush();
    display(target, draft);
    edited = true;
    retryResetUntil = 0;
    void write(current, draft).catch(() =>
      notice(uiText('Draft could not be saved', '草稿暂未保存')),
    );
    // The modal makes the editor inert until its click handler closes the dialog.
    queueMicrotask(() => {
      if (
        !signal.aborted &&
        target === bound &&
        target.isConnected &&
        current === scope() &&
        last === draft &&
        composerText(target) === draft.text
      ) {
        target.focus({ preventScroll: true });
        if (document.activeElement === target) applySelection(target, draft.selection, end);
      }
    });
    return true;
  }

  async function beginRestore(target: HTMLElement, targetKey: string, retry = false) {
    needsRestore = false;
    restoring = true;
    const token = ++restoreToken;
    const previous = carried;
    try {
      // Let Gemini finish switching a reused editor. Replace only an unchanged
      // draft whose text is safely stored under the previous conversation.
      if (previous) {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        if (signal.aborted || token !== restoreToken || edited || scope() !== targetKey) return;
        if (composerText(target) && (await read(previous.key))?.text !== previous.text) return;
      }
      const saved = await read(targetKey);
      if (
        signal.aborted ||
        token !== restoreToken ||
        target !== bound ||
        !target.isConnected ||
        key !== scope() ||
        key !== targetKey ||
        edited ||
        hasActiveSubmissionForKey(key)
      )
        return;
      if (composing) {
        needsRestore = true;
        return;
      }
      const text = composerText(target);
      carried = undefined;
      if ((text && text !== previous?.text) || hasEmbeddedContent(target)) {
        needsRestore = true;
        return;
      }
      if (!saved?.text && !text) return;
      display(target, saved);
      // A second host initialization can wipe the restored DOM. Retry once,
      // during initial hydration only, and yield immediately to real edits.
      if (!retry && saved?.text) retryResetUntil = performance.now() + HOST_RESET_WINDOW_MS;
    } catch {
      // Keep the editor intact on a failed read.
    } finally {
      if (token === restoreToken) restoring = false;
    }
  }

  // Gemini can reset the composer again or replay the submitted text after
  // the user has started the next message. Never undo actual input or IME.
  function repairAfterSend(target: HTMLElement) {
    if (!recent || composing || restoring || restore || !target.isConnected) return;
    const { sent, shown } = recent;
    const text = composerText(target);
    if (text === (last?.text ?? '') || (text && text !== sent.text)) return;
    if (last?.at === sent.at && last.writer === sent.writer) return;
    if (!shown && !last?.text) return;
    if (hasEmbeddedContent(target)) return;
    recent = undefined;
    display(target, last);
  }

  function sync(next = editor(), userInput = false) {
    recovery.sync();
    const nextKey = scope();
    const sending = key !== nextKey && hasActiveSubmissionForKey(key);
    // The observer handles newly rendered turns. Don't scan the transcript
    // synchronously on every keystroke of a follow-up while a send is pending.
    if (!userInput || key !== nextKey || next !== bound) {
      for (const sub of submissions.values()) confirmSubmission(sub);
    } else if (submissions.size && next && !composerText(next)) {
      for (const sub of submissions.values()) if (sub.key === key) noteReset(sub);
    }
    if (recent && (recent.key !== nextKey || recent.until <= performance.now())) recent = undefined;
    if (next !== bound || key !== nextKey) {
      flush();
      const previous = last?.text ? { key, text: last.text } : carried;
      carried =
        next &&
        next === bound &&
        previous &&
        nextKey &&
        !sending &&
        !composing &&
        key.split(':draft:')[0] === nextKey.split(':draft:')[0] &&
        composerText(next) === previous.text &&
        !hasEmbeddedContent(next)
          ? previous
          : undefined;
      bound = next;
      key = nextKey;
      edited = false;
      composing = false;
      compositionStart = undefined;
      last = undefined;
      pendingSelection = undefined;
      restoreToken++;
      restoring = false;
      retryResetUntil = 0;
      navigatingUntil = 0;
      needsRestore = Boolean(next && nextKey);
    }
    if (bound && recent && !userInput) repairAfterSend(bound);
    if (carried && bound && !composerText(bound)) {
      // The host reset the old editor before the next frame. No swap is needed.
      carried = undefined;
      needsRestore = true;
    }
    const retry = retryResetUntil > performance.now();
    if (
      (needsRestore || retry) &&
      bound &&
      key &&
      !edited &&
      !composing &&
      !hasActiveSubmissionForKey(key) &&
      (carried || (!composerText(bound) && !hasEmbeddedContent(bound)))
    ) {
      retryResetUntil = 0;
      void beginRestore(bound, key, retry);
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
      const target = editor();
      if (!target?.contains(e.target as Node)) return;
      sync(target, true);
      compositionStart = composerText(bound);
      composing = true;
    },
    { capture: true, signal },
  );
  document.addEventListener(
    'compositionend',
    (e) => {
      const target = editor();
      if (!target?.contains(e.target as Node)) return;
      const originalKey = key;
      const originalEditor = bound;
      const original = compositionStart;
      composing = false;
      compositionStart = undefined;
      sync(target, true);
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
    'beforeinput',
    (e) => {
      // A paste can replace a silent DOM reset before the next observer pass.
      if (!submissions.size || !bound?.contains(e.target as Node)) return;
      for (const sub of submissions.values()) {
        if (sub.key === key && !sub.cleared && !composerText(bound)) noteReset(sub);
      }
    },
    { capture: true, signal },
  );
  document.addEventListener(
    'input',
    (e) => {
      if (restore) return;
      const target = bound?.isConnected && bound.contains(e.target as Node) ? bound : editor();
      if (!target?.contains(e.target as Node)) return;
      const type = e instanceof InputEvent ? e.inputType : '';
      // Some hosts reset the old composer synchronously in their link handler,
      // before updating history. This is not a deletion in the outgoing chat.
      if (navigatingUntil > performance.now() && !e.isTrusted && !type && !composerText(target))
        return;
      if (type === 'insertParagraph' || type === 'insertLineBreak') {
        for (const sub of submissions.values()) {
          if (sub.key === key && !sub.shown && !sub.cleared && !sub.streamStarted) {
            forgetCopy(sub);
            removeSubmission(sub);
          }
        }
      }
      const currentKey = sync(target, Boolean(type) || e.isTrusted);
      if (composing || (e instanceof InputEvent && e.isComposing)) return;
      if (
        !type &&
        !e.isTrusted &&
        (!last || ((restoring || needsRestore) && !edited)) &&
        !composerText(bound)
      )
        return;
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
      const send = e.target.closest(sendSelector);
      if (send) {
        if (!e.target.closest(stopSelector) && !send.matches(':disabled,[aria-disabled=true]'))
          attempt();
        return;
      }
      const newChat = e.target.closest(newSelector);
      const link = e.target.closest<HTMLAnchorElement>('a[href]');
      if (
        !e.metaKey &&
        !e.ctrlKey &&
        !e.shiftKey &&
        !e.altKey &&
        link?.target !== '_blank' &&
        (newChat || (link?.origin === location.origin && extractConversationIdFromHref(link.href)))
      ) {
        flush();
        navigatingUntil = performance.now() + HOST_RESET_WINDOW_MS;
        retryResetUntil = 0;
        // Navigating away or clicking "New chat" while a new-chat send is in flight
        // immediately quarantines and rotates its slot so the next new chat opens clean.
        for (const sub of [...submissions.values()]) {
          if (sub.isNew) {
            quarantineSubmission(sub, false);
            if (newChat) {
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
  window.addEventListener(
    'pagehide',
    (event) => {
      flush();
      if (!event.persisted) {
        for (const sub of submissions.values()) finishPending(sub, false);
      }
    },
    { signal },
  );
  signal.addEventListener('abort', () => {
    for (const sub of submissions.values()) clearTimeout(sub.timeoutId);
    submissions.clear();
    flush();
  });
  return {
    sync,
    recovery,
    canSkipMutation(target: Node, record?: Pick<MutationRecord, 'addedNodes' | 'removedNodes'>) {
      // Gemini can clear the editor after mounting the sent turn, without firing input.
      if (needsRestore || !bound?.isConnected) return false;
      if (bound.contains(target)) {
        if (submissions.size)
          return Boolean(
            last?.text &&
            composerText(bound) === last.text &&
            !hasActiveSubmissionForKey(key, last),
          );
        if (recent && recent.until > performance.now()) {
          const text = composerText(bound);
          if (text !== (last?.text ?? '') && (!text || text === recent.sent.text)) return false;
        }
        return retryResetUntil <= performance.now() || Boolean(composerText(bound));
      }
      if (submissions.size) return false;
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
