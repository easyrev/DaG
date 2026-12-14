import { hashString } from '../dag/account';
import { parseTime } from '../dag/gemini';
import type { ChatTurn, ChatAdapter } from '../shared/chat';
import { sites } from '../shared/sites';

export const chatPath = () =>
  sites.claude.path.test(location.pathname) ? location.pathname : null;

const user = '[data-testid="user-message"]';
const assistant = '[data-testid="assistant-message"], .font-claude-response, [data-is-streaming]';
const messageSelector = user + ', ' + assistant;
const outside =
  'nav, aside, [role="navigation"], a[href^="/project/"], [role="dialog"], [contenteditable="true"], [hidden], [inert], [aria-hidden="true"]';
export const rowSelector =
  '[data-testid="transcript-row"][data-index], [data-rs-index][data-index]';
export const ariaRowSelector = '[role="article"][aria-posinset][aria-setsize]';

export function transcript(doc: Document) {
  for (const selector of [
    '[data-testid="transcript-list"], [role="feed"]',
    '[data-autoscroll-container], [data-testid="chat-column"]',
    'main, [role="main"]',
  ]) {
    for (const el of doc.querySelectorAll<HTMLElement>(selector)) {
      if (el.closest(outside)) continue;
      const first = el.querySelector(messageSelector);
      if (!first) continue;
      if (!first.closest(outside)) return el;
      if ([...el.querySelectorAll(messageSelector)].some((node) => !node.closest(outside)))
        return el;
    }
  }
  return null;
}

export function rowIndex(row: HTMLElement) {
  return row.hasAttribute('data-index')
    ? Number(row.dataset.index)
    : Number(row.getAttribute('aria-posinset')) - 1;
}

export function claudeTurnsIn(scope: HTMLElement) {
  const groups = new Map<HTMLElement, ChatTurn & { nodes: HTMLElement[] }>();
  for (const el of scope.querySelectorAll<HTMLElement>(messageSelector)) {
    if (el.closest(outside) || el.parentElement?.closest(messageSelector)) continue;
    const isUser = el.matches(user);
    const role = isUser ? 'user' : 'assistant';
    const indexed =
      el.closest<HTMLElement>(rowSelector) || el.closest<HTMLElement>(ariaRowSelector);
    const row = indexed || el.closest<HTMLElement>('[data-test-render-count]') || el;
    const group = isUser ? el : row;
    const previous = groups.get(group);
    if (previous) {
      previous.nodes.push(el);
      continue;
    }
    const index = indexed ? rowIndex(indexed) : null;
    const body = isUser ? el.querySelector<HTMLElement>('.cds-user-message-body') || el : null;
    // Claude renders multiline prompts as sibling paragraphs.
    const text = (body?.innerText ?? body?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const key = el.closest('[data-turn-key]') || el.querySelector('[data-turn-key]');
    const position = index ?? groups.size;
    const fallback = isUser ? 'q-' + position + '-' + hashString(text) : 'a-' + position;
    groups.set(group, {
      id: key?.getAttribute('data-turn-key') || fallback,
      role,
      row,
      el,
      index,
      text,
      nodes: [el],
      positional: !key,
      streaming:
        el.matches('[data-is-streaming="true"]') ||
        !!el.querySelector('[data-is-streaming="true"]'),
    });
  }
  return [...groups.values()];
}

export function mountedClaudeTurns(doc = document): ChatTurn[] {
  const root = transcript(doc);
  return root ? claudeTurnsIn(root) : [];
}

// A date quoted inside an answer or code sample is not the message's timestamp.
export function siteTurnTime(turn: ChatTurn): string | null {
  const attrs = ['data-message-timestamp', 'data-created-at', 'data-timestamp'];
  for (const el of [turn.el, turn.el.closest('[data-turn-key]'), turn.row]) {
    for (const attr of attrs) {
      const stamp = parseTime(el?.getAttribute(attr) ?? null);
      if (stamp) return stamp;
    }
  }
  for (const el of turn.row.querySelectorAll('time[datetime], [data-message-timestamp]')) {
    const owner = el.closest(messageSelector);
    if (owner && owner !== turn.el && !turn.el.contains(owner)) continue;
    if (
      el.closest('.standard-markdown, .cds-user-message-body, .prose, p, pre, code, [data-dag-ui]')
    )
      continue;
    const stamp = parseTime(
      el.getAttribute('datetime') ?? el.getAttribute('data-message-timestamp'),
    );
    if (stamp) return stamp;
  }
  return null;
}

export function messageParts(turn: ReturnType<typeof claudeTurnsIn>[number]) {
  const parts: HTMLElement[] = [];
  for (const node of turn.nodes) {
    const blocks = node.querySelectorAll<HTMLElement>(
      turn.role === 'user' ? '.cds-user-message-body' : '.standard-markdown',
    );
    if (!blocks.length) parts.push(node);
    else
      for (const block of blocks) {
        if (!block.closest(outside) && !block.parentElement?.closest('.standard-markdown'))
          parts.push(block);
      }
  }
  return parts;
}

const composer = '[data-testid="chat-input"], .ProseMirror[contenteditable="true"]';
const sendButton =
  '[data-testid="send-button"], [data-testid="chat-input-send"], button[aria-label="Send message"], button[aria-label="发送消息"]';
const stopButton =
  '[data-testid="stop-button"], [data-testid="chat-input-stop"], button[aria-label="Stop response"], button[aria-label="停止回答"]';

export const claude: ChatAdapter = {
  id: 'claude',
  chatPath,
  newChat: /^\/(?:new)?\/?$/,
  mountedTurns: mountedClaudeTurns,
  siteTurnTime,
  messageSelector,
  streamSelector: '[data-is-streaming="true"]',
  composer,
  sendButton,
  stopButton,
  attributes: [
    'class',
    'data-testid',
    'data-index',
    'data-turn-key',
    'aria-posinset',
    'aria-setsize',
  ],
};
