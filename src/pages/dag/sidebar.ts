import { uiText } from './locale';
import { hashString, type Scope } from './account';
import { folderRequest, request } from './bridge';
import { emptyFolders, exchange, folderTree, sameSortGroup, type FolderChange } from './folders';
import type { Folder, ConversationReference } from './folder-types';
import {
  composerText,
  questionSelector,
  questionText,
  currentId,
  currentRef,
  editor,
  nativeChats,
  newChat,
  newSelector,
  openChat,
  openNew,
  sendSelector,
  sideSelector,
  validChatUrl,
} from './gemini';
import { conversationKeys, extractConversationIdFromHref } from './identity';
import { button, dialog, icon, menu, node, notice, run, saveFile, surface } from './ui';
type Pending = {
  scope: string;
  folder: string;
  from: string;
  sent: boolean;
  prompt?: string;
  created: number;
};
const scopeId = (s: Scope) => JSON.stringify([s.folder, s.personal, s.route]);
export function createSidebar(
  getScope: () => Scope,
  extras: () => [string, () => unknown][],
  signal: AbortSignal,
) {
  const s = surface('folders');
  let state = emptyFolders(),
    loaded = '',
    ticket = 0,
    failure = '',
    folded = false,
    narrow = false,
    pending: Pending | null = null;
  let pendingRevision = 0,
    busy = false,
    firstPending = true;
  const context = () => scopeId(getScope());
  const current = (id: string) => id === context() && !signal.aborted;
  const checked = (key: string) => {
    if (!current(key))
      throw new Error(uiText('The account changed. Select again.', '帐号已切换，请重新选择'));
  };
  async function read() {
    const id = context(),
      key = getScope().folder,
      version = ++ticket;
    if (loaded !== id) {
      state = emptyFolders();
      failure = '';
      loaded = id;
      render();
    }
    if (!key) return;
    try {
      const data = await folderRequest(key);
      if (version === ticket && current(id)) {
        state = data;
        failure = '';
        render();
      }
    } catch (e) {
      if (version === ticket && current(id)) {
        failure = e instanceof Error ? e.message : String(e);
        render();
      }
    }
  }
  async function mutate(change: FolderChange, id: string) {
    checked(id);
    const key = getScope().folder;
    if (!key) throw new Error(uiText('Identifying Gemini account', '正在识别 Gemini 帐号'));
    const version = ++ticket;
    const data = await folderRequest(key, change);
    if (current(id) && version === ticket) {
      state = data;
      failure = '';
      render();
    }
  }
  function naming(folder?: Folder, parent: string | null = null) {
    const id = context(),
      d = dialog(
        folder ? uiText('Rename folder', '重命名文件夹') : uiText('New folder', '新建文件夹'),
      ),
      input = node('input');
    input.type = 'text';
    input.placeholder = uiText('Folder name', '文件夹名称');
    input.setAttribute('aria-label', input.placeholder);
    input.value = folder?.name ?? '';
    const submit = async () => {
      if (!input.value.trim()) {
        input.focus();
        return;
      }
      await mutate(
        folder
          ? { type: 'rename', id: folder.id, name: input.value }
          : { type: 'create', id: crypto.randomUUID(), name: input.value, parent },
        id,
      );
      d.close();
    };
    d.body.append(input);
    d.foot.append(button(uiText('Save', '保存'), submit, { cls: 'primary' }));
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) run(submit);
    });
    input.focus();
    input.select();
  }
  function selectFolder(ref: ConversationReference) {
    const id = context(),
      d = dialog(uiText('Move to folder', '移动到文件夹'));
    d.body.append(node('div', 'minor truncate', ref.title));
    for (const f of state.folders)
      d.body.append(
        button(
          f.name,
          async () => {
            await mutate({ type: 'place', folder: f.id, ref }, id);
            d.close();
          },
          { icon: 'folder' },
        ),
      );
    if (!state.folders.length)
      d.body.append(
        node(
          'span',
          'minor',
          uiText('Create a folder first to organize this chat.', '先创建一个文件夹即可归档对话。'),
        ),
      );
    d.foot.append(
      button(uiText('Remove from folder', '从文件夹移出'), async () => {
        await mutate({ type: 'place', folder: null, ref }, id);
        d.close();
      }),
    );
  }
  function addChats(folder: Folder) {
    const id = context(),
      d = dialog(uiText('Add chats', '添加对话')),
      opts = [...nativeChats(getScope().route).values()].map((v) => v.ref);
    const here = currentRef(getScope().route);
    if (here && !opts.some((c) => c.conversationId === here.conversationId)) opts.unshift(here);
    const filter = node('input');
    filter.type = 'search';
    filter.placeholder = uiText('Filter loaded sidebar chats', '筛选侧栏已加载的对话');
    filter.setAttribute('aria-label', filter.placeholder);
    const list = node('div', 'list');
    const picks = new Set<string>();
    for (const ref of opts) {
      const row = node('label', 'choice'),
        cb = node('input');
      cb.type = 'checkbox';
      cb.onchange = () => {
        if (cb.checked) picks.add(ref.conversationId);
        else picks.delete(ref.conversationId);
      };
      row.append(cb, node('span', 'truncate', ref.title));
      list.append(row);
    }
    filter.oninput = () => {
      for (const el of list.children)
        (el as HTMLElement).hidden = !(el.textContent ?? '')
          .toLowerCase()
          .includes(filter.value.toLowerCase());
    };
    if (!opts.length)
      list.append(
        node(
          'span',
          'minor',
          uiText(
            'Open a chat or expand recent chats in the Gemini sidebar first.',
            '打开一段对话，或先展开 Gemini 的最近对话列表。',
          ),
        ),
      );
    d.body.append(filter, list);
    const go = button(
      uiText(`Add to “${folder.name}”`, `添加到「${folder.name}」`),
      async () => {
        go.disabled = true;
        try {
          for (const ref of opts)
            if (picks.has(ref.conversationId))
              await mutate({ type: 'place', folder: folder.id, ref }, id);
          d.close();
        } finally {
          go.disabled = false;
        }
      },
      { cls: 'primary' },
    );
    d.foot.append(go);
  }
  function removeFolder(f: Folder) {
    const id = context(),
      d = dialog(uiText(`Remove “${f.name}”?`, `移除「${f.name}」？`));
    d.body.append(
      node(
        'div',
        '',
        uiText(
          'Chats stay in Gemini. Subfolders move up one level.',
          '其中的对话仍在 Gemini，子文件夹会上移一级。',
        ),
      ),
    );
    d.foot.append(
      button(uiText('Cancel', '取消'), d.close),
      button(
        uiText('Remove folder', '移除文件夹'),
        async () => {
          await mutate({ type: 'delete', id: f.id }, id);
          d.close();
        },
        { cls: 'danger' },
      ),
    );
  }
  function transfer() {
    const id = context(),
      d = dialog(uiText('Import folders', '导入文件夹'));
    const input = node('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.setAttribute(
      'aria-label',
      uiText('Choose a DaG or Voyager folder JSON file', '选择 DaG 或 Voyager 文件夹 JSON'),
    );
    d.body.append(
      node(
        'div',
        'minor',
        uiText(
          'Merge Gemini folders exported by DaG or Voyager. Existing folder assignments take priority.',
          '合并 DaG 或 Voyager 导出的 Gemini 文件夹，已有归属优先。',
        ),
      ),
      input,
    );
    const load = async (payload: unknown) => {
      await mutate({ type: 'merge', payload }, id);
      d.close();
      notice(uiText('Folders merged', '文件夹已合并'));
    };
    d.foot.append(
      button(
        uiText('Import file', '导入文件'),
        async () => {
          if (!input.files?.[0])
            throw new Error(uiText('Select a JSON backup', '请选择 JSON 备份'));
          await load(JSON.parse(await input.files[0].text()));
        },
        { cls: 'primary' },
      ),
    );
    const key = getScope().folder?.replace(/^dagFolderData/, 'gvFolderData');
    const mirror = key && localStorage.getItem(key);
    if (mirror)
      d.body.append(
        button(
          uiText('Import Voyager folders from this page', '导入本页的 Voyager 文件夹副本'),
          () => load(exchange(JSON.parse(mirror))),
        ),
      );
  }
  function setPending(value: Pending | null) {
    pendingRevision++;
    pending = value;
    return request('pending', { value });
  }
  async function begin(folder: string) {
    const id = context();
    if (!document.querySelector(newSelector))
      throw new Error(uiText('Expand the Gemini sidebar first', '请先展开 Gemini 侧栏'));
    await setPending({
      scope: id,
      folder,
      from: currentId() ?? '',
      sent: false,
      created: Date.now(),
    });
    checked(id);
    openNew();
    notice(
      uiText(
        `The next new chat will be added to “${state.folders.find((f) => f.id === folder)?.name}”`,
        `下一段新对话会加入「${state.folders.find((f) => f.id === folder)?.name}」`,
      ),
    );
  }
  function markSend() {
    if (!pending || pending.scope !== context() || !newChat()) return;
    const value = composerText(editor()).trim().replace(/\s+/g, ' ');
    if (value) void setPending({ ...pending, sent: true, prompt: hashString(value) });
  }
  window.addEventListener(
    'click',
    (e) => {
      const el = e.target;
      if (!(el instanceof Element)) return;
      if (el.closest(sendSelector)) {
        markSend();
        return;
      }
      if (e.isTrusted && el.closest(sideSelector) && el.closest('a,button') && pending)
        void setPending(null);
    },
    { capture: true, signal },
  );
  window.addEventListener(
    'keydown',
    (e) => {
      if (
        e.key === 'Enter' &&
        !e.shiftKey &&
        !e.isComposing &&
        editor()?.contains(e.target as Node)
      )
        markSend();
    },
    { capture: true, signal },
  );
  window.addEventListener(
    'submit',
    (e) => {
      if (e.target instanceof Element && e.target.contains(editor() ?? null)) markSend();
    },
    { capture: true, signal },
  );
  function reconcilePending() {
    if (firstPending) {
      firstPending = false;
      const rev = pendingRevision;
      void request<Pending | null>('pending')
        .then((val) => {
          if (rev !== pendingRevision || signal.aborted) return;
          pending = val;
          reconcilePending();
        })
        .catch(() => {});
    }
    if (!pending || busy || pending.scope !== context() || !pending.sent) return;
    const ref = currentRef(getScope().route);
    if (!ref || ref.conversationId === pending.from) return;
    const first = document.querySelector<HTMLElement>(questionSelector);
    if (!first || hashString(questionText(first).replace(/\s+/g, ' ')) !== pending.prompt) return;
    busy = true;
    const item = pending;
    void mutate({ type: 'place', folder: item.folder, ref }, item.scope)
      .then(() => {
        if (pending === item) return setPending(null);
      })
      .catch((e) => {
        notice(String(e));
        if (pending === item) void setPending(null);
      })
      .finally(() => {
        busy = false;
      });
  }
  let filedIds = new Set<string>();
  let hiddenRows = new Set<Element>();
  function syncFiledRows(list: Element | null) {
    const next = new Set<Element>();
    if (list && filedIds.size) {
      for (const link of list.querySelectorAll<HTMLAnchorElement>('a[href]')) {
        if (link.origin !== location.origin) continue;
        const id = extractConversationIdFromHref(link.pathname);
        if (!id || !filedIds.has(id)) continue;
        const row = link.closest(
          'gem-nav-list-item[data-test-id="conversation"],conversation-list-item,li,[data-test-id="conversation-item"],.conversation-items-container',
        );
        const target = row && list.contains(row) && row !== list ? row : link;
        next.add(target);
        const actions = target.nextElementSibling;
        if (actions?.matches('.conversation-actions-container')) next.add(actions);
      }
    }
    for (const row of next) {
      if (!row.hasAttribute('data-dag-filed-row')) row.setAttribute('data-dag-filed-row', '');
    }
    for (const row of hiddenRows) {
      if (!next.has(row)) row.removeAttribute('data-dag-filed-row');
    }
    hiddenRows = next;
  }
  const chatListSelector =
    'conversations-list,[data-test-id="conversations-list"],.chat-history-list';
  const allSectionSelector = 'expandable-section[data-test-id="chats-expandable-section"]';
  function allList(container: Element | null) {
    const section = container?.querySelector(allSectionSelector);
    return (
      section?.querySelector(chatListSelector) ??
      section ??
      container?.querySelector(chatListSelector) ??
      null
    );
  }
  function render() {
    filedIds = new Set(
      Object.values(state.folderContents).flatMap((refs) => refs.flatMap(conversationKeys)),
    );
    syncFiledRows(allList(document.querySelector(sideSelector)));
    const id = context();
    const area = node('div', 'folder-area'),
      top = node('div', 'folder-heading'),
      contents = node('div', 'folder-contents');
    contents.id = 'dag-folder-items';
    contents.hidden = folded;
    if (narrow) {
      const toggle = document.querySelector<HTMLElement>(
        'button[aria-label="Open sidebar"],button[aria-label="打开侧边栏"],button[data-test-id="side-nav-menu-button"],side-nav-menu-button button',
      );
      area.append(
        button(uiText('Expand folders', '展开文件夹'), () => toggle?.click(), {
          icon: 'folder',
          small: true,
        }),
      );
      s.root.replaceChildren(area);
      return;
    }
    const title = button(
      uiText('Folders', '文件夹'),
      () => {
        folded = !folded;
        title.setAttribute('aria-expanded', String(!folded));
        contents.hidden = folded;
      },
      { cls: 'folder-title' },
    );
    title.append(icon('down'));
    title.setAttribute('aria-expanded', String(!folded));
    title.setAttribute('aria-controls', contents.id);
    const add = button(uiText('New folder', '新建文件夹'), () => naming(), {
        icon: 'plus',
        small: true,
      }),
      more = button(
        uiText('Folder actions', '文件夹操作'),
        () =>
          menu(more, [
            [
              uiText('Move current chat', '移动当前对话'),
              () => {
                const ref = currentRef(getScope().route);
                if (!ref) throw new Error(uiText('Open a chat first', '请先打开一段对话'));
                selectFolder(ref);
              },
            ],
            [uiText('Import folders', '导入文件夹'), transfer],
            [
              uiText('Export folders', '导出文件夹'),
              () => {
                if (failure) throw new Error(failure);
                saveFile(
                  uiText('DaG folders.json', 'DaG 文件夹.json'),
                  new Blob([JSON.stringify(exchange(state), null, 2)], {
                    type: 'application/json',
                  }),
                );
              },
            ],
            ...extras(),
          ]),
        { icon: 'more', small: true },
      );
    top.append(title, node('div', 'grow'), add, more);
    area.append(top, contents);
    add.disabled = !getScope().folder || !!failure;
    more.disabled = !getScope().folder;
    if (failure)
      contents.append(button(failure + uiText(' · Retry', ' · 重试'), read, { cls: 'minor' }));
    if (!getScope().folder)
      contents.append(
        node('span', 'minor', uiText('Identifying Gemini account', '正在识别 Gemini 帐号')),
      );
    let dragging: Folder | null = null;
    let indicator: HTMLElement | null = null;
    function clearIndicator() {
      indicator?.removeAttribute('data-insert');
      indicator = null;
    }
    if (!failure)
      for (const { folder: f, depth } of folderTree(state)) {
        const row = node('div', 'row folder-row');
        row.style.paddingInlineStart = Math.min(depth, 5) * 10 + 'px';
        const toggle = button(
          f.name,
          () => mutate({ type: 'expand', id: f.id, value: f.isExpanded === false }, id),
          { icon: f.isExpanded === false ? 'arrow' : 'down', cls: 'grow folder-toggle' },
        );
        toggle.setAttribute('aria-expanded', String(f.isExpanded !== false));
        const more = button(
          uiText(`Actions for ${f.name}`, `${f.name}的操作`),
          () =>
            menu(more, [
              [uiText('Start a chat here', '在这里开新对话'), () => begin(f.id)],
              [uiText('Add existing chats', '添加已有对话'), () => addChats(f)],
              [uiText('Create subfolder', '创建子文件夹'), () => naming(undefined, f.id)],
              [uiText('Rename', '重命名'), () => naming(f)],
              [uiText('Remove folder', '移除文件夹'), () => removeFolder(f)],
            ]),
          { icon: 'more', small: true, cls: 'reveal' },
        );
        row.append(toggle, more);
        toggle.draggable = true;
        toggle.title = uiText('Drag to reorder folders at this level', '拖动调整同级文件夹顺序');
        toggle.addEventListener('dragstart', (e) => {
          if (!e.dataTransfer) return;
          dragging = f;
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('application/x-dag-folder', f.id);
        });
        toggle.addEventListener('dragend', () => {
          dragging = null;
          clearIndicator();
        });
        const position = (e: DragEvent) => {
          const bounds = row.getBoundingClientRect();
          return e.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after';
        };
        row.addEventListener('dragover', (e) => {
          if (dragging) {
            clearIndicator();
            if (dragging !== f && sameSortGroup(dragging, f)) {
              e.preventDefault();
              indicator = row;
              row.dataset.insert = position(e);
            }
            return;
          }
          if (e.dataTransfer?.types.includes('text/uri-list')) {
            e.preventDefault();
            row.setAttribute('data-drop-target', '');
          }
        });
        row.addEventListener('dragleave', (e) => {
          if (!row.contains(e.relatedTarget as Node | null)) {
            row.removeAttribute('data-drop-target');
            if (indicator === row) clearIndicator();
          }
        });
        row.addEventListener('drop', (e) => {
          e.preventDefault();
          row.removeAttribute('data-drop-target');
          if (dragging) {
            const source = dragging;
            dragging = null;
            clearIndicator();
            if (source !== f && sameSortGroup(source, f)) {
              const change = {
                type: 'reorder',
                id: source.id,
                target: f.id,
                position: position(e),
              } as const;
              run(() => mutate(change, id));
            }
            return;
          }
          const href = e.dataTransfer?.getData('text/uri-list')?.split('\n')[0];
          const url = href && validChatUrl(href, getScope().route);
          const chatId = url && extractConversationIdFromHref(url);
          const ref = chatId && nativeChats(getScope().route).get(chatId)?.ref;
          if (ref) run(() => mutate({ type: 'place', folder: f.id, ref }, id));
        });
        contents.append(row);
        if (f.isExpanded === false) continue;
        for (const ref of state.folderContents[f.id] ?? []) {
          const item = node('div', 'row');
          item.style.paddingInlineStart = Math.min(depth + 1, 6) * 10 + 'px';
          const link = button(
            ref.title || uiText('Chat', '对话'),
            () => openChat(ref, getScope().route),
            {
              cls: 'grow filed',
            },
          );
          const act = button(uiText('Move this chat', '移动此对话'), () => selectFolder(ref), {
            icon: 'more',
            small: true,
            cls: 'reveal',
          });
          item.append(link, act);
          contents.append(item);
        }
      }
    s.root.replaceChildren(area);
  }
  const changed = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    const key = getScope().folder;
    if (area !== 'local' || !key || !changes[key]) return;
    if (changes[key].newValue) {
      try {
        localStorage.setItem(key, JSON.stringify(changes[key].newValue));
      } catch {
        /* Durable extension storage is authoritative. */
      }
    }
    void read();
  };
  chrome.storage.onChanged.addListener(changed);
  signal.addEventListener('abort', () => {
    if (chrome.runtime?.id) chrome.storage.onChanged.removeListener(changed);
    syncFiledRows(null);
    s.el.remove();
  });
  return {
    render,
    sync() {
      const nav = document.querySelector(sideSelector);
      const container = nav?.querySelector('side-navigation-content') ?? nav;
      if (!container) {
        s.el.remove();
        return;
      }
      const chats = allList(container);
      if (loaded === context()) syncFiledRows(chats);
      const anchor =
        container.querySelector(allSectionSelector) ??
        chats?.closest('expandable-section') ??
        chats ??
        container.querySelectorAll('mat-nav-list')[1];
      const nextNarrow =
        !!nav?.matches('.collapsed') ||
        !!nav?.querySelector('bard-sidenav.collapsed') ||
        (!!nav && nav.getBoundingClientRect().width > 0 && nav.getBoundingClientRect().width < 120);
      s.el.toggleAttribute('data-section-peer', !!anchor?.matches('expandable-section'));
      // The chat list lives inside All. Mount beside its section so All can close independently.
      if (anchor) {
        if (s.el.nextElementSibling !== anchor) anchor.before(s.el);
      } else if (!container.contains(s.el)) container.prepend(s.el);
      if (narrow !== nextNarrow) {
        narrow = nextNarrow;
        render();
      }
      if (loaded !== context()) void read();
      reconcilePending();
    },
    moveCurrent() {
      const ref = currentRef(getScope().route);
      if (ref) selectFolder(ref);
      else notice(uiText('Open a chat first', '请先打开一段对话'));
    },
  };
}
