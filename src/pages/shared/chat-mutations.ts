import type { ChatAdapter, ChatTurn } from './chat';

// The outline depends on question text, not answer tokens. Older answers without
// native IDs also use their *finished* text as part of the timestamp key.
export function chatMutations(site: ChatAdapter) {
  let textOwners = new WeakMap<Element, boolean>();
  const messages = site.messageSelector + ', [data-turn-key], [data-message-id]';
  const timed = [
    messages,
    site.streamSelector,
    site.stopButton,
    'time[datetime]',
    '[data-message-timestamp]',
  ].join(',');

  function track(turns: ChatTurn[], time: boolean) {
    textOwners = new WeakMap();
    for (const turn of turns) {
      textOwners.set(turn.row, turn.role === 'user');
      textOwners.set(turn.el, turn.role === 'user' || (time && turn.positional && !turn.streaming));
    }
  }

  function relevant(record: MutationRecord, time: boolean) {
    const el = record.target instanceof Element ? record.target : record.target.parentElement;
    if (!el || el.closest(site.composer)) return false;
    const selector = time ? timed : messages;
    const attr = record.attributeName;
    if (attr) {
      const current = el.getAttribute(attr);
      if (record.oldValue === current) return false;
      const old = record.oldValue ?? '';
      const value = current ?? '';
      if (attr === 'class') {
        const marker = /(?:^|\s)(?:user-message-bubble|font-claude-response)(?:\s|$)/;
        const stream = /(?:^|\s)(?:result-)?streaming(?:\s|$)/;
        return (
          marker.test(old) !== marker.test(value) ||
          (time && stream.test(old) !== stream.test(value))
        );
      }
      if (attr === 'aria-label')
        return (
          time &&
          el.matches('button') &&
          (el.matches(site.stopButton) || old === 'Stop generating' || old === '停止生成')
        );
      if (attr === 'data-testid')
        return [old, value].some((id) =>
          /^(?:conversation-turn-\d+|transcript-row|user-message|assistant-message|stop-button)$/.test(
            id,
          ),
        );
      if (attr === 'hidden' || attr === 'aria-hidden' || attr === 'inert')
        return el.matches(selector) || !!el.querySelector(selector);
      if (attr === 'aria-busy') return time && !!el.closest(site.messageSelector);
      return true;
    }
    if (record.type === 'childList') {
      let external = false;
      for (const node of [...record.addedNodes, ...record.removedNodes]) {
        if (node instanceof Element) {
          if (node.hasAttribute('data-dag-ui')) continue;
          if (node.matches(selector) || (node.childElementCount && node.querySelector(selector)))
            return true;
        }
        external = true;
      }
      if (!external) return false;
    }
    for (let node: Element | null = el; node; node = node.parentElement) {
      const tracked = textOwners.get(node);
      if (tracked !== undefined) return tracked;
    }
    // An empty classic turn becomes a message when its first child mounts.
    return record.type === 'childList' && el.matches(site.messageSelector);
  }
  return { track, relevant };
}
