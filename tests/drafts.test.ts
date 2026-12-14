import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleDraft, type DraftOperation } from '../src/pages/dag/draft-operations';
import { storeDraft, type Draft } from '../src/pages/dag/draft-store';
let watchDrafts: typeof import('../src/pages/dag/drafts').watchDrafts;
import { composerText } from '../src/pages/dag/gemini';
let controller: AbortController;
let store: Record<string, unknown>;
let tab: number;
let writes: { key: string; value: Draft; expected?: Draft }[];
const nextTask = globalThis.setTimeout.bind(globalThis);
const settle = () => new Promise<void>((resolve) => nextTask(resolve, 0));
beforeEach(async () => {
  controller = new AbortController();
  store = {};
  tab = 1;
  const session: Record<string, unknown> = {};
  let queued: Promise<unknown> = Promise.resolve();
  writes = [];
  sessionStorage.clear();
  history.replaceState(null, '', '/app');
  Object.defineProperty(CSSStyleSheet.prototype, 'replaceSync', {
    configurable: true,
    value: () => {},
  });
  ({ watchDrafts } = await import('../src/pages/dag/drafts'));
  vi.stubGlobal('navigator', {
    language: 'zh-CN',
    locks: { request: (_key: string, fn: () => unknown) => (queued = queued.then(fn)) },
  });
  vi.stubGlobal('chrome', {
    runtime: {
      sendMessage: async (m: DraftOperation) => {
        if (m.value) writes.push({ key: m.key, value: m.value, expected: m.expected });
        return { ok: true, value: await handleDraft(m, tab) };
      },
    },
    storage: {
      session: {
        get: async (k: string) => ({ [k]: session[k] }),
        set: async (v: Record<string, unknown>) => Object.assign(session, v),
      },
      local: {
        get: async (k: string | string[] | null) =>
          k === null
            ? { ...store }
            : Object.fromEntries([k].flat().map((key) => [key, store[key]])),
        set: async (v: Record<string, unknown>) => Object.assign(store, v),
        remove: async (keys: string | string[]) => {
          for (const k of Array.isArray(keys) ? keys : [keys]) delete store[k];
        },
      },
    },
  });
});
afterEach(async () => {
  controller.abort();
  await settle();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  sessionStorage.clear();
  history.replaceState(null, '', '/');
});
describe('chat drafts', () => {
  it('clears a new-chat draft and rotates the slot even when a host document listener consumes Enter and clears the editor', async () => {
    document.body.innerHTML = '<div class="ql-editor" contenteditable="true"></div>';
    const editor = document.querySelector<HTMLElement>('.ql-editor')!;
    const { sync, canSkipMutation } = watchDrafts(() => 'dag:acct:a', controller.signal);
    sync();
    await settle();
    editor.innerHTML = '<p>已经发出去的消息</p>';
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    const firstKey = Object.keys(store).find((k) => k.startsWith('dag:acct:a:draft:new-'))!;
    expect((store[firstKey] as Draft).text).toBe('已经发出去的消息');
    expect(canSkipMutation(editor)).toBe(true);
    // Simulate Gemini's host document capture listener clearing the editor and stopping propagation.
    document.addEventListener(
      'keydown',
      (event) => {
        editor.innerHTML = '<p><br></p>';
        event.stopImmediatePropagation();
      },
      { capture: true, once: true, signal: controller.signal },
    );
    editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(canSkipMutation(editor)).toBe(false);
    const query = document.createElement('user-query');
    query.innerHTML = '<span class="query-text-line">已经发出去的消息</span>';
    document.body.append(query);
    history.pushState(null, '', '/app/created-1');
    sync();
    await settle();
    expect((store[firstKey] as Draft).text).toBe('');
    // Opening a brand-new chat in the same tab starts clean and does not resurrect the sent prompt.
    query.remove();
    history.pushState(null, '', '/app');
    sync();
    await settle();
    expect(composerText(editor)).toBe('');
  });
  it('restores chat B silently after the host clears a reused editor, without letting host-clear overwrite B or overriding new user input', async () => {
    history.replaceState(null, '', '/app/chat-a');
    store['dag:acct:a:draft:chat-b'] = {
      text: 'B 的草稿',
      at: 50,
      writer: 'older',
    };
    document.body.innerHTML = '<div class="ql-editor" contenteditable="true"></div>';
    const editor = document.querySelector<HTMLElement>('.ql-editor')!;
    const sync = watchDrafts(() => 'dag:acct:a', controller.signal).sync;
    sync();
    await settle();
    editor.innerHTML = '<p>A 的草稿</p>';
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    // Route changes to B while the reused editor still displays A's text.
    history.pushState(null, '', '/app/chat-b');
    sync();
    await settle();
    expect(composerText(editor)).toBe('A 的草稿');
    // Host clears the reused editor and emits an input event before syncing.
    editor.innerHTML = '<p><br></p>';
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    sync();
    await settle();
    expect(composerText(editor)).toBe('B 的草稿');
    expect((store['dag:acct:a:draft:chat-b'] as Draft).text).toBe('B 的草稿');
    expect(document.querySelector('dag-notice')).toBeNull();
    // Switching to C and typing immediately before C finishes restoring keeps the user's new text.
    store['dag:acct:a:draft:chat-c'] = { text: 'C 的旧草稿', at: 60, writer: 'older' };
    history.pushState(null, '', '/app/chat-c');
    editor.innerHTML = '<p><br></p>';
    sync();
    editor.innerHTML = '<p>新敲的字</p>';
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    expect(composerText(editor)).toBe('新敲的字');
    expect((store['dag:acct:a:draft:chat-c'] as Draft).text).toBe('新敲的字');
  });
  it('gives parallel new chats independent slots so sending one never erases the other', async () => {
    document.body.innerHTML = '<div class="ql-editor" contenteditable="true"></div>';
    const editor = document.querySelector<HTMLElement>('.ql-editor')!;
    // Tab 1 writes A and refreshes.
    const tab1 = new AbortController();
    const sync1 = watchDrafts(() => 'dag:acct:a', tab1.signal).sync;
    sync1();
    await settle();
    editor.innerHTML = '<p>新对话 A</p>';
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    const slot1 = sessionStorage.getItem('dag:draft-slot:dag:acct:a')!;
    tab1.abort();
    // A duplicated tab starts with the same page sessionStorage.
    tab = 2;
    editor.innerHTML = '<p><br></p>';
    const tab2 = new AbortController();
    const sync2 = watchDrafts(() => 'dag:acct:a', tab2.signal).sync;
    sync2();
    await settle();
    expect(composerText(editor)).toBe('');
    editor.innerHTML = '<p>新对话 B</p>';
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    const slot2 = sessionStorage.getItem('dag:draft-slot:dag:acct:a')!;
    expect(slot2).not.toBe(slot1);
    tab2.abort();
    // Reload Tab 1: restores A, sends A, clears slot1 while slot2 stays intact.
    tab = 1;
    sessionStorage.setItem('dag:draft-slot:dag:acct:a', slot1);
    editor.innerHTML = '<p><br></p>';
    const sync1Reload = watchDrafts(() => 'dag:acct:a', controller.signal).sync;
    sync1Reload();
    await settle();
    expect(composerText(editor)).toBe('新对话 A');
    editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    editor.innerHTML = '<p><br></p>';
    const q = document.createElement('user-query');
    q.innerHTML = '<span class="query-text-line">新对话 A</span>';
    document.body.append(q);
    history.pushState(null, '', '/app/from-a');
    sync1Reload();
    await settle();
    expect((store['dag:acct:a:draft:' + slot1] as Draft).text).toBe('');
    expect((store['dag:acct:a:draft:' + slot2] as Draft).text).toBe('新对话 B');
  });
  it('persists periodically during continuous typing via max-wait and flushes on pause', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    document.body.innerHTML = '<div class="ql-editor" contenteditable="true"></div>';
    const editor = document.querySelector<HTMLElement>('.ql-editor')!;
    const sync = watchDrafts(() => 'dag:acct:a', controller.signal).sync;
    sync();
    await settle();
    let text = '';
    for (let i = 0; i < 100; i++) {
      text += 'a';
      editor.innerHTML = `<p>${text}</p>`;
      editor.dispatchEvent(new Event('input', { bubbles: true }));
      vi.advanceTimersByTime(100);
    }
    // Before pausing, periodic max-wait writes should already have persisted intermediate lengths.
    const lengthsBeforePause = writes.map((w) => w.value.text.length);
    expect(lengthsBeforePause[0]).toBe(1);
    expect(lengthsBeforePause.length).toBeGreaterThanOrEqual(5);
    expect(lengthsBeforePause.at(-1)!).toBeGreaterThan(50);
    // After pausing 160ms, the full 100-character draft is flushed.
    vi.advanceTimersByTime(160);
    expect(writes.at(-1)!.value.text.length).toBe(100);
  });
  it('preserves a newly typed follow-up draft B when confirmation for A completes late', async () => {
    history.replaceState(null, '', '/app/chat-live');
    document.body.innerHTML = '<div class="ql-editor" contenteditable="true"></div>';
    const editor = document.querySelector<HTMLElement>('.ql-editor')!;
    const sync = watchDrafts(() => 'dag:acct:a', controller.signal).sync;
    sync();
    await settle();
    editor.innerHTML = '<p>消息 A</p>';
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await settle();
    // Host clears editor and user immediately starts writing follow-up B before A renders.
    editor.innerHTML = '<p>下一条 B</p>';
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    const q = document.createElement('user-query');
    q.innerHTML = '<span class="query-text-line">消息 A</span>';
    document.body.append(q);
    sync();
    await settle();
    expect((store['dag:acct:a:draft:chat-live'] as Draft).text).toBe('下一条 B');
  });
  it('restores cursor position in a multiline Quill editor and respects Chinese IME composition', async () => {
    history.replaceState(null, '', '/app/chat-ime');
    store['dag:acct:a:draft:chat-ime'] = {
      text: '第一段\n第二段中间位置',
      at: 100,
      writer: 'prev',
      selection: [7, 7],
    };
    document.body.innerHTML = '<div class="ql-editor" contenteditable="true"></div>';
    const editor = document.querySelector<HTMLElement>('.ql-editor')!;
    const sync = watchDrafts(() => 'dag:acct:a', controller.signal).sync;
    sync();
    await settle();
    expect(composerText(editor)).toBe('第一段\n第二段中间位置');
    // Focusing programmatically restores the saved caret in paragraph 2.
    editor.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    const sel = window.getSelection()!;
    expect(sel.rangeCount).toBe(1);
    const secondLine = editor.children[1].firstChild!;
    expect(sel.anchorNode).toBe(secondLine);
    expect(sel.anchorOffset).toBe(3);
    // Enter during Chinese IME composition neither triggers send nor saves intermediate pinyin.
    const writeCountBeforeIme = writes.length;
    editor.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    editor.innerHTML = '<p>第一段</p><p>第二段中间位置nihao</p>';
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    editor.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }),
    );
    await settle();
    expect(writes.length).toBe(writeCountBeforeIme);
    // Committing composition saves the final Chinese characters.
    editor.innerHTML = '<p>第一段</p><p>第二段中间位置你好</p>';
    editor.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    await settle();
    expect((store['dag:acct:a:draft:chat-ime'] as Draft).text).toBe('第一段\n第二段中间位置你好');
  });
  it('claims the released new-chat draft once, including when the second tab inherits the first slot', async () => {
    const legacy = { text: '升级前未发送', at: 80, writer: 'old' };
    store['dag:acct:a:draft:new'] = legacy;
    const first = (await handleDraft({ key: 'dag:acct:a:draft:new', op: 'read' }, 1)) as {
      draft: Draft;
      slot: string;
    };
    const duplicate = (await handleDraft(
      { key: 'dag:acct:a:draft:new', op: 'read', hint: first.slot },
      2,
    )) as { draft?: Draft; slot: string };
    expect(first.draft).toEqual(legacy);
    expect(duplicate.draft).toBeUndefined();
    expect(duplicate.slot).not.toBe(first.slot);
    expect((store['dag:acct:a:draft:new'] as Draft).text).toBe('');
  });

  it.each(['before route', 'after route', 'before query'])(
    'preserves the follow-up on reload when confirmation arrives %s',
    async (order) => {
      document.body.innerHTML = '<div class="ql-editor" contenteditable="true"></div>';
      const box = document.querySelector<HTMLElement>('.ql-editor')!;
      let sync = watchDrafts(() => 'dag:acct:a', controller.signal).sync;
      sync();
      await settle();
      const type = (text: string) => {
        box.textContent = text;
        box.dispatchEvent(new Event('input', { bubbles: true }));
      };
      type('first');
      box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      box.replaceChildren();
      if (order !== 'before route') type('next unsent');
      if (order === 'before query') {
        history.pushState(null, '', '/app/thread');
        sync();
      }
      const query = document.createElement('user-query');
      query.textContent = 'first';
      document.body.append(query);
      if (order === 'before route') {
        sync();
        type('next unsent');
      }
      history.replaceState(null, '', '/app/thread');
      sync();
      await settle();
      controller.abort();
      box.replaceChildren();
      controller = new AbortController();
      sync = watchDrafts(() => 'dag:acct:a', controller.signal).sync;
      sync();
      await settle();
      expect(composerText(box)).toBe('next unsent');
      expect(store['dag:acct:a:unconfirmed-drafts']).toEqual([]);
    },
  );

  it('keeps the pending submission accessible when a history row matches only its first letter', async () => {
    const text = 'A long prompt with a different ending';
    document.body.innerHTML = '<div class="ql-editor" contenteditable="true"></div>';
    const box = document.querySelector<HTMLElement>('.ql-editor')!;
    const sync = watchDrafts(() => 'dag:acct:a', controller.signal).sync;
    sync();
    await settle();
    box.textContent = text;
    box.dispatchEvent(new Event('input', { bubbles: true }));
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    box.textContent = 'follow-up';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    history.pushState(null, '', '/app/history');
    box.replaceChildren();
    const query = document.createElement('user-query');
    query.textContent = 'A';
    document.body.append(query);
    sync();
    await settle();
    expect(store['dag:acct:a:unconfirmed-drafts']).toMatchObject([{ text }]);
    const slot = sessionStorage.getItem('dag:draft-slot:dag:acct:a');
    expect(store['dag:acct:a:draft:' + slot]).toMatchObject({ text: 'follow-up' });
    expect(store['dag:acct:a:draft:history']).toBeUndefined();
  });

  it('quarantines the new-chat slot while keeping unconfirmed recovery intact when opening an existing chat with identical text', async () => {
    document.body.innerHTML =
      '<div class="ql-editor" contenteditable="true"></div><a href="/app/history">History</a>';
    const box = document.querySelector<HTMLElement>('.ql-editor')!;
    const sync = watchDrafts(() => 'dag:acct:a', controller.signal).sync;
    sync();
    await settle();
    const originalSlot = sessionStorage.getItem('dag:draft-slot:dag:acct:a')!;
    box.textContent = 'same wording';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    history.pushState(null, '', '/app/history');
    box.replaceChildren();
    const query = document.createElement('user-query');
    query.textContent = 'same wording';
    document.body.append(query);
    sync();
    await settle();
    const rotatedSlot = sessionStorage.getItem('dag:draft-slot:dag:acct:a')!;
    expect(rotatedSlot).not.toBe(originalSlot);
    expect(store['dag:acct:a:unconfirmed-drafts']).toMatchObject([{ text: 'same wording' }]);
    // Returning to a fresh /app conversation must not resurrect the already-submitted prompt.
    query.remove();
    history.pushState(null, '', '/app');
    sync();
    await settle();
    expect(composerText(box)).toBe('');
  });

  it('never leaks an in-flight sent prompt when immediately clicking New chat or when @mention chips alter bubble text', async () => {
    document.body.innerHTML =
      '<a data-test-id="new-chat-button" href="/app">New chat</a><div class="ql-editor" contenteditable="true"></div>';
    const newBtn = document.querySelector<HTMLAnchorElement>('[data-test-id="new-chat-button"]')!;
    newBtn.onclick = (e) => e.preventDefault();
    const box = document.querySelector<HTMLElement>('.ql-editor')!;
    const sync = watchDrafts(() => 'dag:acct:a', controller.signal).sync;
    sync();
    await settle();
    box.innerHTML = '<p>刚发出去马上点新对话</p>';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    box.innerHTML = '<p><br></p>';
    // User immediately clicks "New chat" before confirmation completes.
    newBtn.click();
    sync();
    await settle();
    expect(composerText(box)).toBe('');

    // Now send a prompt with @mention chip prefix where rendered user-query omits the @mention token.
    box.innerHTML = '<p>@GitHub MCP Server 请帮我审查这个仓库的草稿状态机实现细节</p>';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    box.innerHTML = '<p><br></p>';
    window.dispatchEvent(new CustomEvent('dag-stream-send'));
    const q = document.createElement('user-query');
    q.innerHTML = '<span class="query-text-line">请帮我审查这个仓库的草稿状态机实现细节</span>';
    document.body.append(q);
    history.pushState(null, '', '/app/chip-thread');
    sync();
    await settle();
    expect(store['dag:acct:a:unconfirmed-drafts']).toMatchObject([
      { text: '刚发出去马上点新对话' },
    ]);
    q.remove();
    history.pushState(null, '', '/app');
    sync();
    await settle();
    expect(composerText(box)).toBe('');
  });

  it('quarantines an unconfirmed send after 6s timeout with a recovery notice and avoids storage.local.get(null) once indexed', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    document.body.innerHTML = '<div class="ql-editor" contenteditable="true"></div>';
    const box = document.querySelector<HTMLElement>('.ql-editor')!;
    const sync = watchDrafts(() => 'dag:acct:a', controller.signal).sync;
    sync();
    await vi.advanceTimersByTimeAsync(10);
    const firstSlot = sessionStorage.getItem('dag:draft-slot:dag:acct:a')!;
    box.innerHTML = '<p>断网时发出的消息</p>';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    await vi.advanceTimersByTimeAsync(200);
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    box.innerHTML = '<p><br></p>';
    await vi.advanceTimersByTimeAsync(6100);
    expect(sessionStorage.getItem('dag:draft-slot:dag:acct:a')).not.toBe(firstSlot);
    expect((store['dag:acct:a:draft:' + firstSlot] as Draft).text).toBe('');
    expect(store['dag:acct:a:unconfirmed-drafts']).toMatchObject([{ text: '断网时发出的消息' }]);
    expect(document.querySelector('dag-notice')).not.toBeNull();

    // Verify steady-state storeDraft uses O(1) index instead of get(null).
    const getSpy = vi.spyOn(chrome.storage.local, 'get');
    await storeDraft('dag:acct:a:draft:new-indexed', {
      text: 'steady',
      at: Date.now() + 99999,
      writer: 'w',
    });
    expect(getSpy.mock.calls.some((args) => args[0] === null)).toBe(false);
  });

  it('a selection change can neither overwrite a newer draft nor revive sent text', async () => {
    history.replaceState(null, '', '/app/thread');
    const key = 'dag:acct:a:draft:thread';
    store[key] = { text: 'old', at: 10, writer: 'old-tab' };
    document.body.innerHTML = '<div class="input-area"><textarea></textarea></div>';
    const box = document.querySelector('textarea')!;
    const sync = watchDrafts(() => 'dag:acct:a', controller.signal).sync;
    sync();
    await settle();
    box.focus();
    store[key] = { text: 'new from other tab', at: 20, writer: 'other' };
    box.setSelectionRange(1, 1);
    document.dispatchEvent(new Event('selectionchange'));
    window.dispatchEvent(new Event('pagehide'));
    await settle();
    expect(store[key]).toMatchObject({ text: 'new from other tab' });
    box.value = 'send me';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    box.value = '';
    document.dispatchEvent(new Event('selectionchange'));
    const q = document.createElement('user-query');
    q.textContent = 'send me';
    document.body.append(q);
    sync();
    window.dispatchEvent(new Event('pagehide'));
    await settle();
    expect(store[key]).toMatchObject({ text: '' });
  });

  it('resumes a pending restore after cancelling an empty IME composition', async () => {
    history.replaceState(null, '', '/app/thread');
    const key = 'dag:acct:a:draft:thread';
    store[key] = { text: '之前的正文', at: 10, writer: 'prev' };
    document.body.innerHTML = '<div class="ql-editor" contenteditable="true"></div>';
    const box = document.querySelector<HTMLElement>('.ql-editor')!;
    const sync = watchDrafts(() => 'dag:acct:a', controller.signal).sync;
    sync();
    box.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    await settle();
    box.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    box.dispatchEvent(new InputEvent('input', { bubbles: true }));
    await settle();
    expect(composerText(box)).toBe('之前的正文');
    expect(store[key]).toMatchObject({ text: '之前的正文', at: 10 });
  });
  it('prunes expired cleared new-chat tombstones and bounds active per-tab new drafts', async () => {
    const now = 10_000_000_000;
    // Seed 2 expired tombstones and 25 active new drafts.
    store['dag:acct:a:draft:new-old-empty'] = {
      text: '',
      at: now - 48 * 60 * 60 * 1000,
      writer: 'w',
    };
    store['dag:acct:a:draft:new-recent-empty'] = {
      text: '',
      at: now - 60 * 1000,
      writer: 'w',
    };
    for (let i = 0; i < 25; i++) {
      store[`dag:acct:a:draft:new-tab-${i}`] = {
        text: `draft ${i}`,
        at: now - 1000 + i,
        writer: 'w',
      };
    }
    await storeDraft('dag:acct:a:draft:new-current', { text: 'current', at: now, writer: 'w' });
    await settle();
    expect(store['dag:acct:a:draft:new-old-empty']).toBeUndefined();
    expect(store['dag:acct:a:draft:new-recent-empty']).toBeDefined();
    const remainingActive = Object.entries(store).filter(
      ([k, v]) => k.startsWith('dag:acct:a:draft:new-') && Boolean((v as Draft).text),
    );
    expect(remainingActive.length).toBe(24);
    expect(store['dag:acct:a:draft:new-current']).toBeDefined();
  });

  it('preserves a newly typed draft B in the same tab slot when prior send A times out unconfirmed', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    document.body.innerHTML = '<div class="ql-editor" contenteditable="true"></div>';
    const box = document.querySelector<HTMLElement>('.ql-editor')!;
    const sync = watchDrafts(() => 'dag:acct:a', controller.signal).sync;
    sync();
    await vi.advanceTimersByTimeAsync(10);
    const firstSlot = sessionStorage.getItem('dag:draft-slot:dag:acct:a')!;

    box.innerHTML = '<p>消息 A</p>';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    await vi.advanceTimersByTimeAsync(200);
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    box.innerHTML = '<p><br></p>';

    // User immediately types unsent draft B while A is still awaiting confirmation.
    await vi.advanceTimersByTimeAsync(500);
    box.innerHTML = '<p>紧接着输入的未发送草稿 B</p>';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    await vi.advanceTimersByTimeAsync(6100);

    // Tab stays bound to firstSlot so reloading restores B, while A remains in recovery.
    expect(sessionStorage.getItem('dag:draft-slot:dag:acct:a')).toBe(firstSlot);
    expect(store['dag:acct:a:draft:' + firstSlot]).toMatchObject({
      text: '紧接着输入的未发送草稿 B',
    });
    expect(store['dag:acct:a:unconfirmed-drafts']).toMatchObject([{ text: '消息 A' }]);

    controller.abort();
    controller = new AbortController();
    document.body.innerHTML = '<div class="ql-editor" contenteditable="true"></div>';
    const reloadedBox = document.querySelector<HTMLElement>('.ql-editor')!;
    const syncReloaded = watchDrafts(() => 'dag:acct:a', controller.signal).sync;
    syncReloaded();
    await vi.advanceTimersByTimeAsync(20);
    expect(composerText(reloadedBox)).toBe('紧接着输入的未发送草稿 B');
  });

  it('deduplicates paired Enter keydown and form submit triggers without throwing TypeError and commits promote atomically', async () => {
    document.body.innerHTML = '<form><div class="input-area"><textarea></textarea></div></form>';
    const form = document.querySelector('form')!;
    const box = document.querySelector('textarea')!;
    const sync = watchDrafts(() => 'dag:acct:a', controller.signal).sync;
    sync();
    await settle();

    box.value = '双重触发测试';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(() => sync()).not.toThrow();

    // User types follow-up draft before new thread route arrives; promote writes both keys in one set() call.
    box.value = '路由建立前的后续草稿';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    const setSpy = vi.spyOn(chrome.storage.local, 'set');
    const q = document.createElement('user-query');
    q.textContent = '双重触发测试';
    document.body.append(q);
    history.pushState(null, '', '/app/promoted-thread');
    sync();
    await settle();

    expect(
      setSpy.mock.calls.some(([arg]) => {
        const keys = Object.keys(arg as object);
        return (
          keys.includes('dag:acct:a:draft:promoted-thread') &&
          keys.some((k) => k.startsWith('dag:acct:a:draft:new-'))
        );
      }),
    ).toBe(true);
    expect(store['dag:acct:a:draft:promoted-thread']).toMatchObject({
      text: '路由建立前的后续草稿',
    });
  });
});

describe('draft editing across navigation and send events', () => {
  const owner = 'dag:acct:a';
  const thread = owner + ':draft:a';
  const other = owner + ':draft:b';
  const pending = owner + ':unconfirmed-drafts';

  async function start() {
    vi.useFakeTimers();
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    history.replaceState(null, '', '/app/a');
    document.body.innerHTML = '<div class="ql-editor" contenteditable="true"><p><br></p></div>';
    const box = document.querySelector<HTMLElement>('.ql-editor')!;
    const watcher = watchDrafts(() => owner, controller.signal);
    watcher.sync();
    await settle();
    const input = (text: string, inputType = 'insertText') => {
      box.textContent = text;
      box.dispatchEvent(new InputEvent('input', { bubbles: true, inputType }));
    };
    const enter = () =>
      box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    return { ...watcher, box, input, enter };
  }

  it('switches an unchanged reused editor even if Gemini never resets it, including a blank destination', async () => {
    store[other] = { text: '草稿 B', at: 10, writer: 'prev' };
    const { sync, box, input } = await start();
    input('草稿');
    input('草稿 A');
    history.pushState(null, '', '/app/b');
    sync();
    await vi.advanceTimersByTimeAsync(100);
    expect(composerText(box)).toBe('草稿 B');
    expect(store[thread]).toMatchObject({ text: '草稿 A' });
    history.pushState(null, '', '/app/c');
    sync();
    await vi.advanceTimersByTimeAsync(100);
    expect(composerText(box)).toBe('');
    expect(store[other]).toMatchObject({ text: '草稿 B' });
    expect(store[owner + ':draft:c']).toBeUndefined();
    history.pushState(null, '', '/app/a');
    sync();
    await settle();
    expect(composerText(box)).toBe('草稿 A');
  });

  it('respects edits, host-provided text and rapid route changes before a draft can be swapped in', async () => {
    store[other] = { text: '草稿 B', at: 10, writer: 'prev' };
    const { sync, box, input } = await start();
    input('草稿 A');
    history.pushState(null, '', '/app/b');
    sync();
    history.pushState(null, '', '/app/c');
    sync();
    input('正在写 C');
    await vi.advanceTimersByTimeAsync(200);
    expect(composerText(box)).toBe('正在写 C');
    history.pushState(null, '', '/app/b');
    sync();
    box.textContent = 'Gemini 自己填的文字';
    await vi.advanceTimersByTimeAsync(200);
    expect(composerText(box)).toBe('Gemini 自己填的文字');
    expect(store[other]).toMatchObject({ text: '草稿 B' });
    input('', 'deleteContentBackward');
    await vi.advanceTimersByTimeAsync(200);
    expect(store[other]).toMatchObject({ text: '' });
    expect(composerText(box)).toBe('');
  });

  it('survives a late host reset just after restore, but never undoes a user deletion', async () => {
    store[thread] = { text: '没写完', at: 10, writer: 'prev' };
    const { box, input, sync } = await start();
    expect(composerText(box)).toBe('没写完');
    box.replaceChildren();
    box.dispatchEvent(new Event('input', { bubbles: true }));
    sync();
    await settle();
    expect(composerText(box)).toBe('没写完');
    input('', 'deleteByCut');
    sync();
    await vi.advanceTimersByTimeAsync(200);
    expect(composerText(box)).toBe('');
    expect(store[thread]).toMatchObject({ text: '' });
  });

  it('flushes A before the host clears a reused editor in its navigation handler', async () => {
    store[other] = { text: 'B 还没写完', at: 5, writer: 'prev' };
    const { sync, box, input } = await start();
    input('落下');
    input('落下的最后一个字');
    const link = document.createElement('a');
    link.href = '/app/b';
    link.onclick = (event) => {
      event.preventDefault();
      box.replaceChildren();
      box.dispatchEvent(new Event('input', { bubbles: true }));
      history.pushState(null, '', link.href);
    };
    document.body.append(link);
    link.click();
    sync();
    await settle();
    expect(store[thread]).toMatchObject({ text: '落下的最后一个字' });
    expect(composerText(box)).toBe('B 还没写完');
  });

  it('will not clear an outgoing draft that was never stored or has an embedded chip', async () => {
    const { sync, box, input } = await start();
    input('本地独有的草稿');
    await settle();
    store[thread] = { text: '来自另一个标签页', at: Date.now(), writer: 'other' };
    history.pushState(null, '', '/app/b');
    sync();
    await vi.advanceTimersByTimeAsync(100);
    expect(composerText(box)).toBe('本地独有的草稿');
    input('有附件的草稿');
    box.append(document.createElement('img'));
    history.pushState(null, '', '/app/c');
    sync();
    await vi.advanceTimersByTimeAsync(100);
    expect(box.querySelector('img')).not.toBeNull();
    expect(composerText(box)).toBe('有附件的草稿');
  });

  it('opens recovery from the timeout, protects IME and typing, and puts a copy back as a new revision', async () => {
    const { box, enter, input, recovery } = await start();
    const copy = '第一行\n\n继续';
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function () {
      this.open = false;
      this.dispatchEvent(new Event('close'));
    };
    input(copy);
    enter();
    box.replaceChildren();
    await vi.advanceTimersByTimeAsync(6100);
    document.querySelector('dag-notice')!.shadowRoot!.querySelector('button')!.click();
    await settle();
    const putBack = () =>
      document
        .querySelector('dag-dialog')!
        .shadowRoot!.querySelector<HTMLButtonElement>('button[aria-label="放回输入框"]')!
        .click();
    box.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    putBack();
    expect(composerText(box)).toBe('');
    box.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    putBack();
    await settle();
    expect(document.activeElement).toBe(box);
    expect(composerText(box)).toBe(copy);
    expect(window.getSelection()?.anchorOffset).toBe(2);
    expect(store[thread]).toMatchObject({ text: copy });
    expect((store[thread] as Draft).at).toBeGreaterThan((store[pending] as Draft[])[0].at);
    input('继续输入');
    await recovery.open();
    putBack();
    expect(composerText(box)).toBe('继续输入');
    expect(store[pending]).toMatchObject([{ text: copy }]);
  });

  it('ignores the stop button, disabled send and a native newline instead of reporting failed sends', async () => {
    const { box, input, enter } = await start();
    input('不要发');
    box.insertAdjacentHTML(
      'afterend',
      '<div class="send-button-container"><button data-test-id="stop-response-button"><span>stop</span></button><button aria-disabled="true">send</button></div>',
    );
    document.querySelector('span')!.click();
    document.querySelectorAll('button')[1].click();
    await settle();
    expect(store[pending]).toBeUndefined();
    enter();
    input('不要发\n', 'insertParagraph');
    await vi.advanceTimersByTimeAsync(6100);
    expect(store[thread]).toMatchObject({ text: '不要发\n' });
    expect(store[pending]).toEqual([]);
    expect(document.querySelector('dag-notice')).toBeNull();
  });

  it('keeps a prompt in place when Enter was intercepted and the editor never cleared', async () => {
    const { input, enter } = await start();
    input('拦截了回车');
    enter();
    await vi.advanceTimersByTimeAsync(6100);
    expect(store[thread]).toMatchObject({ text: '拦截了回车' });
    expect(store[pending]).toEqual([]);
    expect(document.querySelector('dag-notice')).toBeNull();
  });

  it('does not scan the transcript per keystroke while awaiting the previous turn', async () => {
    const { box, input, enter, sync, canSkipMutation } = await start();
    input('A');
    enter();
    box.replaceChildren();
    sync();
    const scan = vi.spyOn(document, 'querySelectorAll');
    for (let i = 1; i <= 20; i++) {
      input('B'.repeat(i));
      expect(canSkipMutation(box)).toBe(true);
    }
    expect(scan.mock.calls.some(([selector]) => selector.includes('user-query'))).toBe(false);
    const question = document.createElement('user-query');
    question.textContent = 'A';
    document.body.append(question);
    expect(canSkipMutation(question)).toBe(false);
    sync();
    await settle();
    expect(store[pending]).toEqual([]);
    expect(store[thread]).toMatchObject({ text: 'B'.repeat(20) });
  });

  it('does not resurrect a cleared submission on a fast reload before the timeout', async () => {
    const { box, input, enter } = await start();
    input('原消息');
    enter();
    box.replaceChildren();
    window.dispatchEvent(new PageTransitionEvent('pagehide'));
    await settle();
    expect(store[pending]).toMatchObject([{ text: '原消息' }]);
    expect(store[thread]).toMatchObject({ text: '' });
  });

  it.each(['late reset', 'old prompt', 'DOM reset', 'before confirmation'])(
    'keeps the follow-up visible and saved through a host %s',
    async (order) => {
      const { box, input, enter, sync } = await start();
      input('发出去的 A');
      enter();
      box.replaceChildren();
      sync();
      input('下一条 B');
      input('下一条 B，刚写的最后几个字');
      const confirm = () => {
        document.body.insertAdjacentHTML('beforeend', '<user-query>发出去的 A</user-query>');
        sync();
      };
      if (order !== 'before confirmation') confirm();
      box.textContent = order === 'old prompt' ? '发出去的 A' : '';
      if (order !== 'DOM reset') box.dispatchEvent(new Event('input', { bubbles: true }));
      if (order === 'before confirmation') confirm();
      sync();
      await vi.advanceTimersByTimeAsync(200);
      expect(composerText(box)).toBe('下一条 B，刚写的最后几个字');
      expect(store[thread]).toMatchObject({ text: '下一条 B，刚写的最后几个字' });
      expect(store[pending]).toEqual([]);
      input('', 'deleteContentBackward');
      sync();
      await vi.advanceTimersByTimeAsync(250);
      expect(composerText(box)).toBe('');
      expect(store[thread]).toMatchObject({ text: '' });
    },
  );

  it('does not save a synthetic echo of the confirmed prompt as a new draft', async () => {
    const { box, input, enter, sync } = await start();
    input('已经发送了');
    enter();
    box.replaceChildren();
    document.body.insertAdjacentHTML('beforeend', '<user-query>已经发送了</user-query>');
    sync();
    box.textContent = '已经发送了';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    await vi.advanceTimersByTimeAsync(200);
    expect(composerText(box)).toBe('');
    expect(store[thread]).toMatchObject({ text: '' });
  });

  it('keeps a follow-up written on the new URL when the host resets before showing the first turn', async () => {
    const { box, input, enter, sync } = await start();
    history.pushState(null, '', '/app');
    sync();
    await settle();
    input('发出去的 A');
    enter();
    box.replaceChildren();
    sync();
    history.pushState(null, '', '/app/b');
    sync();
    input('刚开始写 B');
    box.replaceChildren();
    box.dispatchEvent(new Event('input', { bubbles: true }));
    document.body.insertAdjacentHTML('beforeend', '<user-query>发出去的 A</user-query>');
    sync();
    await vi.advanceTimersByTimeAsync(250);
    expect(composerText(box)).toBe('刚开始写 B');
    expect(store[other]).toMatchObject({ text: '刚开始写 B' });
    expect(store[pending]).toEqual([]);
  });

  it('does not discard the only saved draft if the unconfirmed copy could not be stored', async () => {
    const { box, input, enter } = await start();
    input('没有备份');
    await settle();
    vi.spyOn(chrome.runtime, 'sendMessage').mockRejectedValueOnce(new Error('No space'));
    enter();
    box.replaceChildren();
    await vi.advanceTimersByTimeAsync(6100);
    expect(store[thread]).toMatchObject({ text: '没有备份' });
    expect(store[pending]).toBeUndefined();
    expect(document.querySelector('dag-notice')?.shadowRoot?.querySelector('button')).toBeFalsy();
  });

  it.each(['input', 'beforeinput'])(
    'keeps an identical follow-up after observing the reset via %s',
    async (event) => {
      const { sync, box, input, enter } = await start();
      input('再来一次');
      enter();
      window.dispatchEvent(new CustomEvent('dag-stream-send'));
      if (event === 'input') input('');
      else {
        box.replaceChildren();
        box.dispatchEvent(
          new InputEvent('beforeinput', { bubbles: true, inputType: 'insertFromPaste' }),
        );
      }
      input('再来一次');
      document.body.insertAdjacentHTML('beforeend', '<user-query>再来一次</user-query>');
      sync();
      await vi.advanceTimersByTimeAsync(6100);
      expect(store[thread]).toMatchObject({ text: '再来一次' });
      expect(store[pending]).toEqual([]);
    },
  );
});
