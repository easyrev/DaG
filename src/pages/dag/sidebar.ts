import { uiText } from './locale';
import type { Scope } from './account';
import { folderRequest } from './bridge';
import {
  applyFolderChange,
  canMoveFolder,
  decodeFolders,
  emptyFolders,
  exchange,
  folderTree,
  type FolderChange,
  type FolderDropPosition,
} from './folders';
import type { Folder, FolderData, ConversationReference } from './folder-types';
import {
  ALL_SECTION_SELECTOR,
  createFiledRowsController,
  resolveAllChatsContainer,
} from './folders/filed-rows';
import {
  createAutoLegacyImporter,
  importLegacyFoldersFromPage,
  readLegacyPageFolders,
} from './folders/legacy-import';
import { createPendingFilingController } from './folders/pending-filing';
import {
  currentId,
  currentRef,
  editor,
  isPlaceholderChatTitle,
  modelSelector,
  nativeChats,
  newSelector,
  openChat,
  pageNativeTitle,
  questionSelector,
  sideSelector,
  validChatUrl,
} from './gemini';
import { conversationKeys, extractConversationIdFromHref } from './identity';
import { attachTitleTooltip } from './title-tooltip';
import { button, dialog, icon, menu, node, notice, run, saveFile, surface } from './ui';

const scopeId = (s: Scope) => JSON.stringify([s.folder, s.personal, s.route]);
const MAX_SIDEBAR_WIDTH = 520;
const FALLBACK_MOUNT_DELAY_MS = 350;
const SIDEBAR_TOGGLE_SELECTOR =
  'button[aria-label="Open sidebar"],button[aria-label="打开侧边栏"],button[data-test-id="side-nav-menu-button"],side-nav-menu-button button,chat-app-side-nav-menu-button button';

function directChildContaining(parent: Element, descendant: Element | null): Element | null {
  let cur = descendant;
  while (cur && cur.parentElement && cur.parentElement !== parent) {
    cur = cur.parentElement;
  }
  return cur?.parentElement === parent ? cur : null;
}

export function createSidebar(
  getScope: () => Scope,
  signal: AbortSignal,
  recoverDrafts?: () => Promise<void>,
) {
  const s = surface('folders');
  const titleTip = attachTitleTooltip(s.root, signal);
  const filedRows = createFiledRowsController();

  let state = emptyFolders(),
    loaded = '',
    hydrated = '',
    ticket = 0,
    failure = '',
    folded = false,
    narrow = false,
    activeChatId = currentId() ?? '',
    trackedPageChatId = activeChatId,
    lastObservedPageTitle = pageNativeTitle(),
    blockedPageTitle = '',
    queuedTitles: Record<string, string> = {},
    flushingTitles = false;
  const observedDomTitles = new Map<string, string>();

  const observedElements = new Set<Element>();
  const observedWidths = new WeakMap<Element, number>();
  let fallbackTimer = 0;
  let fallbackContainer: Element | null = null;
  let fallbackReadyContainer: Element | null = null;
  let rememberedAnchor: Element | null = null;

  function clearFallbackTimer() {
    if (fallbackTimer) {
      clearTimeout(fallbackTimer);
      fallbackTimer = 0;
    }
    fallbackContainer = null;
  }

  function unmountSidebar() {
    filedRows.sync(null);
    s.el.remove();
  }

  function syncFiledRows(chats: Element | null) {
    filedRows.sync(s.el.isConnected && hydrated === context() ? chats : null);
  }

  const resizeObserver =
    typeof ResizeObserver === 'function'
      ? new ResizeObserver((entries) => {
          let widthChanged = false;
          for (const entry of entries) {
            if (!observedElements.has(entry.target)) continue;
            const nextWidth = entry.target.getBoundingClientRect().width || entry.contentRect.width;
            if (observedWidths.get(entry.target) !== nextWidth) {
              observedWidths.set(entry.target, nextWidth);
              widthChanged = true;
            }
          }
          if (widthChanged) placeSidebar(document.querySelector(sideSelector));
        })
      : null;

  function bindSidebarResize(targets: readonly (Element | null)[]) {
    const next = new Set<Element>();
    for (const el of targets) if (el) next.add(el);
    for (const prev of observedElements) {
      if (!next.has(prev)) {
        resizeObserver?.unobserve(prev);
        observedElements.delete(prev);
      }
    }
    for (const el of next) {
      if (!observedElements.has(el)) {
        observedElements.add(el);
        resizeObserver?.observe(el);
      }
    }
  }

  function elementWidth(el: Element | null): number {
    if (!el) return 0;
    return el.getBoundingClientRect().width || (observedWidths.get(el) ?? 0);
  }

  function hasSidebarGeometry(
    nav: Element,
    container: Element,
    mountParent: Element,
    anchor: Element | null,
  ): boolean {
    const nw = elementWidth(nav);
    const cw = container !== nav ? elementWidth(container) : nw;
    const pw = mountParent !== container && mountParent !== nav ? elementWidth(mountParent) : cw;
    const aw = anchor ? elementWidth(anchor) : 0;

    if (nw > MAX_SIDEBAR_WIDTH || cw > MAX_SIDEBAR_WIDTH || pw > MAX_SIDEBAR_WIDTH) {
      return false;
    }

    const boundedAnchorWidth = aw > 0 && aw <= MAX_SIDEBAR_WIDTH ? aw : 0;
    const innerWidth =
      container !== nav ? pw || cw || boundedAnchorWidth : pw || boundedAnchorWidth || nw;
    return innerWidth > 0 && innerWidth <= MAX_SIDEBAR_WIDTH;
  }

  function computeNarrow(nav: Element, container: Element, mountParent: Element): boolean {
    if (
      nav.matches('.collapsed') ||
      container.matches('.collapsed') ||
      nav.querySelector('bard-sidenav.collapsed,side-navigation-content.collapsed')
    ) {
      return true;
    }
    const widths = [elementWidth(nav), elementWidth(container), elementWidth(mountParent)].filter(
      (w) => w > 0,
    );
    if (!widths.length) return false;
    const visibleWidth = Math.min(...widths);
    return visibleWidth > 0 && visibleWidth < 120;
  }

  function placeSidebar(nav: Element | null): boolean {
    const container = nav?.querySelector('side-navigation-content') ?? nav;
    if (!nav || !container) {
      bindSidebarResize([]);
      clearFallbackTimer();
      fallbackReadyContainer = null;
      rememberedAnchor = null;
      unmountSidebar();
      return false;
    }

    const chats = resolveAllChatsContainer(container);
    const liveAnchor =
      container.querySelector(ALL_SECTION_SELECTOR) ??
      chats?.closest('expandable-section') ??
      chats ??
      container.querySelectorAll('mat-nav-list')[1] ??
      null;
    if (liveAnchor) rememberedAnchor = liveAnchor;
    else if (rememberedAnchor && !container.contains(rememberedAnchor)) rememberedAnchor = null;
    const anchor = liveAnchor ?? rememberedAnchor;
    const mountParent =
      (anchor?.parentElement && container.contains(anchor.parentElement)
        ? anchor.parentElement
        : null) ?? container;

    bindSidebarResize([nav, container, mountParent]);

    if (!hasSidebarGeometry(nav, container, mountParent, anchor)) {
      clearFallbackTimer();
      unmountSidebar();
      return false;
    }

    const nextNarrow = computeNarrow(nav, container, mountParent);
    const newControl = container.querySelector(newSelector) ?? nav.querySelector(newSelector);

    if (anchor) {
      clearFallbackTimer();
      fallbackReadyContainer = null;
      s.el.toggleAttribute('data-section-peer', anchor.matches('expandable-section'));
      if (narrow !== nextNarrow) {
        narrow = nextNarrow;
        render();
      }
      // The chat list lives inside All. Mount beside its section so All can close independently.
      if (s.el.nextElementSibling !== anchor) anchor.before(s.el);
      syncFiledRows(chats);
      return true;
    }

    if (nextNarrow) {
      clearFallbackTimer();
      const railControl =
        newControl ??
        container.querySelector(SIDEBAR_TOGGLE_SELECTOR) ??
        nav.querySelector(SIDEBAR_TOGGLE_SELECTOR);
      if (!railControl) {
        unmountSidebar();
        return false;
      }
      s.el.removeAttribute('data-section-peer');
      if (narrow !== true) {
        narrow = true;
        render();
      }
      const afterTarget = directChildContaining(container, newControl ?? railControl);
      if (afterTarget) {
        if (afterTarget.nextElementSibling !== s.el) afterTarget.after(s.el);
      } else if (!container.contains(s.el)) {
        container.prepend(s.el);
      }
      syncFiledRows(chats);
      return true;
    }

    // Expanded sidebar without an All/chats anchor: never prepend into an unhydrated shell.
    // Only fall back for 0-history accounts once both sidebar controls and the main chat UI
    // have mounted and a brief settle window confirms no chat-list anchor is still arriving.
    const hostNeedsInnerContent =
      nav.matches('bard-sidenav,side-navigation-v2') && container === nav;
    const mainReady = Boolean(
      editor() || document.querySelector(modelSelector) || document.querySelector(questionSelector),
    );
    if (hostNeedsInnerContent || !newControl || !mainReady) {
      clearFallbackTimer();
      fallbackReadyContainer = null;
      unmountSidebar();
      return false;
    }

    if (fallbackReadyContainer !== container) {
      if (fallbackContainer !== container) {
        clearFallbackTimer();
        fallbackContainer = container;
        fallbackTimer = window.setTimeout(() => {
          fallbackTimer = 0;
          fallbackContainer = null;
          if (signal.aborted || !container.isConnected) return;
          fallbackReadyContainer = container;
          placeSidebar(document.querySelector(sideSelector));
        }, FALLBACK_MOUNT_DELAY_MS);
      }
      unmountSidebar();
      return false;
    }

    s.el.removeAttribute('data-section-peer');
    if (narrow !== false) {
      narrow = false;
      render();
    }
    const afterNew = directChildContaining(container, newControl);
    if (afterNew) {
      if (afterNew.nextElementSibling !== s.el) afterNew.after(s.el);
    } else if (!container.contains(s.el)) {
      container.prepend(s.el);
    }
    syncFiledRows(chats);
    return true;
  }

  const context = () => scopeId(getScope());
  const current = (id: string) => id === context() && !signal.aborted;
  const checked = (key: string) => {
    if (!current(key))
      throw new Error(uiText('The account changed. Select again.', '帐号已切换，请重新选择'));
  };

  function updatePageTitleTracking(chatId: string, rawPageTitle: string) {
    if (chatId !== trackedPageChatId) {
      blockedPageTitle = lastObservedPageTitle;
      trackedPageChatId = chatId;
    } else if (blockedPageTitle && rawPageTitle !== blockedPageTitle) {
      blockedPageTitle = '';
    }
    lastObservedPageTitle = rawPageTitle;
  }

  function patchRenderedChatTitle(conversationId: string, nextTitle: string) {
    for (const item of s.root.querySelectorAll<HTMLElement>('[data-chat-id]')) {
      if (item.dataset.chatId !== conversationId) continue;
      const link = item.querySelector<HTMLButtonElement>('.filed');
      if (!link) continue;
      link.setAttribute('aria-label', nextTitle);
      const label = link.querySelector<HTMLElement>('.truncate');
      if (label) label.textContent = nextTitle;
      else link.textContent = nextTitle;
    }
  }

  async function flushTitleUpdates(scopeCtx: string) {
    if (flushingTitles) return;
    flushingTitles = true;
    try {
      while (Object.keys(queuedTitles).length > 0) {
        if (!current(scopeCtx)) {
          queuedTitles = {};
          return;
        }
        const key = getScope().folder;
        if (!key) {
          queuedTitles = {};
          return;
        }
        const batch = queuedTitles;
        queuedTitles = {};
        const version = ++ticket;
        const persisted = await folderRequest(key, { type: 'titles', titles: batch });
        if (current(scopeCtx) && version === ticket) {
          if (!sameRenderedFolders(state, persisted)) {
            state = persisted;
            render();
          } else {
            state = persisted;
          }
        }
      }
    } catch {
      if (current(scopeCtx)) void read();
    } finally {
      flushingTitles = false;
    }
  }

  function syncNativeTitles(fromStorageChange = false) {
    const id = context();
    if (hydrated !== id || failure || !getScope().folder) return;

    const chats = nativeChats(getScope().route);
    const live = new Map<string, string>();
    const untitled = new Set<string>();
    for (const [cid, entry] of chats) {
      if (entry.hasNativeTitle) live.set(cid, entry.ref.title);
      else untitled.add(cid);
    }
    const chatId = currentId() ?? '';
    const rawPageTitle = pageNativeTitle();
    updatePageTitleTracking(chatId, rawPageTitle);
    if (chatId && !live.has(chatId)) {
      if (rawPageTitle && rawPageTitle !== blockedPageTitle) {
        live.set(chatId, rawPageTitle);
        untitled.delete(chatId);
      } else if (!rawPageTitle) {
        untitled.add(chatId);
      }
    }

    const updates: Record<string, string> = {};
    const domPatches: [string, string][] = [];
    for (const refs of Object.values(state.folderContents)) {
      for (const ref of refs) {
        if (ref.customTitle) continue;
        for (const key of conversationKeys(ref)) {
          const candidate = live.get(key);
          if (!candidate) continue;
          const prevDom = observedDomTitles.get(key);
          const isSuperseded =
            Array.isArray(ref.supersededTitles) && ref.supersededTitles.includes(candidate);
          const isProvisional = Boolean(ref.provisionalTitle) || isPlaceholderChatTitle(ref.title);
          // Heal pre-upgrade v1.1.6 stale prompt records on initial sight (unless candidate was
          // already superseded or this read came from an inbound storage change), and otherwise
          // require an active DOM transition observed in THIS tab so stale tabs never ping-pong.
          const initialHealing = prevDom === undefined && !fromStorageChange && !isSuperseded;
          const domChangedInThisTab = prevDom !== undefined && prevDom !== candidate;
          if (candidate !== ref.title && (isProvisional || initialHealing || domChangedInThisTab)) {
            updates[key] = candidate;
            domPatches.push([ref.conversationId, candidate]);
          }
          break;
        }
      }
    }

    for (const cid of untitled) {
      if (!observedDomTitles.has(cid)) observedDomTitles.set(cid, '');
    }
    for (const [cid, title] of live) {
      observedDomTitles.set(cid, title);
    }

    if (!domPatches.length) return;

    state = applyFolderChange(state, { type: 'titles', titles: updates });
    for (const [conversationId, nextTitle] of domPatches) {
      patchRenderedChatTitle(conversationId, nextTitle);
    }
    Object.assign(queuedTitles, updates);
    void flushTitleUpdates(id);
  }

  async function mutate(change: FolderChange, id: string) {
    checked(id);
    const key = getScope().folder;
    if (!key) throw new Error(uiText('Identifying Gemini account', '正在识别 Gemini 帐号'));
    const version = ++ticket;
    const data = await folderRequest(key, change);
    if (current(id) && version === ticket) {
      state = data;
      hydrated = id;
      failure = '';
      render();
      syncNativeTitles(false);
    }
  }

  const tryAutoImportLegacy = createAutoLegacyImporter({
    getState: () => state,
    isCurrent: current,
    mutate,
  });

  const pendingFiling = createPendingFilingController({
    getScope,
    getContextId: context,
    ensureCurrent: checked,
    getState: () => state,
    mutate,
    signal,
  });

  async function read(fromStorageChange = false) {
    const id = context(),
      key = getScope().folder,
      version = ++ticket;
    const switchingScope = loaded !== id;
    if (switchingScope) {
      state = emptyFolders();
      hydrated = '';
      queuedTitles = {};
      observedDomTitles.clear();
      failure = '';
      loaded = id;
      render();
    }
    if (!key) return;
    try {
      const data = decodeFolders(await folderRequest(key));
      if (version === ticket && current(id)) {
        state = data;
        hydrated = id;
        failure = '';
        render();
        syncNativeTitles(fromStorageChange && !switchingScope);
        if (!state.folders.length) void tryAutoImportLegacy(id);
      }
    } catch (e) {
      if (version === ticket && current(id)) {
        failure = e instanceof Error ? e.message : String(e);
        render();
      }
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
      d = dialog(
        assignedId
          ? uiText('Move to folder', '移动到文件夹')
          : uiText('Add to folder', '加入文件夹'),
      );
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
    const here = currentRef(getScope().route, blockedPageTitle);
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
      uiText('Choose a folder backup JSON file', '选择文件夹备份 JSON 文件'),
    );
    d.body.append(
      node(
        'div',
        'minor',
        uiText(
          'Merge a Gemini folder backup JSON. Existing folder assignments take priority.',
          '合并导出的 Gemini 文件夹备份 JSON，已有归属优先。',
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
    const sources = readLegacyPageFolders();
    if (sources.length)
      d.body.append(
        button(
          uiText('Import legacy folders found on this page', '导入当前页面残留的旧文件夹副本'),
          async () => {
            await importLegacyFoldersFromPage(sources, id, mutate);
            d.close();
            notice(uiText('Legacy folders imported', '已导入旧文件夹副本'));
          },
          { cls: 'secondary' },
        ),
      );
  }

  function buildBranch(folderId: string, depth: number, items: ConversationReference[]) {
    const branch = node('div', 'folder-branch');
    branch.dataset.branchFor = folderId;
    branch.style.marginInlineStart = Math.min(depth, 5) * 10 + 13 + 'px';
    for (const initialRef of items) {
      const liveRef = () =>
        (state.folderContents[folderId] ?? []).find(
          (c) => c.conversationId === initialRef.conversationId,
        ) ?? initialRef;
      const item = node('div', 'row chat-row');
      item.dataset.chatId = initialRef.conversationId;
      const isCurrent = !!activeChatId && initialRef.conversationId === activeChatId;
      if (isCurrent) item.setAttribute('data-active', '');
      const link = button(
        initialRef.title || uiText('Chat', '对话'),
        () => openChat(liveRef(), getScope().route),
        { cls: 'grow filed' },
      );
      link.removeAttribute('title');
      if (isCurrent) link.setAttribute('aria-current', 'page');
      const id = context();
      const act = button(
        uiText('Chat actions', '对话操作'),
        () =>
          menu(act, [
            [
              uiText('Move to folder', '移动到文件夹'),
              () => {
                checked(id);
                selectFolder(liveRef());
              },
            ],
            [
              uiText('Remove from folder', '移出文件夹'),
              async () => {
                await mutate({ type: 'place', folder: null, ref: liveRef() }, id);
                notice(uiText('Removed from folder', '已从文件夹移出'));
              },
            ],
          ]),
        { icon: 'more', small: true, cls: 'reveal' },
      );
      item.append(link, act);
      branch.append(item);
    }
    return branch;
  }

  async function toggleFolderInPlace(
    folder: Folder,
    depth: number,
    row: HTMLElement,
    toggleBtn: HTMLButtonElement,
    chev: HTMLElement,
    scopeCtx: string,
  ) {
    checked(scopeCtx);
    const key = getScope().folder;
    if (!key) throw new Error(uiText('Identifying Gemini account', '正在识别 Gemini 帐号'));

    const hasChildFolders = state.folders.some((child) => child.parentId === folder.id);
    if (hasChildFolders) {
      await mutate({ type: 'expand', id: folder.id, value: folder.isExpanded === false }, scopeCtx);
      s.root
        .querySelector<HTMLButtonElement>(
          `.folder-row[data-folder-id="${CSS.escape(folder.id)}"] .folder-toggle`,
        )
        ?.focus();
      return;
    }

    const nextExpanded = folder.isExpanded === false;
    folder.isExpanded = nextExpanded;
    toggleBtn.setAttribute('aria-expanded', String(nextExpanded));
    chev.replaceChildren(icon(nextExpanded ? 'down' : 'arrow'));

    const items = state.folderContents[folder.id] ?? [];
    const existingBranch =
      row.nextElementSibling instanceof HTMLElement &&
      row.nextElementSibling.dataset.branchFor === folder.id
        ? row.nextElementSibling
        : null;

    if (!nextExpanded) {
      if (existingBranch) existingBranch.hidden = true;
    } else if (existingBranch) {
      existingBranch.hidden = false;
    } else if (items.length) {
      row.after(buildBranch(folder.id, depth, items));
    }

    const version = ++ticket;
    const persisted = await folderRequest(key, {
      type: 'expand',
      id: folder.id,
      value: nextExpanded,
    });
    if (current(scopeCtx) && version === ticket) {
      state = persisted;
    }
  }

  function render() {
    titleTip.hide();
    filedRows.updateFiledSet(state);
    syncFiledRows(resolveAllChatsContainer(document.querySelector(sideSelector)));
    const id = context();
    const area = node('div', 'folder-area'),
      top = node('div', 'folder-heading'),
      contents = node('div', 'folder-contents');
    contents.id = 'dag-folder-items';
    contents.hidden = folded;
    if (narrow) {
      const toggle = document.querySelector<HTMLElement>(SIDEBAR_TOGGLE_SELECTOR);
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
                const ref = currentRef(getScope().route, blockedPageTitle);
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
        row.dataset.folderId = f.id;
        row.style.paddingInlineStart = Math.min(depth, 5) * 10 + 'px';
        const items = state.folderContents[f.id] ?? [];
        const expanded = f.isExpanded !== false;
        const chev = node('span', 'folder-chevron');
        chev.append(icon(expanded ? 'down' : 'arrow'));
        const toggle = button(f.name, () => toggleFolderInPlace(f, depth, row, toggle, chev, id), {
          cls: 'grow folder-toggle',
        });
        const iconSlot = node('span', 'folder-icon-slot');
        const glyph = node('span', 'folder-glyph');
        glyph.append(icon('folder'));
        iconSlot.append(glyph, chev);
        toggle.replaceChildren(iconSlot, node('span', 'truncate', f.name));
        toggle.setAttribute('aria-expanded', String(expanded));
        const rowMore = button(
          uiText(`Actions for ${f.name}`, `${f.name}的操作`),
          () =>
            menu(rowMore, [
              [uiText('Start a chat here', '在这里开新对话'), () => pendingFiling.begin(f.id)],
              [uiText('Add existing chats', '添加已有对话'), () => addChats(f)],
              [uiText('Create subfolder', '创建子文件夹'), () => naming(undefined, f.id)],
              [uiText('Rename', '重命名'), () => naming(f)],
              [uiText('Remove folder', '移除文件夹'), () => removeFolder(f)],
            ]),
          { icon: 'more', small: true, cls: 'reveal' },
        );
        row.append(toggle);
        if (items.length) row.append(node('span', 'folder-count', String(items.length)));
        row.append(rowMore);
        toggle.draggable = true;
        toggle.title = uiText(
          'Drag to reorder or drop onto a folder to nest',
          '拖动排序，或拖入其他文件夹设为子文件夹',
        );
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
        const position = (e: DragEvent): FolderDropPosition => {
          const bounds = row.getBoundingClientRect();
          const offset = e.clientY - bounds.top;
          if (offset < bounds.height * 0.25) return 'before';
          if (offset > bounds.height * 0.75) return 'after';
          return 'inside';
        };
        row.addEventListener('dragover', (e) => {
          if (dragging) {
            clearIndicator();
            const pos = position(e);
            if (canMoveFolder(state.folders, dragging.id, f.id, pos)) {
              e.preventDefault();
              if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
              indicator = row;
              row.dataset.insert = pos;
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
            const pos = position(e);
            dragging = null;
            clearIndicator();
            if (canMoveFolder(state.folders, source.id, f.id, pos)) {
              const change = {
                type: 'reorder',
                id: source.id,
                target: f.id,
                position: pos,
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
        contents.append(buildBranch(f.id, depth, items));
      }
    s.root.replaceChildren(area);
  }

  function sameRenderedFolders(a: FolderData, b: FolderData): boolean {
    if (a.folders.length !== b.folders.length) return false;
    if (Object.keys(a.folderContents).length !== Object.keys(b.folderContents).length) return false;
    for (let i = 0; i < a.folders.length; i++) {
      const fa = a.folders[i]!;
      const fb = b.folders[i]!;
      if (
        fa.id !== fb.id ||
        fa.name !== fb.name ||
        fa.parentId !== fb.parentId ||
        fa.sortIndex !== fb.sortIndex ||
        Boolean(fa.pinned) !== Boolean(fb.pinned) ||
        (fa.isExpanded !== false) !== (fb.isExpanded !== false)
      ) {
        return false;
      }
      const ca = a.folderContents[fa.id] ?? [];
      const cb = b.folderContents[fa.id] ?? [];
      if (ca.length !== cb.length) return false;
      for (let j = 0; j < ca.length; j++) {
        const ia = ca[j]!;
        const ib = cb[j]!;
        if (
          ia.conversationId !== ib.conversationId ||
          ia.url !== ib.url ||
          ia.title !== ib.title ||
          Boolean(ia.customTitle) !== Boolean(ib.customTitle)
        ) {
          return false;
        }
      }
    }
    return true;
  }

  const changed = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area !== 'local' || !Object.keys(changes).some((key) => key.startsWith('dagFolderData')))
      return;
    const key = getScope().folder;
    if (!key || !changes[key]) return;
    const rawNext = changes[key].newValue;
    if (rawNext) {
      try {
        localStorage.setItem(key, JSON.stringify(rawNext));
      } catch {
        /* Durable extension storage is authoritative. */
      }
      if (!failure && loaded === context()) {
        try {
          const incoming = decodeFolders(rawNext);
          if (sameRenderedFolders(state, incoming)) {
            state = incoming;
            hydrated = loaded;
            return;
          }
        } catch {
          /* Fall through to full read/recovery on malformed payloads. */
        }
      }
    }
    void read(true);
  };
  chrome.storage.onChanged.addListener(changed);
  signal.addEventListener('abort', () => {
    if (chrome.runtime?.id) chrome.storage.onChanged.removeListener(changed);
    clearFallbackTimer();
    resizeObserver?.disconnect();
    observedElements.clear();
    unmountSidebar();
  });

  return {
    render,
    sync() {
      const nextChatId = currentId() ?? '';
      updatePageTitleTracking(nextChatId, pageNativeTitle());
      const nav = document.querySelector(sideSelector);
      placeSidebar(nav);
      if (!nav) {
        if (loaded === context()) syncNativeTitles(false);
        return;
      }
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
      if (loaded !== context()) void read(false);
      else syncNativeTitles(false);
      pendingFiling.reconcile();
    },
    moveCurrent() {
      const ref = currentRef(getScope().route, blockedPageTitle);
      if (ref) selectFolder(ref);
      else notice(uiText('Open a chat first', '请先打开一段对话'));
    },
  };
}
