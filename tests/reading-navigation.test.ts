import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { turns } from '../src/pages/dag/gemini';

let controller: AbortController;
const settle = () => new Promise<void>((done) => queueMicrotask(done));
beforeEach(() => {
  controller = new AbortController();
  CSSStyleSheet.prototype.replaceSync = () => {};
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('chrome', {
    storage: {
      local: { get: async () => ({}) },
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
    },
    runtime: {},
  });
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.dispatchEvent(new Event('close'));
  };
});
afterEach(() => {
  controller.abort();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  history.replaceState(null, '', '/');
});

it('restores the server times of historical questions by response ID without inventing answer times', async () => {
  const { messageTools } = await import('../src/pages/dag/times');
  const { historyRead, historyReply, readHistoryTimes } =
    await import('../src/pages/dag/history-data');
  const cid = 'abcd1234',
    first = '11111111',
    second = '22222222',
    missing = '33333333';
  const parts = [second, missing, first].map((id, i) => [
    ['c_' + cid, 'r_' + id],
    null,
    [['重复的问题']],
    null,
    id === missing ? null : [1700000000 + i, 123000000],
  ]);
  const line = (id: string) => JSON.stringify([['wrb.fr', id, JSON.stringify([null, parts])]]);
  const ticks: [string, number][] = [];
  readHistoryTimes(")]}'\n\n232\n" + line('other') + '\n206\n' + line('hNvQHb'), (c, id, ms) => {
    expect(c).toBe(cid);
    ticks.push([id, ms]);
  });
  expect(ticks).toHaveLength(2);
  const send = (page: string) =>
    window.dispatchEvent(
      new CustomEvent(historyReply, { detail: JSON.stringify({ page, rows: ticks }) }),
    );
  history.replaceState(null, '', '/u/1/app/' + cid);
  window.addEventListener(historyRead, () => send('1:' + cid), { signal: controller.signal });
  document.body.innerHTML = [first, second, missing]
    .map(
      (id) =>
        '<div class="conversation-container" id="' +
        id +
        '"><user-query>重复的问题</user-query><model-response>文本</model-response></div>',
    )
    .join('');
  const sync = messageTools(() => 'dag:acct:a', controller.signal);
  sync(turns(), true, false);
  const stamps = () =>
    [...document.querySelectorAll('dag-message')].map(
      (el) => el.shadowRoot!.querySelector('time')!.dateTime,
    );
  expect(stamps()).toEqual([
    new Date(1700000002123).toISOString(),
    new Date(1700000000123).toISOString(),
  ]);
  expect(document.querySelector('model-response + dag-message')).toBeNull();
  sync(turns(), false, false);
  await settle();
  expect(stamps()).toEqual([]);
  history.pushState(null, '', '/u/2/app/' + cid);
  sync(turns(), true, false);
  send('1:' + cid);
  expect(stamps()).toEqual([]);
});

it('rehydrates the current mounted message and honors a switch turned off during a local storage read', async () => {
  const { messageTools } = await import('../src/pages/dag/times');
  history.replaceState(null, '', '/app/a');
  const sync = messageTools(() => 'dag:acct:a', controller.signal);
  const key = 'dag:acct:a:time:/app/a';
  type Snapshot = Record<string, Record<string, string>>;
  let resolve!: (v: Snapshot) => void;
  vi.spyOn(chrome.storage.local, 'get').mockImplementation(
    () =>
      new Promise<Snapshot>((r) => {
        resolve = r;
      }),
  );
  document.body.innerHTML = '<user-query data-turn-id="r">问题</user-query>';
  sync(turns(), true, false);
  document.body.replaceChildren(document.querySelector('user-query')!.cloneNode(true));
  sync(turns(), true, false);
  const data = { [key]: { 'q-r': '2022-08-01T12:30:00.000Z' } };
  resolve(data);
  await settle();
  expect(
    document.querySelector('user-query + dag-message')?.shadowRoot!.querySelector('time')?.dateTime,
  ).toBe(data[key]['q-r']);
  sync(turns(), false, false);
  sync(turns(), true, false);
  sync(turns(), false, false);
  resolve(data);
  await settle();
  expect(document.querySelector('dag-message')).toBeNull();
});

it('offers image copy for exactly one selected answer and renders that answer', async () => {
  const { exportDialog } = await import('../src/pages/dag/export-ui');
  const received: string[] = [];
  vi.stubGlobal('chrome', {
    ...chrome,
    runtime: {
      sendMessage: async (m: { message: { markdown: string } }) => {
        received.push(m.message.markdown);
        return { ok: true, value: btoa('image bytes') };
      },
    },
  });
  vi.stubGlobal(
    'ClipboardItem',
    class {
      constructor(readonly data: object) {}
    },
  );
  const write = vi.fn(async (items: { data: Record<string, Promise<Blob>> }[]) => {
    expect((await items[0].data['image/png']).type).toBe('image/png');
  });
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { write } });
  try {
    document.body.innerHTML =
      '<user-query>问题</user-query><model-response>第一份回答</model-response><model-response>第二份回答</model-response>';
    exportDialog('');
    const root = document.querySelector('dag-dialog')!.shadowRoot!;
    const copy = root.querySelector<HTMLButtonElement>('[aria-label="复制为图片"]')!;
    expect(copy.hidden).toBe(true);
    root.querySelector<HTMLButtonElement>('[aria-label="全选 / 清空"]')!.click();
    const inputs = root.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    inputs[0].click();
    expect(copy.hidden).toBe(true);
    inputs[0].click();
    inputs[2].click();
    expect(copy.hidden).toBe(false);
    inputs[1].click();
    expect(copy.hidden).toBe(true);
    inputs[1].click();
    copy.click();
    await vi.waitFor(() => expect(write).toHaveBeenCalledOnce());
    expect(received).toEqual(['第二份回答']);
  } finally {
    Reflect.deleteProperty(navigator, 'clipboard');
  }
});

it('tracks the reading position and navigates the question marks by keyboard after a DOM remount', async () => {
  vi.stubGlobal('CSS', { highlights: new Map() });
  vi.stubGlobal('Highlight', class {});
  let paint!: FrameRequestCallback;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    paint = callback;
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  const { directory } = await import('../src/pages/dag/directory');
  history.replaceState(null, '', '/app/test');
  document.body.innerHTML =
    '<main style="overflow-y:auto"><user-query data-turn-id="a">第一个问题</user-query><user-query data-turn-id="b">第二个问题</user-query></main>';
  const main = document.querySelector('main')!;
  const rect = (top: number, height: number) => ({
    ...new DOMRect(0, top, 400, height).toJSON(),
    top,
    bottom: top + height,
    height,
  });
  main.getBoundingClientRect = () => rect(0, 600);
  const elements = [...main.querySelectorAll<HTMLElement>('user-query')];
  elements[0].getBoundingClientRect = () => rect(40, 20);
  let secondTop = 480;
  elements[1].getBoundingClientRect = () => rect(secondTop, 20);
  const sync = directory(() => 'dag:acct:a', controller.signal);
  sync(turns());
  paint(0);
  await settle();
  const root = document.querySelector('dag-outline')!.shadowRoot!;
  const marks = root.querySelectorAll<HTMLButtonElement>('.marker');
  expect(marks[0].getAttribute('aria-current')).toBe('location');
  secondTop = 130;
  main.dispatchEvent(new Event('scroll'));
  paint(1);
  expect(marks[1].getAttribute('aria-current')).toBe('location');
  const next = elements[1].cloneNode(true) as HTMLElement;
  elements[1].replaceWith(next);
  next.scrollIntoView = vi.fn();
  sync(turns());
  marks[0].focus();
  marks[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  expect(root.activeElement).toBe(marks[1]);
  expect(root.querySelector('.preview')?.textContent).toContain('第二个问题');
  marks[1].click();
  expect(next.scrollIntoView).toHaveBeenCalledOnce();
  expect(CSS.highlights.has('dag-jump')).toBe(true);
  history.pushState(null, '', '/app/another');
  sync(turns());
  expect(document.querySelector('dag-outline')).toBeNull();
  next.textContent = '新对话里的问题';
  sync(turns());
  expect(root.querySelectorAll('.marker')).toHaveLength(1);
  expect(root.querySelector('.marker')?.getAttribute('aria-label')).toContain(next.textContent);
});

it('scans hNvQHb batchexecute frames without splitting non-matching lines or duplicating multi-hit lines', async () => {
  const { readHistoryTimes } = await import('../src/pages/dag/history-data');
  const payload = JSON.stringify([
    null,
    [
      [
        ['c_abcdef12', 'r_99887766'],
        null,
        [['mentioning hNvQHb inside prompt text should not double-emit']],
        [1710000005, 500000000],
      ],
    ],
  ]);
  const frameLine = JSON.stringify([['wrb.fr', 'hNvQHb', payload]]);
  const rawStream = ")]}'\r\n\r\n1048576\r\n" + '[["wrb.fr","MaZiqc","[]"]]\r\n200\r\n' + frameLine;
  const seen: [string, string, number][] = [];
  readHistoryTimes(rawStream, (cid, rid, ms) => seen.push([cid, rid, ms]));
  expect(seen).toEqual([['abcdef12', '99887766', 1710000005500]]);
});

it('keeps the timeline HoverCard open when moving onto the card, toggles persistent stars, and jumps from card body', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('CSS', { highlights: new Map() });
  vi.stubGlobal('Highlight', class {});
  const saved: Record<string, unknown> = { 'dag:acct:a:stars:star-chat': ['q-t1'] };
  let finishRead!: () => void;
  const initialRead = new Promise<void>((resolve) => {
    finishRead = resolve;
  });
  vi.stubGlobal('chrome', {
    storage: {
      local: {
        get: async (k: string) => {
          await initialRead;
          return { [k]: saved[k] };
        },
        set: vi.fn(async (v: object) => Object.assign(saved, v)),
      },
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
    },
    runtime: {},
  });

  const { directory } = await import('../src/pages/dag/directory');
  history.replaceState(null, '', '/app/star-chat');
  document.body.innerHTML =
    '<main style="overflow-y:auto"><user-query data-turn-id="t1">第一问内容</user-query><user-query data-turn-id="t2">第二问内容</user-query></main>';
  const queries = [...document.querySelectorAll<HTMLElement>('user-query')];
  queries[1]!.scrollIntoView = vi.fn();

  const sync = directory(() => 'dag:acct:a', controller.signal);
  sync(turns());

  const root = document.querySelector('dag-outline')!.shadowRoot!;
  const marks = root.querySelectorAll<HTMLButtonElement>('.marker');
  const card = root.querySelector<HTMLElement>('.preview')!;

  marks[1]!.dispatchEvent(new PointerEvent('pointerenter'));
  expect(card.hidden).toBe(false);
  expect(card.querySelector('.preview-index')?.textContent).toBe('第 2 / 2 问');
  expect(card.querySelector('.preview-text')?.textContent).toBe('第二问内容');

  const starBtn = card.querySelector<HTMLButtonElement>('.preview-star')!;
  expect(starBtn.disabled).toBe(true);
  starBtn.click();
  expect(chrome.storage.local.set).not.toHaveBeenCalled();
  finishRead();
  await vi.advanceTimersByTimeAsync(20);
  expect(starBtn.disabled).toBe(false);

  // Pointer leaves marker and enters card within grace window -> card stays open.
  marks[1]!.dispatchEvent(new PointerEvent('pointerleave'));
  await vi.advanceTimersByTimeAsync(60);
  card.dispatchEvent(new PointerEvent('pointerenter'));
  await vi.advanceTimersByTimeAsync(200);
  expect(card.hidden).toBe(false);

  // Clicking star button pins the turn and persists to chrome.storage.local.
  starBtn.click();
  expect(marks[1]!.hasAttribute('data-starred')).toBe(true);
  expect(starBtn.hasAttribute('data-starred')).toBe(true);
  expect(saved['dag:acct:a:stars:star-chat']).toEqual(['q-t1', 'q-t2']);

  // Clicking card body jumps to the turn.
  card.querySelector<HTMLButtonElement>('.preview-body')!.click();
  await Promise.resolve();
  expect(queries[1]!.scrollIntoView).toHaveBeenCalledOnce();

  // Leaving card closes after grace delay.
  card.dispatchEvent(new PointerEvent('pointerleave'));
  await vi.advanceTimersByTimeAsync(160);
  expect(card.hidden).toBe(true);
  marks[1]!.focus();
  starBtn.focus();
  await vi.advanceTimersByTimeAsync(160);
  expect(card.hidden).toBe(false);
  starBtn.blur();
  await vi.advanceTimersByTimeAsync(160);
  expect(card.hidden).toBe(true);
  vi.useRealTimers();
});
