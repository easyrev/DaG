import { fileCards } from '../shared/export-files';
import { collectExtraImages, extract, type ExportMessage } from '../dag/extract';
import { uiText } from '../dag/locale';
import { chatScroller, scrollRange, type ChatTurn } from '../shared/chat';
import {
  chatgpt,
  chatgptTurnsIn,
  classicRow,
  messageParts,
  outside,
  responding,
  siteTurnTime,
  transcript,
} from './turns';

function readMessage(turn: ChatTurn): ExportMessage | null {
  const doc = turn.el.ownerDocument;
  const body = doc.createElement('div');
  const parts = messageParts(turn);
  const scope = turn.row.closest<HTMLElement>(classicRow) ?? turn.row;
  const extra = collectExtraImages(scope, parts, (img) => {
    if (img.closest(outside)) return false;
    const owner = img.closest(chatgpt.messageSelector);
    return !owner || owner === turn.row || turn.row.contains(owner);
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
    '[hidden], [inert], [role="status"], [role="toolbar"], [role="separator"], [data-conversation-role], [data-testid="message-actions"], [data-dag-ui], time[datetime]:not(p *, .markdown *, [data-response-body] *)',
  ))
    control.remove();
  // ChatGPT puts a language label, copy button and scroll wrappers inside <pre>.
  for (const pre of body.querySelectorAll('pre')) {
    const code = pre.querySelector('code');
    if (code) pre.replaceChildren(code);
  }
  if (turn.role === 'user') {
    for (const element of body.querySelectorAll(
      '.whitespace-pre-wrap, [data-user-message-bubble], [data-message-author-role="user"], [data-message-role="user"], [dir="auto"]',
    )) {
      for (const node of [...element.childNodes]) {
        if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.includes('\n')) continue;
        node.replaceWith(
          ...node.textContent
            .split('\n')
            .flatMap((line, i) => (i ? [document.createElement('br'), line] : [line])),
        );
      }
    }
  }
  // In the list layout <li> wraps a whole message, not a list in its body.
  for (const item of body.querySelectorAll(':scope > li[data-message-role]'))
    item.replaceWith(...item.childNodes);
  const liveImages = [
    ...extra.before,
    ...parts.flatMap((part) => [...part.querySelectorAll<HTMLImageElement>('img')]),
    ...extra.after,
  ];
  const { html, markdown, zipMarkdown, attachments } = extract(body, undefined, liveImages);
  const files = fileCards(turn.row);
  const messageIds = (
    turn.row.closest('[data-chatgpt-search-message-ids]') ??
    turn.row.querySelector('[data-chatgpt-search-message-ids]')
  )
    ?.getAttribute('data-chatgpt-search-message-ids')
    ?.match(/[\w-]+/g);
  return markdown || attachments?.length || files.length
    ? {
        id: turn.id,
        ...(files.length ? { files } : {}),
        ...(messageIds && import.meta.env.MODE !== 'firefox' ? { messageIds } : {}),
        role: turn.role,
        time: siteTurnTime(turn),
        html,
        markdown,
        ...(attachments ? { zipMarkdown, attachments } : {}),
      }
    : null;
}

function incomplete() {
  return new Error(
    uiText(
      'Could not read the entire conversation. Wait for ChatGPT to finish loading and try again.',
      '未能读取完整对话，请等待 ChatGPT 加载完毕后重试。',
    ),
  );
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

async function readConversation(root: HTMLElement) {
  const doc = root.ownerDocument;
  const url = doc.URL;
  const seen = new Map<string, ExportMessage>();
  const positions = new Map<number, string>();
  const initial = chatgptTurnsIn(root);
  const check = (turns: ChatTurn[]) => {
    if (!root.isConnected || doc.URL !== url) throw incomplete();
    if (responding(doc) || turns.some((t) => t.streaming))
      throw new Error(
        uiText(
          'Wait for ChatGPT to finish responding, then export again.',
          '请等 ChatGPT 回答完毕后再导出。',
        ),
      );
  };
  check(initial);
  const shells = [...root.querySelectorAll<HTMLElement>(classicRow)].filter(
    (row) => !row.closest(outside),
  );
  const expected = new Set(
    shells
      .map((row) => row.dataset.testid?.match(/^conversation-turn-(\d+)$/))
      .filter((match) => !!match)
      .map((match) => Number(match[1])),
  );
  const listSize = Number(initial[0]?.row.getAttribute('aria-setsize'));
  const indexedList =
    initial[0]?.row.hasAttribute('aria-posinset') && Number.isSafeInteger(listSize) && listSize > 0;
  const virtual =
    root.matches('[data-app-action-timeline-scroll]') ||
    !!root.querySelector('[data-measured-turn], [data-virtualized-turn-content]') ||
    (indexedList && initial.length < listSize) ||
    expected.size > initial.length;
  // Some timelines keep their virtualization wrappers even after loading every
  // row. Only skip the history walk when the page supplies a complete index.
  const complete =
    indexedList &&
    initial.length === listSize &&
    initial.every((turn, i) => turn.index === i && turn.el.textContent?.trim());
  const scroller = virtual && !complete && chatScroller(initial[0]?.row ?? root);
  const order: string[] = [];
  function collect(turns: ChatTurn[]) {
    check(turns);
    // A window can include a pinned tail. Insert newly mounted messages before
    // the next known neighbour rather than appending them after the tail.
    let before = order.length;
    for (let i = turns.length - 1; i >= 0; i--) {
      const turn = turns[i];
      if (seen.has(turn.id)) {
        before = order.indexOf(turn.id);
        continue;
      }
      const message = readMessage(turn);
      if (!message) continue;
      if (turn.index !== null) {
        if (positions.has(turn.index)) throw incomplete();
        positions.set(turn.index, turn.id);
      }
      seen.set(turn.id, message);
      order.splice(before, 0, turn.id);
    }
  }

  if (!scroller) collect(initial);
  else {
    // Only export may move the viewport. Walk with overlap so a virtualized
    // message is captured before it disappears. The top can move as history loads.
    const saved = scroller.scrollTop;
    try {
      let range = scrollRange(scroller);
      let stable = 0;
      // Older batches arrive asynchronously when a timeline reaches its top.
      const quietPolls = root.matches('[data-app-action-timeline-scroll]') ? 10 : 3;
      for (let attempts = 0; stable < quietPolls; attempts++) {
        if (attempts === 100) throw incomplete();
        scroller.scrollTop = range.start;
        await settle();
        if (!root.isConnected || doc.URL !== url) throw incomplete();
        const next = scrollRange(scroller);
        stable = next.start === range.start && next.end === range.end ? stable + 1 : 0;
        range = next;
      }
      let stalled = 0;
      let lastProgress = Date.now();
      while (true) {
        const turns = chatgptTurnsIn(root);
        const count = seen.size;
        collect(turns);
        if (seen.size > count) lastProgress = Date.now();
        const top = scroller.scrollTop;
        const { end } = scrollRange(scroller);
        if (top >= end - 1) break;
        if (Date.now() - lastProgress > 15_000) throw incomplete();
        // Skip the rest of a very tall answer once its full body has been copied.
        const y = scroller === doc.scrollingElement ? 0 : scroller.getBoundingClientRect().top;
        const current = turns.find((turn) => {
          const box = turn.row.getBoundingClientRect();
          return seen.has(turn.id) && box.top <= y && box.bottom > y;
        });
        const skip = current ? current.row.getBoundingClientRect().bottom - y : 0;
        scroller.scrollTop = Math.min(end, top + Math.max(scroller.clientHeight * 0.8, skip));
        await settle();
        stalled = scroller.scrollTop <= top ? stalled + 1 : 0;
        if (stalled > 10) throw incomplete();
      }
    } finally {
      if (root.isConnected && doc.URL === url) scroller.scrollTop = saved;
    }
    if (initial.some((turn) => turn.el.textContent?.trim() && !seen.has(turn.id)))
      throw incomplete();
  }
  // Classic transcripts sometimes keep empty numbered shells and a pinned tail.
  // Numbering can start above zero, so use only the observed range.
  for (const index of expected) if (!positions.has(index)) throw incomplete();
  if (
    indexedList &&
    (positions.size !== listSize || !positions.has(0) || !positions.has(listSize - 1))
  )
    throw incomplete();
  if (positions.size && positions.size === seen.size) {
    return [...positions].sort(([a], [b]) => a - b).map(([, id]) => seen.get(id)!);
  }
  return order.map((id) => seen.get(id)!);
}

export async function chatgptConversation(doc = document) {
  const root = transcript(doc);
  const messages = root ? await readConversation(root) : [];
  const title =
    doc
      .querySelector('[data-testid="conversation-title"], [data-testid="chat-title"]')
      ?.textContent?.trim() ||
    doc.title.replace(/^ChatGPT\s*[-–—|]\s*|(?:\s*[-–—|]\s*|^)ChatGPT$/gi, '').trim() ||
    uiText('ChatGPT chat', 'ChatGPT 对话');
  return { title, messages };
}
