import { uiText } from './locale';
import { hashString } from './account';
import type { ConversationReference } from './folder-types';
import { extractConversationIdFromHref } from './identity';
export const sideSelector =
  'bard-sidenav,side-navigation-v2,nav[aria-label="Main navigation"],[data-testid="sidebar"]';
export const questionSelector =
  'user-query,section[data-test-id="user-query"],[data-message-author-role="user"],article[data-author="user"]';
const answerSelector =
  'model-response,section[data-test-id="model-response"],[data-message-author-role="assistant"],article[data-author="assistant"],response-container';
export const editorSelector =
  '[data-test-id="prompt-input"][contenteditable="true"],.ql-editor[contenteditable="true"],[data-testid="chat-input"][contenteditable="true"],rich-textarea [role="textbox"][contenteditable="true"],.input-area textarea';
export const sendSelector =
  '.send-button button,.send-button-container button,[data-test-id="send-button-container"] button:has(mat-icon[fonticon="arrow_upward"]),[data-test-id="send-button"],button.send-button,button[aria-label="Send message"],button[aria-label="发送消息"],button[aria-label="发送"],button[aria-label="提交"]';
export const stopSelector =
  '[data-test-id="stop-response-button"],[data-test-id="stop-button"],button.stop,[aria-label="Stop response"],[aria-label="停止回答"]';
export const newSelector =
  '[data-test-id="new-chat-button"] a[href],a[data-test-id="new-chat-button"],button[data-test-id="new-chat-button"],a[aria-label="New chat"],a[aria-label="发起新对话"],a[aria-label="新对话"]';
export const modelSelector =
  '[data-test-id="bard-mode-menu-button"],[data-test-id="model-selector"],button.input-area-switch';
export const sharedPage = () => /^\/(?:u\/\d+\/)?share\//.test(location.pathname);
export const chatPage = () => /^\/(?:u\/\d+\/)?(?:app|gem)(?:\/|$)/.test(location.pathname);
export const newChat = () => /^\/(?:u\/\d+\/)?(?:app\/?)?$/.test(location.pathname);
export function editor() {
  return [...document.querySelectorAll<HTMLElement>(editorSelector)].find(
    (e) =>
      !e.closest(
        'immersive-editor,.user-query-container.edit-mode,[role="dialog"],.ql-clipboard',
      ) && e.isConnected,
  );
}
export function textOf(e: HTMLElement) {
  return (e instanceof HTMLTextAreaElement ? e.value : (e.innerText ?? e.textContent ?? ''))
    .replace(/\u200b/g, '')
    .trimEnd();
}
function inlineLineText(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.nodeValue ?? '';
  if (node.nodeName === 'BR') return '\n';
  let out = '';
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.nodeName === 'BR' && !child.nextSibling) continue;
    out += inlineLineText(child);
  }
  return out;
}
export function composerText(el: HTMLElement | undefined): string {
  if (!el) return '';
  if (el instanceof HTMLTextAreaElement) return el.value;
  if (!el.firstChild) return '';
  if (
    el.matches('.ql-editor') &&
    el.children.length &&
    [...el.children].every((c) => c.matches('p,div'))
  ) {
    return [...el.children]
      .map((line) => {
        if (line.childNodes.length === 1 && line.firstChild?.nodeName === 'BR') return '';
        return inlineLineText(line);
      })
      .join('\n');
  }
  return el.innerText ?? el.textContent ?? '';
}
export function questionText(el: HTMLElement) {
  const lines = [...el.querySelectorAll<HTMLElement>('.query-text-line')];
  const target =
    el.querySelector<HTMLElement>(
      '.query-text,[data-user-message-bubble],[data-testid="user-prompt-content"]',
    ) ?? el;
  return (lines.length ? lines.map((l) => l.textContent ?? '').join('\n') : textOf(target)).trim();
}
export function currentId() {
  return extractConversationIdFromHref(location.href);
}
export function validChatUrl(href: string, route: string) {
  try {
    const u = new URL(href, location.origin);
    if (u.origin !== location.origin) return null;
    const m = u.pathname.match(/^\/(?:u\/\d+\/)?(app\/[\w-]+|gem\/[\w-]+\/[\w-]+)\/?$/);
    return m ? route + '/' + m[1] : null;
  } catch {
    return null;
  }
}
export function nativeChats(
  route: string,
): Map<string, { link: HTMLAnchorElement; ref: ConversationReference }> {
  const chats = new Map<string, { link: HTMLAnchorElement; ref: ConversationReference }>();
  const side = document.querySelector(sideSelector);
  for (const link of side?.querySelectorAll<HTMLAnchorElement>('a[href]') ?? []) {
    const url = validChatUrl(link.href, route),
      id = url && extractConversationIdFromHref(url);
    if (!id || !url) continue;
    const label =
      link.querySelector('.conversation-title,[data-test-id="conversation-title"]')?.textContent ||
      link.textContent ||
      link.getAttribute('aria-label') ||
      uiText('Chat', '对话');
    chats.set(id, {
      link,
      ref: { conversationId: id, url, title: label.trim(), addedAt: Date.now() },
    });
  }
  return chats;
}
export function currentRef(route: string): ConversationReference | null {
  const id = currentId();
  if (!id) return null;
  return (
    nativeChats(route).get(id)?.ref ?? {
      conversationId: id,
      url: location.pathname,
      title:
        document
          .querySelector(
            'top-bar-actions .conversation-title,.conversation-title-container .conversation-title',
          )
          ?.textContent?.trim() ||
        document.querySelector('.query-text-line')?.textContent?.trim().slice(0, 100) ||
        document.title.replace(/\s*[-–]\s*Gemini$/, '') ||
        uiText('Chat', '对话'),
      addedAt: Date.now(),
    }
  );
}
export function openChat(ref: ConversationReference, route: string) {
  const url =
    validChatUrl(ref.url || '', route) ??
    validChatUrl('/app/' + encodeURIComponent(ref.conversationId.replace(/^c_/, '')), route);
  if (!url) throw new Error(uiText('Could not open this chat link', '无法打开这个对话链接'));
  const id = extractConversationIdFromHref(url)!;
  const native = nativeChats(route).get(id);
  if (native) {
    native.link.click();
    return;
  }
  history.pushState(null, '', url);
  window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
}
export function openNew() {
  const a = document.querySelector<HTMLElement>(newSelector);
  if (!a)
    throw new Error(
      uiText(
        'Expand the Gemini sidebar before starting a new chat',
        '请先展开 Gemini 侧栏，再打开新对话',
      ),
    );
  a.click();
}
export interface Turn {
  id: string;
  role: 'user' | 'assistant';
  el: HTMLElement;
  body: HTMLElement;
  time: string | null;
}
export function turns(doc: Document = document): Turn[] {
  const nodes = doc.querySelectorAll<HTMLElement>(questionSelector + ',' + answerSelector);
  const duplicates = new Map<string, number>();
  const result: Turn[] = [];
  let question = '';
  for (const el of nodes) {
    if (
      el.parentElement?.closest(questionSelector + ',' + answerSelector) ||
      el.closest('thinking-panel,deep-research-immersive-panel,immersive-editor')
    )
      continue;
    const user = el.matches(questionSelector);
    const body =
      (user
        ? el.querySelector<HTMLElement>(
            '.query-text,[data-user-message-bubble],[data-testid="user-prompt-content"],.query-text-line',
          )
        : el.querySelector<HTMLElement>(
            'message-content, .markdown-main-panel,.markdown,[data-testid="model-response-content"]',
          )) ?? el;
    const server =
      el.getAttribute('data-turn-id') ||
      el.getAttribute('data-message-id') ||
      el.closest('[data-turn-id]')?.getAttribute('data-turn-id') ||
      el.id ||
      el.closest('.conversation-container[id]')?.id;
    const basis =
      server || (user ? hashString((body.textContent || '').trim()) : question || 'answer');
    const base = (user ? 'q-' : 'a-') + basis;
    const num = (duplicates.get(base) ?? 0) + 1;
    duplicates.set(base, num);
    const id = base + (num > 1 ? '-' + num : '');
    if (user) question = id;
    const stamp =
      el.querySelector('time[datetime]')?.getAttribute('datetime') ||
      el.getAttribute('data-timestamp') ||
      el.querySelector('[data-message-timestamp]')?.getAttribute('data-message-timestamp');
    result.push({
      id,
      role: user ? 'user' : 'assistant',
      el,
      body,
      time: parseTime(stamp ?? null),
    });
  }
  return result;
}
export function parseTime(value: string | null): string | null {
  if (!value) return null;
  const numeric = Number(value),
    time = Number.isFinite(numeric) ? numeric * (numeric < 1e11 ? 1000 : 1) : Date.parse(value);
  return Number.isFinite(time) && time > 1e12 && time <= 8.64e15
    ? new Date(time).toISOString()
    : null;
}
export function waitFor<T>(read: () => T | undefined | null | false, ms = 2400): Promise<T> {
  return new Promise((resolve, reject) => {
    const end = Date.now() + ms;
    function check() {
      try {
        const val = read();
        if (val) {
          resolve(val);
          return;
        }
        if (Date.now() >= end) {
          reject(
            new Error(
              uiText('Gemini did not show the expected control', 'Gemini 未显示预期的控件'),
            ),
          );
          return;
        }
        window.setTimeout(check, 65);
      } catch (e) {
        reject(e);
      }
    }
    check();
  });
}
