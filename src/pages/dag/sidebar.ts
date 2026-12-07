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
import { attachTitleTooltip } from './title-tooltip';
import { button, dialog, icon, menu, node, notice, run, saveFile, surface } from './ui';
type Pending = {
  scope: string;
  folder: string;
  from: string;
  known?: string[];
  sent: boolean;
  prompt?: string;
  created: number;
};
const scopeId = (s: Scope) => JSON.stringify([s.folder, s.personal, s.route]);
export function createSidebar(
  getScope: () => Scope,
  signal: AbortSignal,
  recoverDrafts?: () => Promise<void>,
) {
  const s = surface('folders');
  const titleTip = attachTitleTooltip(s.root, signal);
  let state = emptyFolders(),
    loaded = '',
    ticket = 0,
    failure = '',
    folded = false,
    narrow = false,
    pending: Pending | null = null;
  let pendingRevision = 0,
    busy = false,
    firstPending = true,
    activeChatId = currentId() ?? '';
  const context = () => scopeId(getScope());
  const current = (id: string) => id === context() && !signal.aborted;
  const checked = (key: string) => {
    if (!current(key))
      throw new Error(uiText('The account changed. Select again.', '帐号已切换，请重新选择'));
  };
  let voyagerChecked = false;
  function readVoyagerLocalFolders() {
    const found: ReturnType<typeof emptyFolders>[] = [];
    const seenKeys = new Set<string>();
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || seenKeys.has(k)) continue;
        if (!/^gvFolderData(?::acct:[a-z0-9]+)?$/.test(k)) continue;
        seenKeys.add(k);
        const raw = localStorage.getItem(k);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.folders) && parsed.folders.length) found.push(parsed);
      }
      if (!found.length) {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (!k || !/^gvBackup_folders/.test(k)) continue;
          const raw = localStorage.getItem(k);
          if (!raw) continue;
          const env = JSON.parse(raw);
          const data = env?.data;
          if (data && Array.isArray(data.folders) && data.folders.length) found.push(data);
        }
      }
    } catch {
      /* Ignore unreadable localStorage entries. */
    }
    return found;
  }
  async function tryAutoImportVoyager(id: string) {
    if (voyagerChecked || state.folders.length > 0) return;
    voyagerChecked = true;
    const stored = await chrome.storage.local.get('dagVoyagerFoldersImported');
    if (stored.dagVoyagerFoldersImported || !current(id)) return;
    const sources = readVoyagerLocalFolders();
    if (!sources.length) return;
    for (const data of sources) {
      await mutate({ type: 'merge', payload: exchange(data) }, id);
    }
    await chrome.storage.local.set({ dagVoyagerFoldersImported: true });
    if (state.folders.length)
      notice(
        uiText(
          `Folders imported from Voyager: ${state.folders.length}`,
          `已从 Voyager 导入 ${state.folders.length} 个文件夹`,
        ),
      );
  }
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
        if (!state.folders.length) void tryAutoImportVoyager(id);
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
  function naming(
    folder?: Folder,
    parent: string | null = null,
    onCreated?: (createdId: string, createdName: string) => Promise<void> | void,
  ) {
    const id = context(),
      d = dialog(
        folder ? uiText('Rename folder', '重命名文件夹') : uiText('New folder', '新建文件夹'),
      ),
      input = node('input');
    input.type = 'text';
    input.placeholder = uiText('Enter a folder name', '输入文件夹名称');
    input.setAttribute('aria-label', uiText('Folder name', '文件夹名称'));
    input.value = folder?.name ?? '';
    const submit = async () => {
      const trimmed = input.value.trim();
      if (!trimmed) {
        input.focus();
        return;
      }
      const createdId = folder ? folder.id : crypto.randomUUID();
      await mutate(
        folder
          ? { type: 'rename', id: folder.id, name: trimmed }
          : { type: 'create', id: createdId, name: trimmed, parent },
        id,
      );
      d.close();
      if (!folder && onCreated) await onCreated(createdId, trimmed);
    };
    d.body.append(input);
    d.foot.append(
      button(uiText('Cancel', '取消'), d.close, { cls: 'secondary' }),
      button(folder ? uiText('Save', '保存') : uiText('Create', '创建'), submit, {
        cls: 'primary',
      }),
    );
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) run(submit);
    });
    input.focus();
    input.select();
  }
  function currentFolderOf(ref: ConversationReference) {
    for (const [fid, refs] of Object.entries(state.folderContents))
      if (refs.some((c) => c.conversationId === ref.conversationId)) return fid;
    return null;
  }
  function selectFolder(ref: ConversationReference) {
    const id = context(),
      assignedId = currentFolderOf(ref),
      d = dialog(uiText('Add to folder', '加入文件夹'));
    const preview = node('div', 'dialog-context');
    preview.append(
      icon('chat'),
      node('span', 'truncate', ref.title || uiText('Current chat', '当前对话')),
    );
    d.body.append(preview);
    const ordered = folderTree({
      folders: state.folders.map((f) => ({ ...f, isExpanded: true })),
      folderContents: state.folderContents,
    });
    const list = node('div', 'list bordered-list');
    for (const { folder: f, depth } of ordered) {
      const isCurrent = f.id === assignedId;
      const pick = button(
        f.name,
        async () => {
          if (isCurrent) {
            d.close();
            return;
          }
          await mutate({ type: 'place', folder: f.id, ref }, id);
          d.close();
          notice(uiText(`Added to “${f.name}”`, `已加入「${f.name}」`));
        },
        { cls: 'folder-pick' + (isCurrent ? ' is-current' : '') },
      );
      pick.style.paddingInlineStart = 12 + Math.min(depth, 4) * 16 + 'px';
      const lead = node('span', 'pick-icon');
      lead.append(icon('folder'));
      const label = node('span', 'truncate grow', f.name);
      pick.replaceChildren(lead, label);
      if (isCurrent) {
        const mark = node('span', 'pick-current');
        mark.append(icon('check'), node('span', '', uiText('Current', '当前')));
        pick.append(mark);
      }
      list.append(pick);
    }
    if (ordered.length) d.body.append(list);
    else
      d.body.append(
        node(
          'div',
          'empty-state',
          uiText(
            'Create a folder to organize this chat.',
            '还没有文件夹，新建一个即可归档当前对话。',
          ),
        ),
      );
    const createAndMove = button(
      uiText('New folder', '新建文件夹'),
      () => {
        d.close();
        naming(undefined, null, async (createdId, createdName) => {
          await mutate({ type: 'place', folder: createdId, ref }, id);
          notice(uiText(`Added to “${createdName}”`, `已加入「${createdName}」`));
        });
      },
      { icon: 'plus', cls: 'ghost-action' },
    );
    d.foot.classList.add('foot-split');
    const left = node('div', 'foot-left');
    left.append(createAndMove);
    const right = node('div', 'foot-right');
    if (assignedId)
      right.append(
        button(
          uiText('Remove from folder', '移出文件夹'),
          async () => {
            await mutate({ type: 'place', folder: null, ref }, id);
            d.close();
            notice(uiText('Removed from folder', '已从文件夹移出'));
          },
          { cls: 'danger-ghost' },
        ),
      );
    right.append(button(uiText('Cancel', '取消'), d.close, { cls: 'secondary' }));
    d.foot.append(left, right);
  }
  function addChats(folder: Folder) {
    const id = context(),
      d = dialog(uiText(`Add to “${folder.name}”`, `添加到「${folder.name}」`), { wide: true }),
      opts = [...nativeChats(getScope().route).values()].map((v) => v.ref);
    const here = currentRef(getScope().route);
    if (here && !opts.some((c) => c.conversationId === here.conversationId)) opts.unshift(here);
    const existing = new Set((state.folderContents[folder.id] ?? []).map((c) => c.conversationId));
    const filter = node('input');
    filter.type = 'search';
    filter.placeholder = uiText('Search loaded sidebar chats…', '搜索侧栏已加载的对话…');
    filter.setAttribute(
      'aria-label',
      uiText('Filter loaded sidebar chats', '筛选侧栏已加载的对话'),
    );
    const list = node('div', 'list bordered-list');
    const picks = new Set<string>();
    const meta = node('span', 'minor');
    const go = button(
      uiText('Add', '添加'),
      async () => {
        if (!picks.size) return;
        go.disabled = true;
        try {
          let added = 0;
          for (const ref of opts)
            if (picks.has(ref.conversationId)) {
              await mutate({ type: 'place', folder: folder.id, ref }, id);
              added++;
            }
          d.close();
          if (added)
            notice(
              uiText(
                `Added to “${folder.name}”: ${added}`,
                `已添加 ${added} 段对话到「${folder.name}」`,
              ),
            );
        } finally {
          go.disabled = !picks.size;
        }
      },
      { cls: 'primary' },
    );
    const syncCount = () => {
      go.disabled = !picks.size;
      const span = go.querySelector('span');
      const label = picks.size
        ? uiText('Add (', '添加 (') + picks.size + ')'
        : uiText('Add', '添加');
      if (span) span.textContent = label;
      go.title = label;
      go.setAttribute('aria-label', label);
      meta.textContent = picks.size
        ? uiText(`Selected chats: ${picks.size}`, `已选 ${picks.size} 段对话`)
        : uiText(`Available chats: ${opts.length}`, `共 ${opts.length} 段可用对话`);
    };
    for (const ref of opts) {
      const already = existing.has(ref.conversationId);
      const row = node('label', 'choice' + (already ? ' is-disabled' : '')),
        cb = node('input');
      cb.type = 'checkbox';
      cb.checked = already;
      cb.disabled = already;
      cb.onchange = () => {
        if (cb.checked) picks.add(ref.conversationId);
        else picks.delete(ref.conversationId);
        row.classList.toggle('is-selected', cb.checked);
        syncCount();
      };
      row.append(
        cb,
        node('span', 'truncate grow', ref.title || uiText('Untitled chat', '未命名对话')),
      );
      if (already)
        row.append(node('span', 'choice-badge', uiText('Already in folder', '已在其中')));
      list.append(row);
    }
    const emptySearch = node('div', 'empty-state', uiText('No matching chats', '没有匹配的对话'));
    emptySearch.hidden = true;
    filter.oninput = () => {
      const q = filter.value.trim().toLowerCase();
      let shown = 0;
      for (const el of list.children) {
        if (el === emptySearch) continue;
        const match = !q || (el.textContent ?? '').toLowerCase().includes(q);
        (el as HTMLElement).hidden = !match;
        if (match) shown++;
      }
      emptySearch.hidden = shown > 0 || !opts.length;
    };
    if (!opts.length)
      list.append(
        node(
          'div',
          'empty-state',
          uiText(
            'Open a chat or expand recent chats in the Gemini sidebar first.',
            '打开一段对话，或先展开 Gemini 的最近对话列表。',
          ),
        ),
      );
    else list.append(emptySearch);
    d.body.append(filter, list);
    syncCount();
    d.foot.classList.add('foot-split');
    const right = node('div', 'foot-right');
    right.append(button(uiText('Cancel', '取消'), d.close, { cls: 'secondary' }), go);
    d.foot.append(meta, right);
    if (opts.length) filter.focus();
  }
  function removeFolder(f: Folder) {
    const id = context(),
      d = dialog(uiText(`Remove “${f.name}”?`, `移除「${f.name}」？`));
    d.body.append(
      node(
        'div',
        'minor',
        uiText(
          'Chats stay in Gemini. Subfolders move up one level.',
          '其中的对话仍在 Gemini，子文件夹会上移一级。',
        ),
      ),
    );
    d.foot.append(
      button(uiText('Cancel', '取消'), d.close, { cls: 'secondary' }),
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
    const sources = readVoyagerLocalFolders();
    if (sources.length)
      d.body.append(
        button(
          uiText('Import Voyager folders from this page', '导入本页的 Voyager 文件夹副本'),
          async () => {
            for (const data of sources)
              await mutate({ type: 'merge', payload: exchange(data) }, id);
            await chrome.storage.local.set({ dagVoyagerFoldersImported: true });
            d.close();
            notice(uiText('Voyager folders imported', '已导入 Voyager 文件夹'));
          },
          { cls: 'secondary' },
        ),
      );
  }
  function setPending(value: Pending | null) {
    pendingRevision++;
    pending = value;
    return request('pending', { value });
  }
  let lastComposerText = '';
  const normalizePrompt = (text: string) =>
    text
      .replace(/\u200b/g, '')
      .trim()
      .replace(/\s+/g, ' ');
  async function begin(folder: string) {
    const id = context();
    if (!document.querySelector(newSelector))
      throw new Error(uiText('Expand the Gemini sidebar first', '请先展开 Gemini 侧栏'));
    const known = [...nativeChats(getScope().route).keys()];
    lastComposerText = '';
    await setPending({
      scope: id,
      folder,
      from: currentId() ?? '',
      known,
      sent: false,
      created: Date.now(),
    });
    checked(id);
    openNew();
    const folderName = state.folders.find((f) => f.id === folder)?.name ?? '';
    notice(
      uiText(
        `The next new chat will be added to “${folderName}”`,
        `下一段新对话会加入「${folderName}」`,
      ),
    );
  }
  function markSend(allowEmpty = false) {
    if (!pending || pending.scope !== context() || !newChat()) return;
    const live = normalizePrompt(composerText(editor()));
    const value = live || lastComposerText;
    if (value) {
      lastComposerText = '';
      void setPending({ ...pending, sent: true, prompt: hashString(value) });
    } else if (allowEmpty && !pending.sent) {
      void setPending({ ...pending, sent: true });
    }
  }
  document.addEventListener(
    'input',
    (e) => {
      if (!pending || pending.sent || !newChat()) return;
      const ed = editor();
      if (!ed || !ed.contains(e.target as Node)) return;
      const value = normalizePrompt(composerText(ed));
      if (value) lastComposerText = value;
    },
    { capture: true, signal },
  );
  window.addEventListener(
    'pointerdown',
    (e) => {
      const el = e.target;
      if (!(el instanceof Element)) return;
      const sendBtn = el.closest<HTMLButtonElement>(sendSelector);
      if (sendBtn && !sendBtn.disabled && sendBtn.getAttribute('aria-disabled') !== 'true') {
        markSend(true);
      }
    },
    { capture: true, signal },
  );
  window.addEventListener(
    'click',
    (e) => {
      const el = e.target;
      if (!(el instanceof Element)) return;
      const sendBtn = el.closest<HTMLButtonElement>(sendSelector);
      if (sendBtn) {
        if (!sendBtn.disabled && sendBtn.getAttribute('aria-disabled') !== 'true') markSend(true);
        return;
      }
      if (e.isTrusted && el.closest(sideSelector) && pending) {
        const navLink = el.closest<HTMLAnchorElement>('a[href]');
        if (
          navLink &&
          !navLink.matches(newSelector) &&
          !navLink.closest('[data-test-id="new-chat-button"]')
        ) {
          lastComposerText = '';
          void setPending(null);
        }
      }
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
        e.keyCode !== 229 &&
        editor()?.contains(e.target as Node)
      )
        markSend();
    },
    { capture: true, signal },
  );
  window.addEventListener(
    'submit',
    (e) => {
      if (e.target instanceof Element && e.target.contains(editor() ?? null)) markSend(true);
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
    if (pending.known?.includes(ref.conversationId)) return;
    const first = document.querySelector<HTMLElement>(questionSelector);
    if (!first) return;
    if (pending.prompt && hashString(normalizePrompt(questionText(first))) !== pending.prompt)
      return;
    busy = true;
    const item = pending;
    const folderName = state.folders.find((f) => f.id === item.folder)?.name ?? '';
    void mutate({ type: 'place', folder: item.folder, ref }, item.scope)
      .then(() => {
        if (folderName) notice(uiText(`Added to “${folderName}”`, `已加入「${folderName}」`));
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
    titleTip.hide();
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
            ...(recoverDrafts
              ? [
                  [uiText('Recover unconfirmed messages', '找回待确认的消息'), recoverDrafts] as [
                    string,
                    () => unknown,
                  ],
                ]
              : []),
            [uiText('Import folder backup', '导入文件夹备份'), transfer],
            [
              uiText('Export folder backup (JSON)', '导出文件夹备份 (JSON)'),
              () => {
                if (failure) throw new Error(failure);
                saveFile(
                  uiText('DaG folder backup.json', 'DaG 文件夹备份.json'),
                  new Blob([JSON.stringify(exchange(state), null, 2)], {
                    type: 'application/json',
                  }),
                );
                notice(uiText('Folder backup exported', '已导出文件夹结构备份'));
              },
            ],
          ]),
        { icon: 'more', small: true },
      );
    const headingActions = node('div', 'folder-heading-actions');
    headingActions.append(add, more);
    top.append(title, headingActions);
    area.append(top, contents);
    add.disabled = !getScope().folder || !!failure;
    more.disabled = !getScope().folder;
    if (failure)
      contents.append(button(failure + uiText(' · Retry', ' · 重试'), read, { cls: 'minor' }));
    if (!getScope().folder)
      contents.append(
        node('span', 'folder-empty', uiText('Identifying Gemini account', '正在识别 Gemini 帐号')),
      );
    activeChatId = currentId() ?? '';
    if (!failure && getScope().folder && !state.folders.length)
      contents.append(
        node(
          'span',
          'folder-empty',
          uiText('Click + to create a folder', '点击右上角 + 新建文件夹'),
        ),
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
        const items = state.folderContents[f.id] ?? [];
        const expanded = f.isExpanded !== false;
        const toggle = button(
          f.name,
          () => mutate({ type: 'expand', id: f.id, value: !expanded }, id),
          { cls: 'grow folder-toggle' },
        );
        const iconSlot = node('span', 'folder-icon-slot');
        const glyph = node('span', 'folder-glyph');
        glyph.append(icon('folder'));
        const chev = node('span', 'folder-chevron');
        chev.append(icon(expanded ? 'down' : 'arrow'));
        iconSlot.append(glyph, chev);
        toggle.replaceChildren(iconSlot, node('span', 'truncate', f.name));
        toggle.setAttribute('aria-expanded', String(expanded));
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
        row.append(toggle);
        if (items.length) row.append(node('span', 'folder-count', String(items.length)));
        row.append(more);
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
        if (!expanded || !items.length) continue;
        const branch = node('div', 'folder-branch');
        branch.style.marginInlineStart = Math.min(depth, 5) * 10 + 13 + 'px';
        for (const ref of items) {
          const item = node('div', 'row chat-row');
          item.dataset.chatId = ref.conversationId;
          const isCurrent = !!activeChatId && ref.conversationId === activeChatId;
          if (isCurrent) item.setAttribute('data-active', '');
          const link = button(
            ref.title || uiText('Chat', '对话'),
            () => openChat(ref, getScope().route),
            {
              cls: 'grow filed',
            },
          );
          link.removeAttribute('title');
          if (isCurrent) link.setAttribute('aria-current', 'page');
          const act = button(uiText('Add to folder', '加入文件夹'), () => selectFolder(ref), {
            icon: 'more',
            small: true,
            cls: 'reveal',
          });
          item.append(link, act);
          branch.append(item);
        }
        contents.append(branch);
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
      const nextChatId = currentId() ?? '';
      if (nextChatId !== activeChatId) {
        activeChatId = nextChatId;
        for (const item of s.root.querySelectorAll<HTMLElement>('[data-chat-id]')) {
          const isCurrent = !!activeChatId && item.dataset.chatId === activeChatId;
          item.toggleAttribute('data-active', isCurrent);
          const link = item.querySelector<HTMLButtonElement>('.filed');
          if (link) {
            if (isCurrent) link.setAttribute('aria-current', 'page');
            else link.removeAttribute('aria-current');
          }
        }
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
