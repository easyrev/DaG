import type { ChatId } from './sites';

export interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  el: HTMLElement;
  row: HTMLElement;
  index: number | null;
  text: string;
  streaming: boolean;
  // A positional fallback needs a content fingerprint after regeneration.
  positional: boolean;
}

export interface ChatAdapter {
  id: ChatId;
  chatPath(): string | null;
  newChat: RegExp;
  mountedTurns(): ChatTurn[];
  siteTurnTime(turn: ChatTurn): string | null;
  messageSelector: string;
  streamSelector: string;
  composer: string;
  sendButton: string;
  stopButton: string;
  attributes: string[];
}

export function chatScroller(el: HTMLElement): HTMLElement | null {
  for (let parent: HTMLElement | null = el; parent; parent = parent.parentElement) {
    if (
      parent.clientHeight &&
      parent.scrollHeight > parent.clientHeight &&
      (parent === el.ownerDocument.scrollingElement ||
        /^(auto|scroll|overlay)$/.test(getComputedStyle(parent).overflowY))
    )
      return parent;
  }
  return null;
}

// A column-reverse timeline has scrollTop = 0 at the newest message.
export function scrollRange(el: HTMLElement) {
  const span = Math.max(0, el.scrollHeight - el.clientHeight);
  return getComputedStyle(el).flexDirection === 'column-reverse'
    ? { start: -span, end: 0 }
    : { start: 0, end: span };
}
