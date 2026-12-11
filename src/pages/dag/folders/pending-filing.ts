import { hashString, type Scope } from '../account';
import { request } from '../bridge';
import type { FolderChange } from '../folders';
import type { FolderData } from '../folder-types';
import {
  composerText,
  currentId,
  currentRef,
  editor,
  firstPromptTitle,
  nativeChats,
  newChat,
  newSelector,
  openNew,
  pageNativeTitle,
  questionSelector,
  questionText,
  sendSelector,
  sideSelector,
} from '../gemini';
import { uiText } from '../locale';
import { notice } from '../ui';

export interface PendingFiling {
  scope: string;
  folder: string;
  from: string;
  fromTitle?: string;
  known?: string[];
  sent: boolean;
  prompt?: string;
  created: number;
}

const normalizePrompt = (text: string) =>
  text
    .replace(/\u200b/g, '')
    .trim()
    .replace(/\s+/g, ' ');

export function createPendingFilingController(opts: {
  getScope: () => Scope;
  getContextId: () => string;
  ensureCurrent: (id: string) => void;
  getState: () => FolderData;
  mutate: (change: FolderChange, id: string) => Promise<void>;
  signal: AbortSignal;
}) {
  const { getScope, getContextId, ensureCurrent, getState, mutate, signal } = opts;
  let pending: PendingFiling | null = null;
  let pendingRevision = 0;
  let busy = false;
  let firstPending = true;
  let lastComposerText = '';

  function setPending(value: PendingFiling | null) {
    pendingRevision++;
    pending = value;
    return request('pending', { value });
  }

  async function begin(folderId: string) {
    const id = getContextId();
    if (!document.querySelector(newSelector))
      throw new Error(uiText('Expand the Gemini sidebar first', '请先展开 Gemini 侧栏'));
    const known = [...nativeChats(getScope().route).keys()];
    lastComposerText = '';
    await setPending({
      scope: id,
      folder: folderId,
      from: currentId() ?? '',
      fromTitle: pageNativeTitle() || undefined,
      known,
      sent: false,
      created: Date.now(),
    });
    ensureCurrent(id);
    openNew();
    const folderName = getState().folders.find((f) => f.id === folderId)?.name ?? '';
    notice(
      uiText(
        `The next new chat will be added to “${folderName}”`,
        `下一段新对话会加入「${folderName}」`,
      ),
    );
  }

  function markSend(allowEmpty = false) {
    if (!pending || pending.scope !== getContextId() || !newChat()) return;
    const live = normalizePrompt(composerText(editor()));
    const value = live || lastComposerText;
    if (value) {
      lastComposerText = '';
      void setPending({ ...pending, sent: true, prompt: hashString(value) });
    } else if (allowEmpty && !pending.sent) {
      void setPending({ ...pending, sent: true });
    }
  }

  document.addEventListener(
    'input',
    (e) => {
      if (!pending || pending.sent || !newChat()) return;
      const ed = editor();
      if (!ed || !ed.contains(e.target as Node)) return;
      const value = normalizePrompt(composerText(ed));
      if (value) lastComposerText = value;
    },
    { capture: true, signal },
  );

  window.addEventListener(
    'pointerdown',
    (e) => {
      const el = e.target;
      if (!(el instanceof Element)) return;
      const sendBtn = el.closest<HTMLButtonElement>(sendSelector);
      if (sendBtn && !sendBtn.disabled && sendBtn.getAttribute('aria-disabled') !== 'true') {
        markSend(true);
      }
    },
    { capture: true, signal },
  );

  window.addEventListener(
    'click',
    (e) => {
      const el = e.target;
      if (!(el instanceof Element)) return;
      const sendBtn = el.closest<HTMLButtonElement>(sendSelector);
      if (sendBtn) {
        if (!sendBtn.disabled && sendBtn.getAttribute('aria-disabled') !== 'true') markSend(true);
        return;
      }
      if (e.isTrusted && el.closest(sideSelector) && pending) {
        const navLink = el.closest<HTMLAnchorElement>('a[href]');
        if (
          navLink &&
          !navLink.matches(newSelector) &&
          !navLink.closest('[data-test-id="new-chat-button"]')
        ) {
          lastComposerText = '';
          void setPending(null);
        }
      }
    },
    { capture: true, signal },
  );

  window.addEventListener(
    'keydown',
    (e) => {
      if (
        e.key === 'Enter' &&
        !e.shiftKey &&
        !e.isComposing &&
        e.keyCode !== 229 &&
        editor()?.contains(e.target as Node)
      )
        markSend();
    },
    { capture: true, signal },
  );

  window.addEventListener(
    'submit',
    (e) => {
      if (e.target instanceof Element && e.target.contains(editor() ?? null)) markSend(true);
    },
    { capture: true, signal },
  );

  function reconcile() {
    if (firstPending) {
      firstPending = false;
      const rev = pendingRevision;
      void request<PendingFiling | null>('pending')
        .then((val) => {
          if (rev !== pendingRevision || signal.aborted) return;
          pending = val;
          reconcile();
        })
        .catch(() => {});
    }
    if (!pending || busy || pending.scope !== getContextId() || !pending.sent) return;
    const ref = currentRef(getScope().route, pending.fromTitle);
    if (!ref || ref.conversationId === pending.from) return;
    if (pending.known?.includes(ref.conversationId)) return;
    const first = document.querySelector<HTMLElement>(questionSelector);
    if (!first) return;
    const normalizedFirst = normalizePrompt(questionText(first));
    if (pending.prompt && hashString(normalizedFirst) !== pending.prompt) return;
    const promptLine = firstPromptTitle();
    const normalizedTitle = normalizePrompt(ref.title);
    const provisional =
      Boolean(ref.provisionalTitle) ||
      (Boolean(promptLine) && normalizedTitle === normalizePrompt(promptLine)) ||
      (Boolean(normalizedFirst) && normalizedTitle === normalizedFirst);
    const filedRef = provisional ? { ...ref, provisionalTitle: true } : ref;
    busy = true;
    const item = pending;
    const folderName = getState().folders.find((f) => f.id === item.folder)?.name ?? '';
    void mutate({ type: 'place', folder: item.folder, ref: filedRef }, item.scope)
      .then(() => {
        if (folderName) notice(uiText(`Added to “${folderName}”`, `已加入「${folderName}」`));
        if (pending === item) return setPending(null);
      })
      .catch((e) => {
        notice(String(e));
        if (pending === item) void setPending(null);
      })
      .finally(() => {
        busy = false;
      });
  }

  return { begin, reconcile };
}
