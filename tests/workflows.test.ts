import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { applyFolderChange, emptyFolders, type FolderChange } from '../src/pages/dag/folders';
import { scopes } from '../src/pages/dag/account';
import type { Draft } from '../src/pages/dag/draft-store';
import { composerText, turns } from '../src/pages/dag/gemini';
const lifetime = () => new AbortController();
let controller: AbortController;
let store: Record<string, unknown>;
let pending: unknown;
let listeners: Set<(v: object, area: string) => void>;
const settle = () => new Promise<void>((r) => queueMicrotask(r));
beforeEach(() => {
  controller = lifetime();
  store = {};
  pending = null;
  listeners = new Set();
  history.replaceState(null, '', '/app');
  Object.defineProperty(CSSStyleSheet.prototype, 'replaceSync', {
    configurable: true,
    value: () => {},
  });
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('chrome', {
    runtime: {
      sendMessage: async (m: {
        kind: string;
        value?: unknown;
        key: string;
        change?: FolderChange;
        expected?: Draft;
      }) => {
        if (m.kind === 'pending') {
          if ('value' in m) pending = m.value;
          return { ok: true, value: pending };
        }
        if (m.kind === 'folders') {
          const data = store[m.key] ?? emptyFolders();
          const value = m.change
            ? applyFolderChange(data as ReturnType<typeof emptyFolders>, m.change)
            : data;
          if (m.change) store[m.key] = value;
          return { ok: true, value };
        }
        if (m.kind === 'draft') {
          const old = store[m.key] as Draft | undefined;
          if (!m.expected || old?.at === m.expected.at) store[m.key] = m.value;
          return { ok: true };
        }
      },
    },
    storage: {
      local: {
        get: async (k: string) => ({ [k]: store[k] }),
        set: async (v: object) => Object.assign(store, v),
      },
      onChanged: {
        addListener: (f: (v: object, area: string) => void) => listeners.add(f),
        removeListener: (f: (v: object, area: string) => void) => listeners.delete(f),
      },
    },
  });
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    width: 200,
    height: 30,
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: 200,
    bottom: 30,
    toJSON: () => ({}),
  });
  HTMLElement.prototype.scrollIntoView = () => {};
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.dispatchEvent(new Event('close'));
  };
  HTMLElement.prototype.showPopover = function () {};
  HTMLElement.prototype.hidePopover = function () {};
});
afterEach(() => {
  controller.abort();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  history.replaceState(null, '', '/');
});
it('restores multiline Quill drafts, respects existing input, and clears only after the matching prompt appears', async () => {
  const { watchDrafts } = await import('../src/pages/dag/drafts');
  const key = 'dag:acct:a:draft:new';
  store[key] = { text: '第一段  \n\n最后一行 ', at: 100, writer: 'previous' };
  document.body.innerHTML =
    '<div class="ql-editor" contenteditable="true"></div><button data-test-id="send-button"></button>';
  const sync = watchDrafts(() => 'dag:acct:a', controller.signal);
  sync();
  await settle();
  const input = document.querySelector<HTMLElement>('.ql-editor')!;
  expect(composerText(input)).toBe('第一段  \n\n最后一行 ');
  input.innerHTML = '<p>新草稿</p>';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
  document.querySelector('button')!.click();
  sync();
  expect((store[key] as Draft).text).toBe('新草稿');
  input.replaceChildren();
  const q = document.createElement('user-query');
  q.innerHTML =
    '<span class="cdk-visually-hidden">You said</span><span class="query-text-line">新草稿</span>';
  document.body.append(q);
  history.pushState(null, '', '/app/created');
  sync();
  await settle();
  expect((store[key] as Draft).text).toBe('');
  const next = document.createElement('div');
  next.className = 'ql-editor';
  next.setAttribute('contenteditable', 'true');
  next.textContent = 'Gemini 原有的输入';
  input.replaceWith(next);
  store['dag:acct:a:draft:created'] = { text: '旧草稿', at: 99, writer: 'older' };
  sync();
  await settle();
  expect(next.textContent).toBe('Gemini 原有的输入');
});
it('associates the actual submitted first prompt with its folder, preserving native Recents', async () => {
  const { createSidebar } = await import('../src/pages/dag/sidebar');
  const scope = scopes('/app', 'a@example.org', {}, false);
  const key = scope.folder!;
  store[key] = applyFolderChange(emptyFolders(), {
    type: 'create',
    id: 'f',
    name: '研究',
    parent: null,
  });
  document.body.innerHTML =
    '<bard-sidenav><side-navigation-content><a aria-label="New chat" href="/app"></a><conversations-list></conversations-list></side-navigation-content></bard-sidenav><div class="ql-editor" contenteditable="true"><p>记录这个问题</p></div><button data-test-id="send-button"></button>';
  document.querySelector('a')!.onclick = (e) => e.preventDefault();
  const sidebar = createSidebar(
    () => scope,
    () => [],
    controller.signal,
  );
  sidebar.sync();
  await settle();
  await settle();
  const root = document.querySelector('dag-folders')!.shadowRoot!;
  root.querySelector<HTMLButtonElement>('[aria-label="研究的操作"]')!.click();
  root.querySelector<HTMLButtonElement>('[aria-label="在这里开新对话"]')!.click();
  await settle();
  await settle();
  document.querySelector<HTMLButtonElement>('[data-test-id="send-button"]')!.click();
  history.pushState(null, '', '/app/wrong');
  const question = document.createElement('user-query');
  question.innerHTML = '<span class="query-text-line">other</span>';
  document.body.append(question);
  sidebar.sync();
  await settle();
  expect((store[key] as ReturnType<typeof emptyFolders>).folderContents.f).toEqual([]);
  history.pushState(null, '', '/app/right');
  question.querySelector('span')!.textContent = '记录这个问题';
  document.querySelector('conversations-list')!.innerHTML = '<a href="/app/right">研究笔记</a>';
  sidebar.sync();
  await settle();
  await settle();
  await settle();
  expect((store[key] as ReturnType<typeof emptyFolders>).folderContents.f[0]).toMatchObject({
    conversationId: 'right',
    title: '研究笔记',
  });
  expect(document.querySelector('a[href="/app/right"]')).toBeTruthy();
  expect(pending).toBeNull();
});
it('selects a saved native model ID on a new chat and verifies the site-selected ID', async () => {
  const { manageModel } = await import('../src/pages/dag/model');
  const key = 'dag:acct:a:model';
  store[key] = { id: 'neon', label: 'Deeper analysis' };
  document.body.innerHTML =
    '<button data-test-id="bard-mode-menu-button">Carbon</button><div class="ql-editor" contenteditable="true"></div>';
  let selected = 'carbon',
    opens = 0;
  const trigger = document.querySelector('button')!;
  trigger.onclick = () => {
    const old = document.querySelector('[role="menu"]');
    if (old) {
      old.remove();
      return;
    }
    opens++;
    const list = document.createElement('div');
    list.setAttribute('role', 'menu');
    for (const id of ['neon', 'carbon']) {
      const item = document.createElement('gem-menu-item');
      item.dataset.modeId = id;
      item.setAttribute('aria-checked', String(selected === id));
      item.onclick = () => {
        selected = id;
        list.remove();
        trigger.textContent = id;
      };
      list.append(item);
    }
    document.body.append(list);
  };
  const m = manageModel(() => 'dag:acct:a', controller.signal);
  m.sync();
  await vi.waitFor(() => expect(selected).toBe('neon'));
  await vi.waitFor(() => expect(document.querySelector('[role="menu"]')).toBeNull());
  expect(opens).toBe(2);
  selected = 'carbon';
  m.sync();
  await settle();
  expect(selected).toBe('carbon');
  history.pushState(null, '', '/app/existing');
  m.sync();
  await settle();
  expect(opens).toBe(2);
});
it('only confirms the selected native row and aborts on account change before confirmation', async () => {
  const { deleteNative } = await import('../src/pages/dag/delete');
  document.body.innerHTML =
    '<bard-sidenav><li><a href="/app/a">First</a><button data-test-id="actions-menu-button"></button></li><li><a href="/app/b">Keep</a></li></bard-sidenav>';
  const row = document.querySelector('li')!;
  const trigger = row.querySelector('button')!;
  let scope = true,
    flip = true,
    confirmed = 0;
  trigger.onclick = () => {
    const menu = document.createElement('div');
    menu.setAttribute('role', 'menu');
    menu.innerHTML = '<button data-test-id="delete-button">Delete</button>';
    menu.querySelector('button')!.onclick = () => {
      menu.remove();
      const dialog = document.createElement('div');
      dialog.setAttribute('role', 'dialog');
      dialog.innerHTML = '<button data-test-id="confirm-delete-button">Delete</button>';
      dialog.querySelector('button')!.onclick = () => {
        confirmed++;
        row.remove();
        dialog.remove();
      };
      document.body.append(dialog);
      if (flip) scope = false;
    };
    document.body.append(menu);
  };
  const ref = { conversationId: 'a', url: '/app/a', title: 'First', addedAt: 1 };
  await expect(deleteNative(ref, '', () => scope)).rejects.toThrow(/帐号/);
  expect(confirmed).toBe(0);
  document.querySelector('[role="dialog"]')!.remove();
  scope = true;
  flip = false;
  await deleteNative(ref, '', () => scope);
  expect(confirmed).toBe(1);
  expect(document.querySelector('a[href="/app/b"]')).toBeTruthy();
});
it('reads current and weekly usage in the React official page including the direction of the percentage', async () => {
  const { usageRoot, readUsage } = await import('../src/pages/dag/quota');
  document.body.innerHTML =
    '<section><h1>Usage limits</h1><ul><li data-testid="current-usage"><strong>23% used</strong><span>Resets at 11 AM</span></li><li data-testid="weekly-usage"><strong>81% remaining</strong></li></ul></section>';
  expect(readUsage(usageRoot()!)).toEqual({
    daily: { percent: '已用 23%', detail: 'Resets at 11 AM' },
    weekly: { percent: '剩余 81%', detail: '' },
  });
});

it('records a confirmed new prompt and only notifies for a completed background answer', async () => {
  const { messageTools } = await import('../src/pages/dag/times');
  const kinds: string[] = [];
  vi.stubGlobal('chrome', {
    ...chrome,
    runtime: {
      sendMessage: async (message: { kind: string }) => {
        kinds.push(message.kind);
        return { ok: true };
      },
    },
  });
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  const sync = messageTools(() => 'dag:acct:a', controller.signal);
  history.replaceState(null, '', '/app/chat');
  document.body.innerHTML =
    '<div class="ql-editor" contenteditable="true"><p>新问题</p></div><button data-test-id="send-button"></button><user-query><p class="query-text-line">旧问题</p></user-query>';
  sync(turns(), true, true);
  document.querySelector('button')!.click();
  const q = document.createElement('user-query');
  q.innerHTML = '<p class="query-text-line">新问题</p>';
  document.body.append(q);
  const stop = document.createElement('button');
  stop.dataset.testId = 'stop-response-button';
  document.body.append(stop);
  sync(turns(), true, true);
  const answer = document.createElement('model-response');
  answer.innerHTML = '<message-content>回答</message-content>';
  document.body.append(answer);
  stop.remove();
  sync(turns(), true, true);
  expect(kinds).toEqual(['time', 'time', 'complete']);
  document.body.append(stop);
  sync(turns(), true, true);
  stop.click();
  stop.remove();
  sync(turns(), true, true);
  expect(kinds.filter((k) => k === 'complete')).toHaveLength(1);
});

it('mounts alongside the native sections, survives All collapsing, and follows a replacement scroller', async () => {
  const { createSidebar } = await import('../src/pages/dag/sidebar');
  const scope = scopes('/app', 'a@example.org', {}, false);
  store[scope.folder!] = applyFolderChange(emptyFolders(), {
    type: 'create',
    id: 'f',
    name: '研究',
    parent: null,
  });
  document.body.innerHTML =
    '<bard-sidenav><infinite-scroller><expandable-section>Notebooks</expandable-section><expandable-section data-test-id="chats-expandable-section"><button>All</button><conversations-list></conversations-list></expandable-section></infinite-scroller></bard-sidenav>';
  const sidebar = createSidebar(
    () => scope,
    () => [],
    controller.signal,
  );
  sidebar.sync();
  await settle();
  await settle();
  await settle();
  const all = document.querySelector('[data-test-id="chats-expandable-section"]')!;
  const folders = document.querySelector('dag-folders')!;
  expect(all.previousElementSibling).toBe(folders);
  const root = folders.shadowRoot!,
    title = root.querySelector<HTMLButtonElement>('[aria-label="文件夹"]')!;
  const contents = root.getElementById(title.getAttribute('aria-controls')!)!;
  all.querySelector('conversations-list')!.remove();
  sidebar.sync();
  expect(contents.querySelector('[aria-label="研究"]')).toBeTruthy();
  title.click();
  expect(contents.hidden).toBe(true);
  const replacement = document.createElement('infinite-scroller');
  const nextAll = all.cloneNode(true);
  replacement.append(nextAll);
  all.parentElement!.replaceWith(replacement);
  sidebar.sync();
  expect(replacement.children[0]).toBe(folders);
  expect(contents.hidden).toBe(true);
  expect(folders.nextSibling).toBe(nextAll);
});
