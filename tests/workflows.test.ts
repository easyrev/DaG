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
const settle = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};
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
          if ('op' in m && (m.op === 'remember' || m.op === 'forget')) return { ok: true };
          if (m.key.endsWith(':draft:new')) m.key += '-tab1';
          if ('op' in m && m.op === 'read')
            return {
              ok: true,
              value: {
                slot: m.key.endsWith(':draft:new-tab1') ? 'new-tab1' : undefined,
                draft: store[m.key],
              },
            };
          if ('op' in m && m.op === 'promote') return { ok: true };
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
  sessionStorage.clear();
  history.replaceState(null, '', '/');
});
it('restores multiline Quill drafts, respects existing input, and clears only after the matching prompt appears', async () => {
  const { watchDrafts } = await import('../src/pages/dag/drafts');
  sessionStorage.setItem('dag:draft-slot:dag:acct:a', 'new-tab1');
  const key = 'dag:acct:a:draft:new-tab1';
  store[key] = { text: '第一段  \n\n最后一行 ', at: 100, writer: 'previous' };
  document.body.innerHTML =
    '<div class="ql-editor" contenteditable="true"></div><button data-test-id="send-button"></button>';
  const sync = watchDrafts(() => 'dag:acct:a', controller.signal).sync;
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
it.each(['click', 'Enter'])(
  'files the submitted first prompt and hides its All row after %s',
  async (method) => {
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
      '<bard-sidenav><side-navigation-content><a aria-label="New chat" href="/app"></a><conversations-list></conversations-list></side-navigation-content></bard-sidenav><div class="ql-editor" contenteditable="true"><p>记录这个问题</p></div><div data-test-id="send-button-container"><button aria-label="Envoyer"><mat-icon fonticon="arrow_upward"></mat-icon></button></div>';
    document.querySelector('a')!.onclick = (e) => e.preventDefault();
    const sidebar = createSidebar(() => scope, controller.signal);
    sidebar.sync();
    await settle();
    await settle();
    const root = document.querySelector('dag-folders')!.shadowRoot!;
    root.querySelector<HTMLButtonElement>('[aria-label="研究的操作"]')!.click();
    root.querySelector<HTMLButtonElement>('[aria-label="在这里开新对话"]')!.click();
    await settle();
    await settle();
    if (method === 'click') {
      document.querySelector<HTMLElement>('mat-icon')!.click();
    } else {
      // A host capture listener may consume Enter and clear the editor before document listeners.
      document.addEventListener(
        'keydown',
        (event) => {
          document.querySelector('.ql-editor')!.textContent = '';
          event.stopImmediatePropagation();
        },
        { capture: true, once: true, signal: controller.signal },
      );
      document
        .querySelector('.ql-editor')!
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    }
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
    expect(document.querySelector('a[href="/app/right"]')?.hasAttribute('data-dag-filed-row')).toBe(
      true,
    );
    expect(root.querySelector('[data-chat-id="right"]')?.textContent).toContain('研究笔记');
    expect(pending).toBeNull();
  },
);
it('files a new chat when sending via parent .send-button in Chinese UI and keeps pending across sidebar toggle clicks', async () => {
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
    '<bard-sidenav><side-navigation-content><button aria-label="收起侧栏"></button><div data-test-id="new-chat-button"><a aria-label="发起新对话" href="/app"></a></div><conversations-list></conversations-list></side-navigation-content></bard-sidenav><div class="ql-editor" contenteditable="true"><p>中文发送测试</p></div><gem-button class="send-button has-input submit"><button aria-label="发送"><mat-icon fonticon="arrow_upward"></mat-icon></button></gem-button>';
  document.querySelector('a')!.onclick = (e) => e.preventDefault();
  const sidebar = createSidebar(() => scope, controller.signal);
  sidebar.sync();
  await settle();
  await settle();
  const root = document.querySelector('dag-folders')!.shadowRoot!;
  root.querySelector<HTMLButtonElement>('[aria-label="研究的操作"]')!.click();
  root.querySelector<HTMLButtonElement>('[aria-label="在这里开新对话"]')!.click();
  await settle();
  await settle();

  // Clicking a non-navigation sidebar button (e.g., collapse sidebar) must not cancel pending.
  document.querySelector<HTMLButtonElement>('button[aria-label="收起侧栏"]')!.click();
  await settle();

  // Clicking Gemini's .send-button child button (with Chinese aria-label="发送") must mark send.
  document.querySelector<HTMLButtonElement>('button[aria-label="发送"]')!.click();
  await settle();

  history.pushState(null, '', '/app/cn-new');
  const question = document.createElement('user-query');
  question.innerHTML = '<span class="query-text-line">中文发送测试</span>';
  document.body.append(question);
  document.querySelector('conversations-list')!.innerHTML = '<a href="/app/cn-new">中文新对话</a>';
  sidebar.sync();
  await settle();
  await settle();
  await settle();

  expect((store[key] as ReturnType<typeof emptyFolders>).folderContents.f[0]).toMatchObject({
    conversationId: 'cn-new',
    title: '中文新对话',
  });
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
  const sidebar = createSidebar(() => scope, controller.signal);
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

it('hides filed rows only in All and restores them when unfiled or the account changes', async () => {
  const { createSidebar } = await import('../src/pages/dag/sidebar');
  let scope = scopes('/app', 'a@example.org', {}, false);
  const folders = applyFolderChange(emptyFolders(), {
    type: 'create',
    id: 'f',
    name: '研究',
    parent: null,
  });
  const filed = applyFolderChange(folders, {
    type: 'place',
    folder: 'f',
    ref: { conversationId: 'c_saved', url: '/app/real', title: '研究笔记', addedAt: 1 },
  });
  store[scope.folder!] = filed;
  document.body.innerHTML =
    '<bard-sidenav><a href="/app/real">Outside</a><conversations-list><gem-nav-list-item data-test-id="conversation"><a href="/app/real">Filed</a><div class="hovered-trailing-content"><gem-icon class="conversation-pin-icon"></gem-icon></div></gem-nav-list-item><a href="/app/other">Other</a></conversations-list></bard-sidenav>';
  const sidebar = createSidebar(() => scope, controller.signal);
  sidebar.sync();
  const list = document.querySelector('conversations-list')!;
  const row = list.querySelector('gem-nav-list-item')!;
  const hidden = '[data-dag-filed-row]';
  await vi.waitFor(() => expect(row.matches(hidden)).toBe(true));
  expect(document.querySelectorAll(hidden)).toHaveLength(1);
  list.insertAdjacentHTML('beforeend', '<a href="/app/saved">Later</a>');
  sidebar.sync();
  expect(list.lastElementChild!.matches(hidden)).toBe(true);
  // Gemini can render the pin/menu beside the chat link instead of inside it.
  list.innerHTML =
    '<div><a data-test-id="conversation" href="/app/real">Filed</a><div class="conversation-actions-container"><button>Pin</button></div></div><div><a href="/app/other">Other</a><div class="conversation-actions-container"><button>Pin</button></div></div>';
  sidebar.sync();
  const [filedPin, otherPin] = list.querySelectorAll('button');
  expect(filedPin.closest(hidden)).toBeTruthy();
  expect(otherPin.closest(hidden)).toBeNull();
  store[scope.folder!] = folders;
  for (const listener of listeners) listener({ [scope.folder!]: { newValue: folders } }, 'local');
  await vi.waitFor(() => expect(document.querySelectorAll(hidden)).toHaveLength(0));
  store[scope.folder!] = filed;
  for (const listener of listeners) listener({ [scope.folder!]: { newValue: filed } }, 'local');
  await vi.waitFor(() => expect(filedPin.closest(hidden)).toBeTruthy());
  scope = scopes('/u/1/app', 'b@example.org', {}, false);
  sidebar.sync();
  expect(document.querySelectorAll(hidden)).toHaveLength(0);
});

it('drags a folder before or after a sibling and saves both orders', async () => {
  const { createSidebar } = await import('../src/pages/dag/sidebar');
  const scope = scopes('/app', 'a@example.org', {}, false);
  const folders = ['A', 'B', 'C'].reduce(
    (data, name) => applyFolderChange(data, { type: 'create', id: name, name, parent: null }),
    emptyFolders(),
  );
  store[scope.folder!] = folders;
  document.body.innerHTML =
    '<bard-sidenav><conversations-list></conversations-list></bard-sidenav>';
  createSidebar(() => scope, controller.signal).sync();
  const root = document.querySelector('dag-folders')!.shadowRoot!;
  const labels = () =>
    [...root.querySelectorAll('.folder-toggle')].map((b) => b.getAttribute('aria-label'));
  await vi.waitFor(() => expect(labels()).toEqual(['A', 'B', 'C']));
  function drag(name: string, target: string, y: number) {
    const toggle = root.querySelector<HTMLButtonElement>(
      '.folder-toggle[aria-label="' + name + '"]',
    )!;
    expect(toggle.draggable).toBe(true);
    const start = new Event('dragstart', { bubbles: true });
    Object.defineProperty(start, 'dataTransfer', { value: { setData: vi.fn() } });
    toggle.dispatchEvent(start);
    const row = root.querySelector('[aria-label="' + target + '"]')!.closest('.folder-row')!;
    row.dispatchEvent(new MouseEvent('dragover', { clientY: y, cancelable: true }));
    expect(row.getAttribute('data-insert')).toBe(
      y < 7.5 ? 'before' : y > 22.5 ? 'after' : 'inside',
    );
    row.dispatchEvent(new MouseEvent('drop', { clientY: y }));
  }
  drag('C', 'A', 1);
  await vi.waitFor(() => expect(labels()).toEqual(['C', 'A', 'B']));
  drag('A', 'B', 29);
  await vi.waitFor(() => expect(labels()).toEqual(['C', 'B', 'A']));
  const saved = store[scope.folder!] as typeof folders;
  expect(saved.folders.map((f) => f.sortIndex)).toEqual([2, 1, 0]);
});

it('toggles leaf folder expansion in place without tearing down sibling DOM nodes', async () => {
  const { createSidebar } = await import('../src/pages/dag/sidebar');
  const scope = scopes('/app', 'a@example.org', {}, false);
  let folders = applyFolderChange(emptyFolders(), {
    type: 'create',
    id: 'f1',
    name: '一',
    parent: null,
  });
  folders = applyFolderChange(folders, { type: 'create', id: 'f2', name: '二', parent: null });
  folders = applyFolderChange(folders, {
    type: 'place',
    folder: 'f1',
    ref: { conversationId: 'chat1', url: '/app/chat1', title: '笔记', addedAt: 1 },
  });
  store[scope.folder!] = folders;
  document.body.innerHTML =
    '<bard-sidenav><conversations-list></conversations-list></bard-sidenav>';
  createSidebar(() => scope, controller.signal).sync();
  const root = document.querySelector('dag-folders')!.shadowRoot!;
  await vi.waitFor(() => expect(root.querySelectorAll('.folder-toggle')).toHaveLength(2));
  const [toggle1, toggle2Before] = root.querySelectorAll<HTMLButtonElement>('.folder-toggle');
  const branch1 = root.querySelector<HTMLElement>('.folder-branch[data-branch-for="f1"]')!;
  expect(branch1.hidden).toBe(false);
  toggle1.click();
  await settle();
  expect(branch1.hidden).toBe(true);
  expect(toggle1.getAttribute('aria-expanded')).toBe('false');
  // Even after chrome.storage.onChanged echoes the persisted state back, sibling DOM stays intact.
  for (const listener of listeners) {
    listener({ [scope.folder!]: { newValue: store[scope.folder!] } }, 'local');
  }
  await settle();
  expect(root.querySelectorAll('.folder-toggle')[1]).toBe(toggle2Before);

  // An actual external change from another tab still triggers a full re-render.
  const external = applyFolderChange(store[scope.folder!] as typeof folders, {
    type: 'rename',
    id: 'f2',
    name: '二（跨标签页更新）',
  });
  store[scope.folder!] = external;
  for (const listener of listeners) {
    listener({ [scope.folder!]: { newValue: external } }, 'local');
  }
  await vi.waitFor(() =>
    expect(root.querySelectorAll('.folder-toggle')[1]?.getAttribute('aria-label')).toBe(
      '二（跨标签页更新）',
    ),
  );
});

it('drags a folder onto the center of another folder to nest it as a subfolder and drags it out', async () => {
  const { createSidebar } = await import('../src/pages/dag/sidebar');
  const scope = scopes('/app', 'a@example.org', {}, false);
  let folders = ['A', 'B'].reduce(
    (data, name) => applyFolderChange(data, { type: 'create', id: name, name, parent: null }),
    emptyFolders(),
  );
  folders = applyFolderChange(folders, { type: 'expand', id: 'A', value: false });
  store[scope.folder!] = folders;
  document.body.innerHTML =
    '<bard-sidenav><conversations-list></conversations-list></bard-sidenav>';
  createSidebar(() => scope, controller.signal).sync();
  const root = document.querySelector('dag-folders')!.shadowRoot!;
  await vi.waitFor(() => expect(root.querySelectorAll('.folder-row')).toHaveLength(2));

  function dropAt(sourceName: string, targetName: string, clientY: number) {
    const toggle = root.querySelector<HTMLButtonElement>(
      `.folder-toggle[aria-label="${sourceName}"]`,
    )!;
    const start = new Event('dragstart', { bubbles: true });
    Object.defineProperty(start, 'dataTransfer', {
      value: { setData: vi.fn(), effectAllowed: 'move', dropEffect: 'none' },
    });
    toggle.dispatchEvent(start);
    const row = root
      .querySelector(`[aria-label="${targetName}"]`)!
      .closest<HTMLElement>('.folder-row')!;
    row.dispatchEvent(new MouseEvent('dragover', { clientY, cancelable: true }));
    const indicator = row.getAttribute('data-insert');
    row.dispatchEvent(new MouseEvent('drop', { clientY }));
    return indicator;
  }

  // Drop B onto center (clientY = 15 on 30px row) of collapsed A -> nests B inside A & expands A.
  expect(dropAt('B', 'A', 15)).toBe('inside');
  await vi.waitFor(() => {
    const rowB = root.querySelector<HTMLElement>('.folder-row[data-folder-id="B"]')!;
    expect(rowB.style.paddingInlineStart).toBe('10px');
  });

  // Trying to drop ancestor A onto child B is blocked (no data-insert).
  expect(dropAt('A', 'B', 15)).toBeNull();

  // Drag child B to bottom edge (clientY = 29) of A -> un-nests B back to root level (0px indent).
  expect(dropAt('B', 'A', 29)).toBe('after');
  await vi.waitFor(() => {
    const rowB = root.querySelector<HTMLElement>('.folder-row[data-folder-id="B"]')!;
    expect(rowB.style.paddingInlineStart).toBe('0px');
  });
});

it('opens chat actions before changing a filed conversation', async () => {
  const { createSidebar } = await import('../src/pages/dag/sidebar');
  const scope = scopes('/app', 'a@example.org', {}, false);
  const key = scope.folder!;
  const folders = applyFolderChange(emptyFolders(), {
    type: 'create',
    id: 'f',
    name: 'Inbox',
    parent: null,
  });
  const ref = { conversationId: 'a', title: 'A', url: '/app/a', addedAt: 1 };
  store[key] = applyFolderChange(folders, { type: 'place', folder: 'f', ref });
  document.body.innerHTML =
    '<bard-sidenav><conversations-list></conversations-list></bard-sidenav>';
  createSidebar(() => scope, controller.signal).sync();
  const root = document.querySelector('dag-folders')!.shadowRoot!;
  await vi.waitFor(() => expect(root.querySelector('.chat-row')).toBeTruthy());
  root.querySelector<HTMLButtonElement>('.chat-row .reveal')!.click();
  expect(document.querySelector('dag-dialog')).toBeNull();
  expect(root.querySelector('.menu [aria-label="移动到文件夹"]')).toBeTruthy();
  root.querySelector<HTMLButtonElement>('.menu [aria-label="移出文件夹"]')!.click();
  await vi.waitFor(() => expect((store[key] as typeof folders).folderContents.f).toEqual([]));
});

it('updates a filed Start-a-chat-here conversation when Gemini later replaces the initial 100-char prompt title', async () => {
  const { createSidebar } = await import('../src/pages/dag/sidebar');
  const scope = scopes('/app', 'a@example.org', {}, false);
  const key = scope.folder!;
  let initial = applyFolderChange(emptyFolders(), {
    type: 'create',
    id: 'f',
    name: '研究',
    parent: null,
  });
  initial = applyFolderChange(initial, {
    type: 'create',
    id: 'f2',
    name: '归档',
    parent: null,
  });
  store[key] = initial;

  const firstLine = '首'.repeat(108);
  document.title = 'Google Gemini';
  document.body.innerHTML =
    `<bard-sidenav><side-navigation-content><a aria-label="New chat" href="/app"></a><conversations-list></conversations-list></side-navigation-content></bard-sidenav>` +
    `<div class="ql-editor" contenteditable="true"><p>${firstLine}</p><p>第二行细节</p></div>` +
    `<button data-test-id="send-button">Send</button>`;
  document.querySelector('a')!.onclick = (e) => e.preventDefault();

  const sidebar = createSidebar(() => scope, controller.signal);
  sidebar.sync();
  await settle();
  await settle();

  const root = document.querySelector('dag-folders')!.shadowRoot!;
  root.querySelector<HTMLButtonElement>('[aria-label="研究的操作"]')!.click();
  root.querySelector<HTMLButtonElement>('[aria-label="在这里开新对话"]')!.click();
  await settle();
  await settle();

  document.querySelector<HTMLButtonElement>('[data-test-id="send-button"]')!.click();
  await settle();

  // Archive happens immediately after the first message mounts, before Gemini generates a title.
  history.pushState(null, '', '/app/delayed-chat');
  const question = document.createElement('user-query');
  question.innerHTML = `<span class="query-text-line">${firstLine}</span><span class="query-text-line">第二行细节</span>`;
  document.body.append(question);
  document.querySelector('conversations-list')!.innerHTML =
    '<a href="/app/delayed-chat">New chat</a>';
  sidebar.sync();
  await settle();
  await settle();
  await settle();

  const truncatedPrompt = '首'.repeat(100);
  expect((store[key] as ReturnType<typeof emptyFolders>).folderContents.f[0]).toMatchObject({
    conversationId: 'delayed-chat',
    title: truncatedPrompt,
  });
  expect(root.querySelector('[data-chat-id="delayed-chat"] .filed')?.textContent).toBe(
    truncatedPrompt,
  );
  expect(pending).toBeNull();

  const siblingToggleBefore = root.querySelectorAll('.folder-toggle')[1];

  // Gemini later finishes generating the native title on the hidden sidebar row.
  document.querySelector('conversations-list')!.innerHTML =
    '<a href="/app/delayed-chat"><div class="conversation-title">Gemini 生成的正式标题</div></a>';
  sidebar.sync();
  await settle();
  await settle();

  expect((store[key] as ReturnType<typeof emptyFolders>).folderContents.f[0]).toMatchObject({
    conversationId: 'delayed-chat',
    title: 'Gemini 生成的正式标题',
  });
  const filedBtn = root.querySelector<HTMLButtonElement>('[data-chat-id="delayed-chat"] .filed')!;
  expect(filedBtn.textContent).toBe('Gemini 生成的正式标题');
  expect(filedBtn.getAttribute('aria-label')).toBe('Gemini 生成的正式标题');
  expect(root.querySelectorAll('.folder-toggle')[1]).toBe(siblingToggleBefore);

  // Moving the chat via its row menu after an in-place title patch must keep the new title.
  root.querySelector<HTMLButtonElement>('[data-chat-id="delayed-chat"] .reveal')!.click();
  root.querySelector<HTMLButtonElement>('.menu [aria-label="移动到文件夹"]')!.click();
  const dialogRoot = document.querySelector('dag-dialog')!.shadowRoot!;
  expect(dialogRoot.querySelector('.dialog-context')?.textContent).toContain(
    'Gemini 生成的正式标题',
  );
  dialogRoot.querySelector<HTMLButtonElement>('.folder-pick:not(.is-current)')!.click();
  await settle();
  await settle();
  expect((store[key] as ReturnType<typeof emptyFolders>).folderContents.f2[0]).toMatchObject({
    conversationId: 'delayed-chat',
    title: 'Gemini 生成的正式标题',
  });
  document.title = '';
});

it('syncs active top-bar and document titles when All is collapsed while fencing stale previous-route headers', async () => {
  const { createSidebar } = await import('../src/pages/dag/sidebar');
  const scope = scopes('/app', 'a@example.org', {}, false);
  const key = scope.folder!;
  let folders = applyFolderChange(emptyFolders(), {
    type: 'create',
    id: 'f',
    name: '研究',
    parent: null,
  });
  folders = applyFolderChange(folders, {
    type: 'place',
    folder: 'f',
    ref: { conversationId: 'other', url: '/app/other', title: '另一段已归档对话', addedAt: 1 },
  });
  store[key] = folders;

  history.replaceState(null, '', '/app/prev');
  document.body.innerHTML =
    '<top-bar-actions><div class="conversation-title">上一段旧标题</div></top-bar-actions>' +
    '<bard-sidenav><side-navigation-content><a aria-label="New chat" href="/app"></a><expandable-section data-test-id="chats-expandable-section"><button>All</button></expandable-section></side-navigation-content></bard-sidenav>' +
    '<div class="ql-editor" contenteditable="true"><p>折叠列表下的首条消息</p></div>' +
    '<button data-test-id="send-button">Send</button>';
  document.querySelector('a')!.onclick = (e) => e.preventDefault();

  const sidebar = createSidebar(() => scope, controller.signal);
  sidebar.sync();
  await settle();
  await settle();

  const root = document.querySelector('dag-folders')!.shadowRoot!;
  root.querySelector<HTMLButtonElement>('[aria-label="研究的操作"]')!.click();
  root.querySelector<HTMLButtonElement>('[aria-label="在这里开新对话"]')!.click();
  await settle();
  await settle();

  history.pushState(null, '', '/app');
  document.querySelector<HTMLButtonElement>('[data-test-id="send-button"]')!.click();
  await settle();

  // Navigate to new chat while top-bar still carries the stale title from `/app/prev`.
  history.pushState(null, '', '/app/no-list-chat');
  const question = document.createElement('user-query');
  question.innerHTML = '<span class="query-text-line">折叠列表下的首条消息</span>';
  document.body.append(question);
  sidebar.sync();
  await settle();
  await settle();
  await settle();

  expect((store[key] as ReturnType<typeof emptyFolders>).folderContents.f[0]).toMatchObject({
    conversationId: 'no-list-chat',
    title: '折叠列表下的首条消息',
  });

  // Gemini updates top-bar conversation title while All remains collapsed.
  document.querySelector('top-bar-actions .conversation-title')!.textContent =
    '折叠列表下生成的新标题';
  sidebar.sync();
  await settle();
  await settle();

  expect((store[key] as ReturnType<typeof emptyFolders>).folderContents.f[0]?.title).toBe(
    '折叠列表下生成的新标题',
  );

  // Navigating to `/app/other` before Gemini updates the header must NOT leak the previous header onto `other`.
  history.pushState(null, '', '/app/other');
  sidebar.sync();
  await settle();
  await settle();
  expect((store[key] as ReturnType<typeof emptyFolders>).folderContents.f[1]?.title).toBe(
    '另一段已归档对话',
  );

  // Once `/app/other` loads its own title and is later renamed via `document.title`, `other` updates cleanly.
  document.querySelector('top-bar-actions')!.remove();
  document.title = '另一段已归档对话 - Gemini';
  sidebar.sync();
  await settle();
  document.title = '通过页面标题同步的名字 - Gemini';
  sidebar.sync();
  await settle();
  await settle();
  expect((store[key] as ReturnType<typeof emptyFolders>).folderContents.f[1]?.title).toBe(
    '通过页面标题同步的名字',
  );
  document.title = '';
});

it('never ping-pongs or overwrites newer titles when two tabs of the same account display new vs stale DOM titles', async () => {
  const { createSidebar } = await import('../src/pages/dag/sidebar');
  const scope = scopes('/app', 'a@example.org', {}, false);
  const key = scope.folder!;
  let initial = applyFolderChange(emptyFolders(), {
    type: 'create',
    id: 'f',
    name: '研究',
    parent: null,
  });
  initial = applyFolderChange(initial, {
    type: 'place',
    folder: 'f',
    ref: {
      conversationId: 'shared',
      url: '/app/shared',
      title: '旧标题',
      addedAt: 1,
    },
  });
  initial = applyFolderChange(initial, {
    type: 'place',
    folder: 'f',
    ref: {
      conversationId: 'provisional-chat',
      url: '/app/provisional-chat',
      title: '首条消息临时标题',
      provisionalTitle: true,
      addedAt: 2,
    },
  });
  store[key] = initial;

  // Simulate two separate tabs sharing chrome.storage.local and chrome.storage.onChanged,
  // where switching the active DOM tree lets each tab run against its own Gemini sidebar snapshot.
  const tabADom = document.createElement('div');
  tabADom.innerHTML =
    '<bard-sidenav><side-navigation-content><conversations-list>' +
    '<a href="/app/shared"><div class="conversation-title">旧标题</div></a>' +
    '<a href="/app/provisional-chat">New chat</a>' +
    '</conversations-list></side-navigation-content></bard-sidenav>';

  const tabBDom = document.createElement('div');
  tabBDom.innerHTML =
    '<bard-sidenav><side-navigation-content><conversations-list>' +
    '<a href="/app/shared"><div class="conversation-title">旧标题</div></a>' +
    '<a href="/app/provisional-chat"><div class="conversation-title">首条消息临时标题</div></a>' +
    '</conversations-list></side-navigation-content></bard-sidenav>';

  const listenerTabMap = new Map<(v: object, area: string) => void, HTMLElement>();
  let titleWrites = 0;

  const activateDom = (dom: HTMLElement) => {
    document.body.replaceChildren(dom);
  };

  const baseSendMessage = chrome.runtime.sendMessage;
  const origAddListener = chrome.storage.onChanged.addListener;
  let registeringDom: HTMLElement = tabADom;
  chrome.storage.onChanged.addListener = (fn: (v: object, area: string) => void) => {
    listenerTabMap.set(fn, registeringDom);
    origAddListener(fn);
  };

  const pendingNotifications: Array<{ fn: (v: object, area: string) => void; nextVal: unknown }> =
    [];
  chrome.runtime.sendMessage = (async (m: {
    kind: string;
    key: string;
    change?: FolderChange;
    value?: unknown;
    expected?: Draft;
  }) => {
    const prev = m.kind === 'folders' ? store[m.key] : undefined;
    const res = await (
      baseSendMessage as (arg: typeof m) => Promise<{ ok: boolean; value: unknown }>
    )(m);
    if (m.kind === 'folders' && m.change) {
      if (m.change.type === 'titles') titleWrites++;
      const nextVal = store[m.key];
      if (JSON.stringify(prev) !== JSON.stringify(nextVal)) {
        for (const fn of listeners) {
          pendingNotifications.push({ fn, nextVal });
        }
      }
    }
    return res;
  }) as typeof chrome.runtime.sendMessage;

  const drainCrossTabEvents = async () => {
    let rounds = 0;
    while (pendingNotifications.length > 0) {
      rounds++;
      expect(rounds).toBeLessThan(10);
      const batch = pendingNotifications.splice(0, pendingNotifications.length);
      for (const { fn, nextVal } of batch) {
        const dom = listenerTabMap.get(fn);
        if (dom) activateDom(dom);
        fn({ [key]: { newValue: nextVal } }, 'local');
        await settle();
        await settle();
      }
    }
  };

  registeringDom = tabADom;
  activateDom(tabADom);
  const tabA = createSidebar(() => scope, controller.signal);
  tabA.sync();
  await settle();
  await settle();

  registeringDom = tabBDom;
  activateDom(tabBDom);
  const tabB = createSidebar(() => scope, controller.signal);
  tabB.sync();
  await settle();
  await settle();
  await drainCrossTabEvents();
  expect(titleWrites).toBe(0);

  // Tab A receives the new native titles from Gemini while Tab B's DOM remains stuck on the old titles.
  activateDom(tabADom);
  tabADom.querySelector('a[href="/app/shared"] .conversation-title')!.textContent = '新标题';
  tabADom.querySelector('a[href="/app/provisional-chat"]')!.innerHTML =
    '<div class="conversation-title">Gemini 正式标题</div>';
  tabA.sync();
  await settle();
  await settle();

  // Propagate chrome.storage.onChanged to Tab B (whose DOM still shows '旧标题' and '首条消息临时标题')
  // and run Tab B's sync() as well — Tab B must NOT write the stale titles back!
  await drainCrossTabEvents();
  activateDom(tabBDom);
  tabB.sync();
  await settle();
  await settle();
  await drainCrossTabEvents();

  expect(titleWrites).toBe(1);
  const savedAfterTabA = (store[key] as ReturnType<typeof emptyFolders>).folderContents.f;
  expect(savedAfterTabA.find((c) => c.conversationId === 'shared')?.title).toBe('新标题');
  expect(savedAfterTabA.find((c) => c.conversationId === 'provisional-chat')).toMatchObject({
    conversationId: 'provisional-chat',
    title: 'Gemini 正式标题',
  });
  expect(
    savedAfterTabA.find((c) => c.conversationId === 'provisional-chat')?.provisionalTitle,
  ).toBeUndefined();

  const tabARoot = tabADom.querySelector('dag-folders')!.shadowRoot!;
  const tabBRoot = tabBDom.querySelector('dag-folders')!.shadowRoot!;
  expect(tabARoot.querySelector('[data-chat-id="shared"] .filed')?.textContent).toBe('新标题');
  expect(tabBRoot.querySelector('[data-chat-id="shared"] .filed')?.textContent).toBe('新标题');
  expect(tabBRoot.querySelector('[data-chat-id="provisional-chat"] .filed')?.textContent).toBe(
    'Gemini 正式标题',
  );

  // A third tab mounting later with a stale cached DOM ('旧标题') also adopts '新标题' without writing back.
  const tabCDom = document.createElement('div');
  tabCDom.innerHTML =
    '<bard-sidenav><side-navigation-content><conversations-list>' +
    '<a href="/app/shared"><div class="conversation-title">旧标题</div></a>' +
    '</conversations-list></side-navigation-content></bard-sidenav>';
  registeringDom = tabCDom;
  activateDom(tabCDom);
  const tabC = createSidebar(() => scope, controller.signal);
  tabC.sync();
  await settle();
  await settle();
  await drainCrossTabEvents();
  expect(titleWrites).toBe(1);
  expect(
    tabCDom
      .querySelector('dag-folders')!
      .shadowRoot!.querySelector('[data-chat-id="shared"] .filed')?.textContent,
  ).toBe('新标题');

  // If the user actively renames the chat inside Tab B ('旧标题' -> '标签页B主动重命名'), it propagates cleanly once.
  activateDom(tabBDom);
  tabBDom.querySelector('a[href="/app/shared"] .conversation-title')!.textContent =
    '标签页B主动重命名';
  tabB.sync();
  await settle();
  await settle();
  await drainCrossTabEvents();
  expect(titleWrites).toBe(2);
  expect(
    (store[key] as ReturnType<typeof emptyFolders>).folderContents.f.find(
      (c) => c.conversationId === 'shared',
    )?.title,
  ).toBe('标签页B主动重命名');
  expect(tabARoot.querySelector('[data-chat-id="shared"] .filed')?.textContent).toBe(
    '标签页B主动重命名',
  );
});

it.each(['new-first', 'stale-first'] as const)(
  'self-heals pre-upgrade v1.1.6 records without provisionalTitle on first open (%s) and still prevents two-tab ping-pong',
  async (order) => {
    const { createSidebar } = await import('../src/pages/dag/sidebar');
    const scope = scopes('/app', 'a@example.org', {}, false);
    const key = scope.folder!;

    // Exact v1.1.6 persisted shape: no provisionalTitle, no supersededTitles, no updatedAt.
    store[key] = {
      folders: [
        {
          id: 'f',
          name: '研究',
          parentId: null,
          isExpanded: true,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      folderContents: {
        f: [
          {
            conversationId: 'v116-opened',
            url: '/app/v116-opened',
            title: 'v1.1.6 停留在首条消息的旧标题 A',
            addedAt: 10,
          },
          {
            conversationId: 'v116-sidebar',
            url: '/app/v116-sidebar',
            title: 'v1.1.6 停留在首条消息的旧标题 B',
            addedAt: 11,
          },
        ],
      },
    };

    // Tab 1 opens `/app/v116-opened` directly (All collapsed for `v116-opened`, sidebar shows `v116-sidebar` formal title),
    // while Tab 2 is an older background tab still displaying the old v1.1.6 titles.
    const tab1Dom = document.createElement('div');
    tab1Dom.innerHTML =
      '<top-bar-actions><div class="conversation-title">升级后重开对话的正式标题 A</div></top-bar-actions>' +
      '<bard-sidenav><side-navigation-content><conversations-list>' +
      '<a href="/app/v116-sidebar"><div class="conversation-title">升级后侧栏里的正式标题 B</div></a>' +
      '</conversations-list></side-navigation-content></bard-sidenav>';

    const tab2Dom = document.createElement('div');
    tab2Dom.innerHTML =
      '<bard-sidenav><side-navigation-content><conversations-list>' +
      '<a href="/app/v116-opened"><div class="conversation-title">v1.1.6 停留在首条消息的旧标题 A</div></a>' +
      '<a href="/app/v116-sidebar"><div class="conversation-title">v1.1.6 停留在首条消息的旧标题 B</div></a>' +
      '</conversations-list></side-navigation-content></bard-sidenav>';

    const listenerTabMap = new Map<
      (v: object, area: string) => void,
      { dom: HTMLElement; path: string }
    >();
    let titleWrites = 0;

    const activateTab = (ctx: { dom: HTMLElement; path: string }) => {
      history.replaceState(null, '', ctx.path);
      document.body.replaceChildren(ctx.dom);
    };

    const baseSendMessage = chrome.runtime.sendMessage;
    const origAddListener = chrome.storage.onChanged.addListener;
    let registeringCtx = { dom: tab1Dom, path: '/app/v116-opened' };
    chrome.storage.onChanged.addListener = (fn: (v: object, area: string) => void) => {
      listenerTabMap.set(fn, registeringCtx);
      origAddListener(fn);
    };

    const pendingNotifications: Array<{ fn: (v: object, area: string) => void; nextVal: unknown }> =
      [];
    chrome.runtime.sendMessage = (async (m: {
      kind: string;
      key: string;
      change?: FolderChange;
      value?: unknown;
      expected?: Draft;
    }) => {
      const prev = m.kind === 'folders' ? store[m.key] : undefined;
      const res = await (
        baseSendMessage as (arg: typeof m) => Promise<{ ok: boolean; value: unknown }>
      )(m);
      if (m.kind === 'folders' && m.change) {
        if (m.change.type === 'titles') titleWrites++;
        const nextVal = store[m.key];
        if (JSON.stringify(prev) !== JSON.stringify(nextVal)) {
          for (const fn of listeners) {
            pendingNotifications.push({ fn, nextVal });
          }
        }
      }
      return res;
    }) as typeof chrome.runtime.sendMessage;

    const drainCrossTabEvents = async () => {
      let rounds = 0;
      while (pendingNotifications.length > 0) {
        rounds++;
        expect(rounds).toBeLessThan(10);
        const batch = pendingNotifications.splice(0, pendingNotifications.length);
        for (const { fn, nextVal } of batch) {
          const ctx = listenerTabMap.get(fn);
          if (ctx) activateTab(ctx);
          fn({ [key]: { newValue: nextVal } }, 'local');
          await settle();
          await settle();
        }
      }
    };

    // Mount Tab 1 (already showing formal titles with zero further DOM mutations) and Tab 2 (showing stale titles).
    const ctx1 = { dom: tab1Dom, path: '/app/v116-opened' };
    const ctx2 = { dom: tab2Dom, path: '/app' };

    let tab1!: ReturnType<typeof createSidebar>;
    let tab2!: ReturnType<typeof createSidebar>;
    const mount1 = async () => {
      registeringCtx = ctx1;
      activateTab(ctx1);
      tab1 = createSidebar(() => scope, controller.signal);
      tab1.sync();
      await settle();
      await settle();
    };
    const mount2 = async () => {
      registeringCtx = ctx2;
      activateTab(ctx2);
      tab2 = createSidebar(() => scope, controller.signal);
      tab2.sync();
      await settle();
      await settle();
    };
    if (order === 'new-first') {
      await mount1();
      await mount2();
    } else {
      await mount2();
      await mount1();
    }

    await drainCrossTabEvents();
    activateTab(ctx2);
    tab2.sync();
    await settle();
    await settle();
    await drainCrossTabEvents();

    // Tab 1 healed both legacy v1.1.6 records in a single batch write, and Tab 2 did not revert or ping-pong.
    expect(titleWrites).toBe(1);
    const saved = (store[key] as ReturnType<typeof emptyFolders>).folderContents.f;
    expect(saved.map((c) => [c.conversationId, c.title])).toEqual([
      ['v116-opened', '升级后重开对话的正式标题 A'],
      ['v116-sidebar', '升级后侧栏里的正式标题 B'],
    ]);
    expect(
      tab1Dom
        .querySelector('dag-folders')!
        .shadowRoot!.querySelector('[data-chat-id="v116-opened"] .filed')?.textContent,
    ).toBe('升级后重开对话的正式标题 A');
    expect(
      tab2Dom
        .querySelector('dag-folders')!
        .shadowRoot!.querySelector('[data-chat-id="v116-opened"] .filed')?.textContent,
    ).toBe('升级后重开对话的正式标题 A');
    expect(
      tab2Dom
        .querySelector('dag-folders')!
        .shadowRoot!.querySelector('[data-chat-id="v116-sidebar"] .filed')?.textContent,
    ).toBe('升级后侧栏里的正式标题 B');
  },
);

it('waits for Gemini sidebar hydration and layout geometry before mounting Folders, while preloading folder state in memory', async () => {
  const { createSidebar } = await import('../src/pages/dag/sidebar');
  const scope = scopes('/app', 'a@example.org', {}, false);
  const key = scope.folder!;
  let initial = applyFolderChange(emptyFolders(), {
    type: 'create',
    id: 'f',
    name: 'Physical AI',
    parent: null,
  });
  initial = applyFolderChange(initial, {
    type: 'place',
    folder: 'f',
    ref: {
      conversationId: 'c1',
      url: '/app/c1',
      title: 'Embodied Lance Data Architecture Dissection',
      addedAt: 1,
    },
  });
  store[key] = initial;

  let resizeCallback = (_entries: Array<{ target: Element; contentRect: { width: number } }>) => {};
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb: typeof resizeCallback) {
        resizeCallback = cb;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );

  let navWidth = 0;
  let innerWidth = 0;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const w = this.matches('bard-sidenav') ? navWidth : innerWidth;
    return {
      width: w,
      height: 30,
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: w,
      bottom: 30,
      toJSON: () => ({}),
    };
  });

  // Stage 1: Empty unupgraded <bard-sidenav> shell (width 0) before Angular/CSS hydrates.
  document.body.innerHTML = '<bard-sidenav></bard-sidenav>';
  const sidebar = createSidebar(() => scope, controller.signal);
  sidebar.sync();
  await settle();
  await settle();
  expect(document.querySelector('dag-folders')).toBeNull();

  // Stage 2: <side-navigation-content> shell mounts (width 280) with shimmer only — still no anchor.
  navWidth = 280;
  innerWidth = 280;
  const nav = document.querySelector('bard-sidenav')!;
  nav.innerHTML = '<side-navigation-content><div class="shimmer"></div></side-navigation-content>';
  sidebar.sync();
  await settle();
  expect(document.querySelector('dag-folders')).toBeNull();

  // Stage 3: Outer <bard-sidenav> is already 280px while the actual insertion container
  // (<side-navigation-content>) is still 1280px unconstrained — Folders must NOT mount early,
  // AND the native chat row in All must remain visible (not hidden) while Folders is unmounted!
  navWidth = 280;
  innerWidth = 1280;
  const sideContent = nav.querySelector('side-navigation-content')!;
  sideContent.innerHTML =
    '<div data-test-id="new-chat-button"><a aria-label="New chat" href="/app"></a></div>' +
    '<expandable-section>Gems</expandable-section>' +
    '<expandable-section data-test-id="chats-expandable-section"><button>All</button><conversations-list><a href="/app/c1">Embodied Lance Data Architecture Dissection</a></conversations-list></expandable-section>';
  sidebar.sync();
  await settle();
  expect(document.querySelector('dag-folders')).toBeNull();
  expect(document.querySelector('a[href="/app/c1"]')?.hasAttribute('data-dag-filed-row')).toBe(
    false,
  );

  // Stage 3b: Outer <bard-sidenav> is 280px while inner container is 0px unlaid-out — still stays unmounted & native row stays visible.
  innerWidth = 0;
  sidebar.sync();
  await settle();
  expect(document.querySelector('dag-folders')).toBeNull();
  expect(document.querySelector('a[href="/app/c1"]')?.hasAttribute('data-dag-filed-row')).toBe(
    false,
  );

  // Stage 4: Inner container CSS finishes laying out width (280px) -> ResizeObserver mounts preloaded folders right above All AND hides duplicate native row!
  innerWidth = 280;
  resizeCallback([{ target: sideContent, contentRect: { width: 280 } }]);
  const mounted = document.querySelector('dag-folders');
  expect(mounted).toBeTruthy();
  expect(mounted?.nextElementSibling).toBe(
    sideContent.querySelector('[data-test-id="chats-expandable-section"]'),
  );
  expect(mounted?.shadowRoot?.querySelector('[data-chat-id="c1"] .filed')?.textContent).toBe(
    'Embodied Lance Data Architecture Dissection',
  );
  expect(document.querySelector('a[href="/app/c1"]')?.hasAttribute('data-dag-filed-row')).toBe(
    true,
  );
});

it('mounts compact folder toggle in collapsed rail without flashing expanded tree and supports zero-history accounts after hydration', async () => {
  vi.useFakeTimers();
  try {
    const { createSidebar } = await import('../src/pages/dag/sidebar');
    const scope = scopes('/app', 'a@example.org', {}, false);
    const key = scope.folder!;
    store[key] = applyFolderChange(emptyFolders(), {
      type: 'create',
      id: 'f',
      name: '研究',
      parent: null,
    });

    // 1. Collapsed sidebar boot: empty collapsed shell stays unmounted, then mounts compact icon after rail control.
    let currentWidth = 68;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => ({
      width: currentWidth,
      height: 30,
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: currentWidth,
      bottom: 30,
      toJSON: () => ({}),
    }));

    document.body.innerHTML =
      '<bard-sidenav class="collapsed"><side-navigation-content></side-navigation-content></bard-sidenav>';
    const sidebar = createSidebar(() => scope, controller.signal);
    sidebar.sync();
    await settle();
    expect(document.querySelector('dag-folders')).toBeNull();

    const sideContent = document.querySelector('side-navigation-content')!;
    sideContent.innerHTML =
      '<button data-test-id="side-nav-menu-button" aria-label="Open sidebar"></button>' +
      '<div data-test-id="new-chat-button"><a aria-label="New chat" href="/app"></a></div>';
    sidebar.sync();
    await settle();
    const collapsedMounted = document.querySelector('dag-folders')!;
    expect(collapsedMounted).toBeTruthy();
    expect(collapsedMounted.previousElementSibling?.getAttribute('data-test-id')).toBe(
      'new-chat-button',
    );
    expect(collapsedMounted.shadowRoot?.querySelector('[aria-label="展开文件夹"]')).toBeTruthy();
    expect(collapsedMounted.shadowRoot?.querySelector('.folder-row')).toBeNull();

    // 2. Expanded zero-history account (New chat + composer ready, no All/conversations-list):
    // waits brief settle window, then mounts below New chat (never prepended above top controls).
    currentWidth = 280;
    document.querySelector('bard-sidenav')!.classList.remove('collapsed');
    document.body.insertAdjacentHTML(
      'beforeend',
      '<div class="ql-editor" contenteditable="true"><p></p></div>',
    );
    sidebar.sync();
    expect(document.querySelector('dag-folders')).toBeNull();

    await vi.advanceTimersByTimeAsync(360);
    const fallbackMounted = document.querySelector('dag-folders')!;
    expect(fallbackMounted).toBeTruthy();
    expect(fallbackMounted.previousElementSibling?.getAttribute('data-test-id')).toBe(
      'new-chat-button',
    );
    expect(
      fallbackMounted.shadowRoot?.querySelector('.folder-toggle[aria-label="研究"]'),
    ).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
});
it('remembers and seamlessly restores model + inline thinking tier with zero-open fast path and focus preservation', async () => {
  const { manageModel } = await import('../src/pages/dag/model');
  document.body.innerHTML =
    '<a data-test-id="new-chat-button" href="/app">New chat</a>' +
    '<button data-test-id="bard-mode-menu-button"></button>' +
    '<div class="ql-editor" contenteditable="true"></div>';

  const trigger = document.querySelector<HTMLButtonElement>(
    '[data-test-id="bard-mode-menu-button"]',
  )!;
  const promptEditor = document.querySelector<HTMLElement>('.ql-editor')!;
  const newChatBtn = document.querySelector<HTMLAnchorElement>('[data-test-id="new-chat-button"]')!;

  let activeModel: 'hydrogen' | 'carbon' = 'carbon';
  let activeTier: 'low' | 'medium' | 'high' = 'high';
  let opens = 0;
  const silentSnapshots: boolean[] = [];
  const cloakSnapshots: boolean[] = [];

  const tierNames = { low: '低', medium: '中', high: '高' } as const;
  const syncTriggerDom = () => {
    const name = activeModel === 'carbon' ? 'Carbon' : 'Hydrogen';
    const badge =
      activeTier === 'low'
        ? ''
        : `<span class="picker-secondary-text">${tierNames[activeTier]}</span>`;
    trigger.innerHTML = `<span class="picker-label">${name}</span>${badge}<mat-icon>keyboard_arrow_down</mat-icon>`;
  };
  syncTriggerDom();

  trigger.onclick = () => {
    trigger.focus();
    const existing = document.querySelector('[data-test-id="gem-mode-menu"]');
    if (existing) {
      existing.remove();
      return;
    }
    opens++;
    silentSnapshots.push(document.documentElement.hasAttribute('data-dag-silent-model'));
    cloakSnapshots.push(document.documentElement.hasAttribute('data-dag-cloaked-model-btn'));

    const menu = document.createElement('div');
    menu.setAttribute('role', 'menu');
    menu.dataset.testId = 'gem-mode-menu';

    for (const [id, desc, ver] of [
      ['hydrogen', '日常帮助', '4 Hydrogen'],
      ['carbon', '高难任务', '4 Carbon'],
    ] as const) {
      const row = document.createElement('button');
      row.setAttribute('role', 'menuitemradio');
      row.dataset.modeId = id;
      row.setAttribute('aria-checked', String(activeModel === id));
      row.innerHTML = `<span class="label">${desc}</span><span class="sublabel">${ver}</span>`;
      row.onclick = () => {
        activeModel = id;
        // Switching models in Gemini Web resets thinking tier to Low and closes the menu.
        activeTier = 'low';
        syncTriggerDom();
        menu.remove();
      };
      menu.append(row);
    }

    const sep = document.createElement('hr');
    sep.setAttribute('role', 'separator');
    menu.append(sep);

    for (const lvl of ['low', 'medium', 'high'] as const) {
      const tierBtn = document.createElement('button');
      tierBtn.setAttribute('role', 'menuitemradio');
      tierBtn.setAttribute('aria-checked', String(activeTier === lvl));
      tierBtn.innerHTML = `<span class="label">${tierNames[lvl]}</span>`;
      tierBtn.onclick = () => {
        activeTier = lvl;
        syncTriggerDom();
        menu.remove();
      };
      menu.append(tierBtn);
    }

    document.body.append(menu);
  };

  const m = manageModel(() => 'dag:acct:a', controller.signal);
  const summary = await m.remember();
  expect(summary).toBe('4 Carbon · 高');
  expect(store['dag:acct:a:model']).toEqual({
    id: 'carbon',
    label: '4 Carbon',
    thinkingLevel: 'high',
    thinkingLabel: '高',
    triggerPrimary: 'Carbon',
    triggerBadge: '高',
  });
  expect(document.querySelector('[data-test-id="gem-mode-menu"]')).toBeNull();
  expect(document.documentElement.hasAttribute('data-dag-silent-model')).toBe(false);

  // Simulate clicking New Chat where Gemini resets to default 4 Hydrogen + Low while editor is focused.
  opens = 0;
  silentSnapshots.length = 0;
  cloakSnapshots.length = 0;
  activeModel = 'hydrogen';
  activeTier = 'low';
  syncTriggerDom();
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  promptEditor.focus();
  newChatBtn.addEventListener('click', (e) => e.preventDefault());
  newChatBtn.click();

  m.syncImmediate();

  await vi.waitFor(() => {
    expect(activeModel).toBe('carbon');
    expect(activeTier).toBe('high');
  });
  await vi.waitFor(() => {
    expect(document.querySelector('[data-test-id="gem-mode-menu"]')).toBeNull();
    expect(document.documentElement.hasAttribute('data-dag-silent-model')).toBe(false);
    expect(document.documentElement.hasAttribute('data-dag-cloaked-model-btn')).toBe(false);
  });

  expect(silentSnapshots.length).toBeGreaterThan(0);
  expect(silentSnapshots.every(Boolean)).toBe(true);
  expect(cloakSnapshots[0]).toBe(true);
  expect(document.activeElement).toBe(promptEditor);

  // Starting another new chat when Gemini already preserves Carbon + 高 skips opening the menu altogether (0 opens).
  const opensAfterRestore = opens;
  newChatBtn.click();
  m.syncImmediate();
  await settle();
  expect(opens).toBe(opensAfterRestore);
});

it('restores thinking tier from a nested submenu, ignores locked models, and cleans up silent menus on typing interrupt', async () => {
  const { manageModel } = await import('../src/pages/dag/model');
  document.body.innerHTML =
    '<a data-test-id="new-chat-button" href="/app">New chat</a>' +
    '<button data-test-id="bard-mode-menu-button">3.1 Pro</button>' +
    '<div class="ql-editor" contenteditable="true"></div>';

  const trigger = document.querySelector<HTMLButtonElement>(
    '[data-test-id="bard-mode-menu-button"]',
  )!;
  const promptEditor = document.querySelector<HTMLElement>('.ql-editor')!;
  const newChatBtn = document.querySelector<HTMLAnchorElement>('[data-test-id="new-chat-button"]')!;
  newChatBtn.addEventListener('click', (e) => e.preventDefault());

  let activeModel = 'pro';
  let activeTier: 'low' | 'medium' | 'high' = 'medium';
  let delayMenu = false;

  const closeAllOverlays = () => {
    for (const el of document.querySelectorAll('.test-overlay-el')) el.remove();
  };

  trigger.onclick = () => {
    if (document.querySelector('#main-mode-menu')) {
      closeAllOverlays();
      return;
    }
    const mainBackdrop = document.createElement('div');
    mainBackdrop.className = 'cdk-overlay-backdrop cdk-overlay-backdrop-showing test-overlay-el';
    const mainMenu = document.createElement('div');
    mainMenu.id = 'main-mode-menu';
    mainMenu.className = 'test-overlay-el';
    mainMenu.setAttribute('role', 'menu');

    const mountItems = () => {
      for (const [id, label, locked] of [
        ['pro', '3.1 Pro', false],
        ['ultra', '4 Ultra', true],
      ] as const) {
        const item = document.createElement('div');
        item.setAttribute('role', 'menuitemradio');
        item.dataset.modeId = id;
        item.setAttribute('aria-checked', String(activeModel === id));
        item.innerHTML = `<span class="label">${label}</span>${locked ? '<mat-icon fonticon="lock">lock</mat-icon>' : ''}`;
        item.onclick = () => {
          if (locked) return;
          activeModel = id;
          activeTier = 'low';
          closeAllOverlays();
        };
        mainMenu.append(item);
      }

      const subTrig = document.createElement('button');
      subTrig.id = 'thinking-sub-trigger';
      subTrig.setAttribute('role', 'menuitem');
      subTrig.setAttribute('aria-haspopup', 'menu');
      subTrig.textContent = 'Thinking level';
      subTrig.onclick = () => {
        if (document.querySelector('#thinking-submenu')) return;
        const subBackdrop = document.createElement('div');
        subBackdrop.className = 'cdk-overlay-backdrop cdk-overlay-backdrop-showing test-overlay-el';
        const subMenu = document.createElement('div');
        subMenu.id = 'thinking-submenu';
        subMenu.className = 'test-overlay-el';
        subMenu.setAttribute('role', 'menu');
        subMenu.setAttribute('aria-labelledby', 'thinking-sub-trigger');

        for (const [lvl, txt] of [
          ['low', 'Low'],
          ['medium', 'Medium'],
          ['high', 'High'],
        ] as const) {
          const opt = document.createElement('div');
          opt.setAttribute('role', 'menuitemradio');
          opt.setAttribute('aria-checked', String(activeTier === lvl));
          opt.innerHTML = `<span class="label">${txt}</span>`;
          opt.onclick = () => {
            activeTier = lvl;
            opt.setAttribute('aria-checked', 'true');
          };
          subMenu.append(opt);
        }

        subBackdrop.onclick = () => {
          subMenu.remove();
          subBackdrop.remove();
        };
        document.body.append(subBackdrop, subMenu);
      };
      mainMenu.append(subTrig);
    };

    mainBackdrop.onclick = () => {
      mainMenu.remove();
      mainBackdrop.remove();
    };
    document.body.append(mainBackdrop, mainMenu);
    if (!delayMenu) mountItems();
  };

  const docListeners = new Map<string, EventListener[]>();
  const origAdd = document.addEventListener.bind(document);
  vi.spyOn(document, 'addEventListener').mockImplementation(
    (
      type: string,
      fn: EventListenerOrEventListenerObject,
      opts?: boolean | AddEventListenerOptions,
    ) => {
      if (typeof fn === 'function') {
        docListeners.set(type, [...(docListeners.get(type) ?? []), fn]);
      }
      origAdd(type, fn, opts);
    },
  );
  const fireTrusted = (type: string, raw: Event, target: EventTarget) => {
    const proxied = new Proxy(raw, {
      get(obj, prop) {
        if (prop === 'isTrusted') return true;
        if (prop === 'target') return target;
        const val = Reflect.get(obj, prop, obj);
        return typeof val === 'function' ? val.bind(obj) : val;
      },
    });
    for (const fn of docListeners.get(type) ?? []) fn(proxied);
  };

  const m = manageModel(() => 'dag:acct:a', controller.signal);
  const summary = await m.remember();
  expect(summary).toBe('3.1 Pro · Medium');
  expect(document.querySelector('.test-overlay-el')).toBeNull();

  // Reset tier to low and verify restoration through nested submenu + multi-backdrop cleanup.
  // Bare modifier key (Meta) with isTrusted=true inside focused editor must NOT abort restoration.
  activeTier = 'low';
  promptEditor.focus();
  newChatBtn.click();
  m.syncImmediate();
  fireTrusted(
    'keydown',
    new KeyboardEvent('keydown', { key: 'Meta', metaKey: true }),
    promptEditor,
  );
  await vi.waitFor(() => expect(activeTier).toBe('medium'));
  await vi.waitFor(() => expect(document.querySelector('.test-overlay-el')).toBeNull());

  // Locked model cannot be applied if stored manually.
  store['dag:acct:a:model'] = { id: 'ultra', label: '4 Ultra', thinkingLevel: 'high' };
  for (const fn of listeners) {
    fn({ 'dag:acct:a:model': { newValue: store['dag:acct:a:model'] } }, 'local');
  }
  newChatBtn.click();
  m.syncImmediate();
  await vi.waitFor(() => expect(document.querySelector('.test-overlay-el')).toBeNull());
  expect(activeModel).toBe('pro');

  // If the user starts typing while silent menu is open awaiting items, DaG closes its silent menu without leaving it visible.
  store['dag:acct:a:model'] = { id: 'pro', label: '3.1 Pro', thinkingLevel: 'high' };
  for (const fn of listeners) {
    fn({ 'dag:acct:a:model': { newValue: store['dag:acct:a:model'] } }, 'local');
  }
  delayMenu = true;
  activeTier = 'low';
  newChatBtn.click();
  m.syncImmediate();
  await vi.waitFor(() => expect(document.querySelector('#main-mode-menu')).toBeTruthy());

  promptEditor.textContent = 'hello';
  fireTrusted('input', new Event('input', { bubbles: true }), promptEditor);

  await vi.waitFor(() => {
    expect(document.querySelector('.test-overlay-el')).toBeNull();
    expect(document.documentElement.hasAttribute('data-dag-silent-model')).toBe(false);
    expect(document.documentElement.hasAttribute('data-dag-cloaked-model-btn')).toBe(false);
  });
  expect(activeTier).toBe('low');
});
it('never closes an unrelated Gemini overlay or clicks its backdrop when cleaning up model menus', async () => {
  const { manageModel } = await import('../src/pages/dag/model');
  store['dag:acct:a:model'] = {
    id: 'carbon',
    label: '4 Carbon',
    thinkingLevel: 'high',
    thinkingLabel: '高',
  };

  document.body.innerHTML =
    '<a data-test-id="new-chat-button" href="/app">New chat</a>' +
    '<button data-test-id="bard-mode-menu-button">Hydrogen</button>' +
    '<div class="ql-editor" contenteditable="true"></div>' +
    '<div class="cdk-overlay-container"></div>';

  const overlayContainer = document.querySelector<HTMLElement>('.cdk-overlay-container')!;
  const trigger = document.querySelector<HTMLButtonElement>(
    '[data-test-id="bard-mode-menu-button"]',
  )!;
  const newChatBtn = document.querySelector<HTMLAnchorElement>('[data-test-id="new-chat-button"]')!;
  newChatBtn.addEventListener('click', (e) => e.preventDefault());

  let activeModel = 'hydrogen';
  let activeTier: 'low' | 'medium' | 'high' = 'low';
  let keepModeMenuOpenOnTierSelect = false;
  let unrelatedClosed = 0;

  const spawnUnrelatedPopup = () => {
    if (document.querySelector('#unrelated-gemini-popup')) return;
    const otherBackdrop = document.createElement('div');
    otherBackdrop.id = 'unrelated-backdrop';
    otherBackdrop.className = 'cdk-overlay-backdrop cdk-overlay-backdrop-showing';
    const otherPane = document.createElement('div');
    otherPane.className = 'cdk-overlay-pane';
    otherPane.innerHTML =
      '<div id="unrelated-gemini-popup" role="menu"><button role="menuitem">Upload file</button></div>';
    otherBackdrop.onclick = () => {
      unrelatedClosed++;
      otherPane.remove();
      otherBackdrop.remove();
    };
    overlayContainer.append(otherBackdrop, otherPane);
  };

  trigger.onclick = () => {
    const existing = document.querySelector('#owned-mode-pane');
    if (existing) {
      existing.remove();
      document.querySelector('#owned-mode-backdrop')?.remove();
      return;
    }
    const modeBackdrop = document.createElement('div');
    modeBackdrop.id = 'owned-mode-backdrop';
    modeBackdrop.className = 'cdk-overlay-backdrop cdk-overlay-backdrop-showing';
    const modePane = document.createElement('div');
    modePane.id = 'owned-mode-pane';
    modePane.className = 'cdk-overlay-pane';
    const menu = document.createElement('div');
    menu.setAttribute('role', 'menu');
    menu.dataset.testId = 'gem-mode-menu';

    const closeModeMenu = () => {
      modePane.remove();
      modeBackdrop.remove();
    };
    modeBackdrop.onclick = closeModeMenu;

    for (const [id, ver] of [
      ['hydrogen', '4 Hydrogen'],
      ['carbon', '4 Carbon'],
    ] as const) {
      const row = document.createElement('button');
      row.setAttribute('role', 'menuitemradio');
      row.dataset.modeId = id;
      row.setAttribute('aria-checked', String(activeModel === id));
      row.innerHTML = `<span class="label">${ver}</span>`;
      row.onclick = () => {
        activeModel = id;
        activeTier = 'low';
        closeModeMenu();
      };
      menu.append(row);
    }

    const sep = document.createElement('hr');
    sep.setAttribute('role', 'separator');
    menu.append(sep);

    for (const [lvl, txt] of [
      ['low', '低'],
      ['medium', '中'],
      ['high', '高'],
    ] as const) {
      const tierBtn = document.createElement('button');
      tierBtn.setAttribute('role', 'menuitemradio');
      tierBtn.setAttribute('aria-checked', String(activeTier === lvl));
      tierBtn.innerHTML = `<span class="label">${txt}</span>`;
      tierBtn.onclick = () => {
        activeTier = lvl;
        tierBtn.setAttribute('aria-checked', 'true');
        if (!keepModeMenuOpenOnTierSelect) closeModeMenu();
        // Simulate another Gemini popup opening right as the mode menu closes (or while still open).
        spawnUnrelatedPopup();
      };
      menu.append(tierBtn);
    }

    modePane.append(menu);
    overlayContainer.append(modeBackdrop, modePane);
  };

  const m = manageModel(() => 'dag:acct:a', controller.signal);

  // Case 1: Mode menu closes on tier click AND another Gemini popup opens simultaneously.
  m.syncImmediate();
  await vi.waitFor(() => {
    expect(activeModel).toBe('carbon');
    expect(activeTier).toBe('high');
    expect(document.documentElement.hasAttribute('data-dag-silent-model')).toBe(false);
  });
  await settle();
  expect(unrelatedClosed).toBe(0);
  expect(document.querySelector('#unrelated-gemini-popup')).toBeTruthy();
  expect(document.querySelector('#owned-mode-pane')).toBeNull();

  // Clean up unrelated popup and test Case 2: Mode menu stays open on tier click while another popup also opened.
  document.querySelector('#unrelated-gemini-popup')?.closest('.cdk-overlay-pane')?.remove();
  document.querySelector('#unrelated-backdrop')?.remove();
  keepModeMenuOpenOnTierSelect = true;
  activeTier = 'low';
  newChatBtn.click();
  m.syncImmediate();

  await vi.waitFor(() => {
    expect(activeTier).toBe('high');
    expect(document.querySelector('#owned-mode-pane')).toBeNull();
    expect(document.documentElement.hasAttribute('data-dag-silent-model')).toBe(false);
  });
  expect(unrelatedClosed).toBe(0);
  expect(document.querySelector('#unrelated-gemini-popup')).toBeTruthy();
});
