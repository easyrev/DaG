import type { FolderData } from '../folder-types';
import { conversationKeys, extractConversationIdFromHref } from '../identity';

const CHAT_LIST_SELECTOR =
  'conversations-list,[data-test-id="conversations-list"],[data-testid="conversations-list"],.chat-history-list';
export const ALL_SECTION_SELECTOR = 'expandable-section[data-test-id="chats-expandable-section"]';
const NATIVE_ROW_SELECTOR =
  'gem-nav-list-item[data-test-id="conversation"],conversation-list-item,li,[data-test-id="conversation-item"],.conversation-items-container';

export function resolveAllChatsContainer(sidebarContainer: Element | null): Element | null {
  const section = sidebarContainer?.querySelector(ALL_SECTION_SELECTOR);
  return (
    section?.querySelector(CHAT_LIST_SELECTOR) ??
    section ??
    sidebarContainer?.querySelector(CHAT_LIST_SELECTOR) ??
    null
  );
}

export function createFiledRowsController() {
  let filedIds = new Set<string>();
  let hiddenRows = new Set<Element>();

  function updateFiledSet(state: FolderData) {
    filedIds = new Set(
      Object.values(state.folderContents).flatMap((refs) => refs.flatMap(conversationKeys)),
    );
  }

  function sync(list: Element | null) {
    const next = new Set<Element>();
    if (list && filedIds.size) {
      for (const link of list.querySelectorAll<HTMLAnchorElement>('a[href]')) {
        if (link.origin !== location.origin) continue;
        const id = extractConversationIdFromHref(link.pathname);
        if (!id || !filedIds.has(id)) continue;
        const row = link.closest(NATIVE_ROW_SELECTOR);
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

  return { updateFiledSet, sync };
}
