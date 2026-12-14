import { hashString } from '../dag/account';
import { parseTime } from '../dag/gemini';
import type { ChatAdapter, ChatTurn } from '../shared/chat';
import { sites } from '../shared/sites';

export const chatPath = () =>
  sites.chatgpt.path.test(location.pathname) ? location.pathname : null;

export const outside =
  'aside, nav, [role="navigation"], [role="dialog"], [contenteditable="true"], [hidden], [inert], [aria-hidden="true"], [data-dag-ui]';
const timeline = '[data-app-action-timeline-scroll]';
export const classicRow = '[data-testid^="conversation-turn-"]';
const bubble = '[data-user-message-bubble], .user-message-bubble';
const answer = '[data-response-body], [data-markdown-text-style], .markdown, [data-dil-response]';
const roleSelector = (role: string) =>
  [
    '[data-message-author-role="' + role + '"]',
    '[data-message-role="' + role + '"]',
    '[data-content-search-unit-key$=":' + role + '"]',
    '[data-chatgpt-search-unit-key$=":' + role + '"]',
    '[data-turn="' + role + '"]',
  ].join(',');
const user = roleSelector('user') + ', ' + bubble;
const message = ':is(' + user + ', ' + roleSelector('assistant') + ', [data-response-body])';
const streaming =
  '[data-is-streaming="true"], [data-streaming="true"], [aria-busy="true"], .result-streaming, .streaming';
const stopButton =
  '[data-testid="stop-button"], button[aria-label="Stop generating"], button[aria-label="停止生成"]';

export function transcript(doc: Document) {
  const main = doc.querySelector<HTMLElement>('main, [role="main"]');
  const scope = main ?? doc;
  // A second, inactive copy of the transcript can linger during navigation.
  for (const selector of [
    timeline + '[role="region"]',
    timeline,
    '[data-conversation-transcript]',
  ]) {
    const root = [...scope.querySelectorAll<HTMLElement>(selector)].find(
      (el) => !el.closest(outside),
    );
    if (root) return root;
  }
  return main;
}

function visibleParts(scope: HTMLElement, selector: string) {
  return [...scope.querySelectorAll<HTMLElement>(selector)].filter(
    (part) => !part.closest(outside) && !part.parentElement?.closest(selector),
  );
}

export function messageParts(turn: ChatTurn) {
  const { row, role } = turn;
  // A classic assistant turn may have multiple rendered answers separated by tool activity.
  const bodies = visibleParts(row, role === 'user' ? bubble : answer);
  if (bodies.length) return bodies;
  const messages = visibleParts(row, '[data-message-author-role="' + role + '"]');
  return messages.length ? messages : [turn.el];
}

function messageId(row: HTMLElement, role: string) {
  const direct =
    row.dataset.messageId ||
    row.querySelector('[data-message-id]')?.getAttribute('data-message-id');
  if (direct) return direct;
  const ids =
    row.closest('[data-chatgpt-search-message-ids]') ??
    row.querySelector('[data-chatgpt-search-message-ids]');
  const list = ids?.getAttribute('data-chatgpt-search-message-ids')?.match(/[\w-]+/g);
  const native =
    list?.[0] ||
    row
      .querySelector('[data-chatgpt-selection-message-id]')
      ?.getAttribute('data-chatgpt-selection-message-id') ||
    row.dataset.turnId;
  if (native) return native;
  // In the new timeline one turn key covers BOTH the prompt and its response.
  const key = row.closest('[data-turn-key]')?.getAttribute('data-turn-key');
  return key ? role + '-' + key : null;
}

export function responding(doc: Document) {
  return [...doc.querySelectorAll(stopButton)].some((button) => !button.closest(outside));
}

export function chatgptTurnsIn(root: HTMLElement) {
  const turns: ChatTurn[] = [];
  const seen = new Set<string>();
  for (const row of root.querySelectorAll<HTMLElement>(message)) {
    if (row.closest(outside) || row.parentElement?.closest(message)) continue;
    if (row.matches(classicRow) && !row.hasChildNodes()) continue;
    const role = row.matches(user) ? 'user' : 'assistant';
    const shell = row.closest<HTMLElement>(classicRow);
    const position = shell?.dataset.testid?.match(/^conversation-turn-(\d+)$/);
    const ariaPosition = Number(row.getAttribute('aria-posinset'));
    const index = position ? Number(position[1]) : ariaPosition > 0 ? ariaPosition - 1 : null;
    const el = row.querySelector<HTMLElement>('[data-message-author-role="' + role + '"]') ?? row;
    const body =
      role === 'user'
        ? (row.querySelector<HTMLElement>(bubble + ', .whitespace-pre-wrap') ?? el)
        : null;
    // content-visibility can leave innerText empty on offscreen questions.
    const text = (body?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const native = messageId(row, role);
    const id =
      native || role + '-' + (index ?? turns.length) + (body ? '-' + hashString(text) : '');
    if (seen.has(id)) continue;
    seen.add(id);
    const generating =
      role === 'assistant' &&
      (row.matches(streaming) ||
        !!row.querySelector(streaming) ||
        !!row.closest(
          '[data-talvt-turn-state="streaming"], [data-talvt-turn-state="in_progress"]',
        ));
    turns.push({ id, role, row, el, index, text, positional: !native, streaming: generating });
  }
  const last = turns.at(-1);
  if (last?.role === 'assistant' && responding(root.ownerDocument)) last.streaming = true;
  return turns;
}

export function mountedChatGPTTurns(doc = document) {
  const root = transcript(doc);
  return root ? chatgptTurnsIn(root) : [];
}

export function siteTurnTime(turn: ChatTurn) {
  const { row, el } = turn;
  const unit = row.querySelector(
    '[data-content-search-unit-key], [data-user-message-bubble], [data-response-body]',
  );
  for (const owner of [el, row, unit, row.closest(classicRow)]) {
    for (const attribute of [
      'data-message-timestamp',
      'data-created-at',
      'data-timestamp',
      'data-create-time',
    ]) {
      const stamp = parseTime(owner?.getAttribute(attribute) ?? null);
      if (stamp) return stamp;
    }
  }
  // The timeline also contains day separators, and dates can be quoted in message text.
  for (const time of row.querySelectorAll('time[datetime]')) {
    if (time.closest(outside + ', [role="separator"], p, pre, code, ' + bubble + ', ' + answer))
      continue;
    const stamp = parseTime(time.getAttribute('datetime'));
    if (stamp) return stamp;
  }
  return null;
}

export const chatgpt: ChatAdapter = {
  id: 'chatgpt',
  chatPath,
  newChat: /^\/(?:g\/[^/]+(?:\/project)?\/?)?$/,
  mountedTurns: mountedChatGPTTurns,
  siteTurnTime,
  messageSelector: message,
  streamSelector: streaming,
  composer:
    '#prompt-textarea[contenteditable], textarea#prompt-textarea, [data-composer-markdown][contenteditable], form .ProseMirror[contenteditable]',
  sendButton:
    '[data-testid="send-button"], button[aria-label="Send"], button[aria-label="发送"], button[aria-label="Send prompt"], button[aria-label="发送提示"]',
  stopButton,
  attributes: [
    'class',
    'aria-posinset',
    'aria-setsize',
    'data-testid',
    'data-turn-key',
    'data-turn',
    'data-turn-id',
    'data-message-id',
    'data-message-author-role',
    'data-message-role',
    'data-chatgpt-search-unit-key',
    'data-chatgpt-selection-message-id',
    'data-response-body',
    'data-user-message-bubble',
    'data-chatgpt-search-message-ids',
    'data-content-search-unit-key',
    'data-streaming',
    'data-talvt-turn-state',
    'aria-busy',
    'aria-label',
    'data-create-time',
  ],
};
