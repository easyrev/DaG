import { chatScroller } from '../shared/chat';
import { collectExtraImages, extract, type ExportMessage } from '../dag/extract';
import { uiText } from '../dag/locale';

import {
  ariaRowSelector,
  claude,
  claudeTurnsIn,
  messageParts,
  rowIndex,
  rowSelector,
  siteTurnTime,
  transcript,
} from './turns';

export function hasClaudeMessages(doc = document) {
  return Boolean(transcript(doc));
}

function readMessages(scope: HTMLElement): ExportMessage[] {
  const messages: ExportMessage[] = [];
  const doc = scope.ownerDocument;
  for (const turn of claudeTurnsIn(scope)) {
    const { role } = turn;
    const parts = messageParts(turn);
    const body = doc.createElement('div');
    const extra = collectExtraImages(turn.row, parts, (img) => {
      const owner = img.closest(claude.messageSelector);
      return !owner || owner === turn.el || turn.el.contains(owner);
    });
    const appendImg = (img: HTMLImageElement) => {
      const p = doc.createElement('p');
      p.append(img.cloneNode(true));
      body.append(p);
    };
    for (const img of extra.before) appendImg(img);
    for (const part of parts) body.append(part.cloneNode(true));
    for (const img of extra.after) appendImg(img);
    for (const control of body.querySelectorAll(
      '[data-dag-ui], [hidden], [inert], [role="status"], [role="toolbar"], [data-testid="message-actions"], [data-testid="user-message-actions"], [data-message-action-bar]',
    ))
      control.remove();
    // Turndown normally collapses whitespace. Claude renders plain prompts with CSS pre-wrap.
    if (role === 'user') {
      for (const p of body.querySelectorAll('.whitespace-pre-wrap')) {
        for (const node of [...p.childNodes]) {
          if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.includes('\n')) continue;
          const lines = node.textContent.split('\n');
          node.replaceWith(
            ...lines.flatMap((line, i) => (i ? [document.createElement('br'), line] : [line])),
          );
        }
      }
    }
    const liveImages = [
      ...extra.before,
      ...parts.flatMap((part) => [...part.querySelectorAll<HTMLImageElement>('img')]),
      ...extra.after,
    ];
    const { html, markdown, zipMarkdown, attachments } = extract(body, undefined, liveImages);
    if (!markdown && !attachments?.length) continue;
    messages.push({
      role,
      id: turn.id,
      time: siteTurnTime(turn),
      html,
      markdown,
      ...(attachments ? { zipMarkdown, attachments } : {}),
    });
  }
  return messages;
}

function incomplete() {
  return new Error(
    uiText(
      'Could not read the whole conversation. Wait for Claude to finish loading and try again.',
      '未能读取完整对话，请等待 Claude 加载完毕后重试。',
    ),
  );
}

// Claude mounts a moving window of rows, sometimes keeping the last few mounted while
// the user scrolls. The row index and ARIA total identify holes and preserve branch order.
async function readIndexed(root: HTMLElement, selector: string) {
  const doc = root.ownerDocument;
  const url = doc.URL;
  const count = () => Number(root.querySelector('[aria-setsize]')?.getAttribute('aria-setsize'));
  const total = count();
  if (!Number.isSafeInteger(total) || total < 1) throw incomplete();
  const collected = new Map<number, ExportMessage>();
  const collect = () => {
    const currentCount = count();
    if (doc.URL !== url || !root.isConnected || (currentCount && currentCount !== total))
      throw incomplete();
    const rows = [...root.querySelectorAll<HTMLElement>(selector)];
    for (const row of rows) {
      const index = rowIndex(row);
      if (!Number.isInteger(index) || index < 0 || index >= total) throw incomplete();
      const previous = collected.get(index);
      if (previous) {
        const key = row.querySelector('[data-turn-key]')?.getAttribute('data-turn-key');
        if (key && key !== previous.id) throw incomplete();
        continue;
      }
      const messages = readMessages(row);
      if (messages.length === 1) collected.set(index, messages[0]);
    }
    return rows;
  };
  collect();
  if (collected.size !== total) {
    const scroller = chatScroller(root);
    if (!scroller) throw incomplete();

    const saved = scroller.scrollTop;
    try {
      scroller.scrollTop = 0;
      // Advance with overlap. Jump over the already captured body of very tall answers.
      let lastProgress = Date.now();
      let bottomSince = 0;
      while (collected.size < total && Date.now() - lastProgress < 10_000) {
        await new Promise((resolve) => setTimeout(resolve, 75));
        const before = collected.size;
        const rows = collect();
        if (collected.size > before) lastProgress = Date.now();
        if (collected.size === total) break;
        const next = scroller.scrollTop + scroller.clientHeight * 0.8;
        const viewport = scroller.getBoundingClientRect();
        const topRow = rows.find((row) => {
          const box = row.getBoundingClientRect();
          return box.top <= viewport.top && box.bottom > viewport.top;
        });
        const skip =
          topRow && collected.has(rowIndex(topRow))
            ? scroller.scrollTop + topRow.getBoundingClientRect().bottom - viewport.top
            : 0;
        const previous = scroller.scrollTop;
        scroller.scrollTop = Math.max(next, skip);
        if (scroller.scrollTop > previous) bottomSince = 0;
        else if (!bottomSince) bottomSince = Date.now();
        else if (Date.now() - bottomSince > 1000) break;
      }
    } finally {
      if (doc.URL === url && root.isConnected) scroller.scrollTop = saved;
    }
  }
  if (collected.size !== total) throw incomplete();
  return Array.from({ length: total }, (_, i) => collected.get(i)!);
}

export async function claudeConversation(doc = document) {
  const root = transcript(doc);
  let messages: ExportMessage[] = [];
  if (root) {
    if (root.querySelector('[data-is-streaming="true"]'))
      throw new Error(
        uiText(
          'Wait for Claude to finish responding, then export again.',
          '请等 Claude 回答完毕后再导出。',
        ),
      );
    const indexed = root.querySelector(rowSelector) ? rowSelector : ariaRowSelector;
    messages = root.querySelector(indexed) ? await readIndexed(root, indexed) : readMessages(root);
  }
  const header = doc.querySelector(
    '[data-testid="chat-title-split"] button .truncate, [data-testid="chat-title-button"]',
  );
  const title =
    header?.textContent?.trim() ||
    doc.title.replace(/(?:\s*[-–—|]\s*|^)Claude$/i, '').trim() ||
    uiText('Claude chat', 'Claude 对话');
  return { title, messages };
}
