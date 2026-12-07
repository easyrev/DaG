import { uiText } from './locale';
import type { Scope } from './account';
import { folderRequest } from './bridge';
import type { ConversationReference } from './folder-types';
import { nativeChats, waitFor } from './gemini';
import { button, dialog, node, notice, surface } from './ui';
const more =
  '[data-test-id="actions-menu-button"],[data-test-id="conversation-actions-menu-icon-button"],button[aria-haspopup="menu"]';
const panels = '[role="menu"],.mat-mdc-menu-panel,gem-menu,[data-testid="conversation-menu"]';
const dialogs = '[role="dialog"],mat-dialog-container,gem-dialog';
const visible = (e: HTMLElement) =>
  e.getBoundingClientRect().width > 0 && !e.closest('[hidden],[aria-hidden="true"]');
function roots(selector: string) {
  return [...document.querySelectorAll<HTMLElement>(selector)].filter(
    (e) => visible(e) && !e.querySelector(selector),
  );
}
export function rowTrigger(link: HTMLAnchorElement) {
  const row =
    link.closest(
      'conversation-list-item,li,[data-test-id="conversation-item"],.conversation-items-container',
    ) ?? link.parentElement;
  if (!row) return null;
  if (
    [...row.querySelectorAll('a[href]')].filter(
      (a) => a !== link && /\/(app|gem)\//.test(a.getAttribute('href') ?? ''),
    ).length
  )
    return null;
  const trigger = row.querySelector<HTMLElement>(more);
  return trigger?.querySelector<HTMLButtonElement>('button') ?? trigger;
}
function action(root: HTMLElement, selector: string, labels: RegExp) {
  return [
    ...root.querySelectorAll<HTMLElement>('button,[role="button"],[role="menuitem"],gem-menu-item'),
  ].find(
    (b) =>
      visible(b) &&
      (b.matches(selector) ||
        labels.test((b.getAttribute('aria-label') || b.textContent || '').trim())),
  );
}
export async function deleteNative(
  ref: ConversationReference,
  route: string,
  current: () => boolean,
) {
  const guard = () => {
    if (!current())
      throw new Error(uiText('The account or active operation changed', '帐号或操作已切换'));
  };
  guard();
  const id = ref.conversationId;
  const original = nativeChats(route).get(id)?.link;
  if (!original)
    throw new Error(
      uiText('This chat is no longer in the recent chats list', '对话已离开最近列表'),
    );
  if (roots(panels).length || roots(dialogs).length)
    throw new Error(
      uiText('Close the open Gemini menu or dialog first', '请先关闭 Gemini 当前的菜单或对话框'),
    );
  original.scrollIntoView({ block: 'nearest' });
  const moreButton = await waitFor(() => {
    guard();
    return original.isConnected && rowTrigger(original);
  });
  if (nativeChats(route).get(id)?.link !== original)
    throw new Error(uiText('The recent chats list changed', '最近列表已更新'));
  const old = new Set(roots(panels));
  moreButton.click();
  const panel = await waitFor(() => {
    guard();
    const fresh = roots(panels).filter((e) => !old.has(e));
    return fresh.length === 1 ? fresh[0] : null;
  });
  const controlled = moreButton.getAttribute('aria-controls');
  if (
    controlled &&
    panel.id &&
    controlled !== panel.id &&
    !panel.closest('#' + CSS.escape(controlled))
  )
    throw new Error(
      uiText('Could not verify which chat this menu belongs to', '无法确认对话菜单归属'),
    );
  const remove = action(
    panel,
    '[data-test-id="delete-button"]',
    /^(删除|删除对话|Delete|Delete chat)$/i,
  );
  if (!remove || !original.isConnected)
    throw new Error(uiText('Delete is unavailable for this chat', '这个对话没有可用的删除入口'));
  guard();
  remove.click();
  const confirmBox = await waitFor(() => {
    guard();
    const open = roots(dialogs);
    return open.length === 1 ? open[0] : null;
  });
  const confirm = action(
    confirmBox,
    '[data-test-id="confirm-delete-button"]',
    /^(删除|删除对话|Delete|Delete chat)$/i,
  );
  if (!confirm || !/(删除|delete)/i.test(confirmBox.textContent ?? ''))
    throw new Error(
      uiText('Could not verify the Gemini deletion prompt', '无法确认 Gemini 的删除提示'),
    );
  guard();
  confirm.click();
  await waitFor(() => {
    guard();
    return (!confirmBox.isConnected || !visible(confirmBox)) && !nativeChats(route).has(id);
  }, 5000);
}
export function batchDelete(getScope: () => Scope, signal: AbortSignal) {
  const owner = getScope(),
    refs = [...nativeChats(owner.route).values()].map((v) => v.ref);
  if (!owner.personal)
    throw new Error(uiText('Wait for Gemini to identify the account', '请等待 Gemini 识别帐号'));
  const current = () =>
    !signal.aborted &&
    owner.personal === getScope().personal &&
    owner.folder === getScope().folder &&
    owner.route === getScope().route;
  const d = dialog(uiText('Delete multiple chats', '批量删除对话'), { wide: true }),
    list = node('div', 'list'),
    picks = new Set<ConversationReference>(),
    count = node('span', 'minor');
  const filter = node('input');
  filter.type = 'search';
  filter.placeholder = uiText('Filter loaded recent chats', '筛选最近列表中已加载的对话');
  filter.setAttribute('aria-label', filter.placeholder);
  const go = button(uiText('Review selected chats', '核对所选对话'), review, { cls: 'danger' });
  go.disabled = true;
  for (const ref of refs) {
    const row = node('label', 'choice'),
      cb = node('input');
    cb.type = 'checkbox';
    cb.onchange = () => {
      if (cb.checked) picks.add(ref);
      else picks.delete(ref);
      count.textContent = uiText(`Selected chats: ${picks.size}`, `已选 ${picks.size} 段`);
      go.disabled = !picks.size;
    };
    row.append(cb, node('span', 'truncate', ref.title));
    list.append(row);
  }
  filter.oninput = () => {
    for (const row of list.children)
      (row as HTMLElement).hidden = !(row.textContent ?? '')
        .toLowerCase()
        .includes(filter.value.toLowerCase());
  };
  d.body.append(filter, list, count);
  if (!refs.length)
    d.body.append(
      node(
        'p',
        'minor',
        uiText(
          'Expand recent chats in Gemini to show the chats you want to delete.',
          '先展开 Gemini 最近对话，让要删除的对话出现在列表中。',
        ),
      ),
    );
  d.foot.append(go);
  function review() {
    if (!current()) throw new Error(uiText('The account changed', '帐号已切换'));
    const chosen = [...picks];
    if (!chosen.length) return;
    const callout = node('div', 'dialog-callout');
    callout.append(
      node(
        'strong',
        '',
        uiText(
          `Chats to permanently delete from Gemini: ${chosen.length}`,
          `将从 Gemini 永久删除 ${chosen.length} 段对话`,
        ),
      ),
      node(
        'div',
        'minor',
        uiText(
          'This also deletes the chats on other devices signed in to this account. You cannot undo this.',
          '此操作同时影响登录此帐号的其他设备，无法撤销。',
        ),
      ),
    );
    d.body.replaceChildren(callout);
    const titles = node('div', 'list');
    for (const ref of chosen) titles.append(node('div', 'choice truncate', ref.title));
    d.body.append(titles);
    d.foot.replaceChildren(
      button(uiText('Cancel', '取消'), d.close, { cls: 'secondary' }),
      button(
        uiText(
          `Confirm deletion of selected chats: ${chosen.length}`,
          `确认删除 ${chosen.length} 段`,
        ),
        () => {
          d.close();
          return execute(chosen);
        },
        { cls: 'danger' },
      ),
    );
  }
  async function execute(chosen: ConversationReference[]) {
    const s = surface('delete-progress'),
      panel = node('div', 'quota-pop'),
      wrap = node('div', 'quota'),
      status = node('p'),
      track = node('div', 'meter-track'),
      fill = node('div', 'meter-fill');
    fill.style.width = '0%';
    track.append(fill);
    let cancel = false,
      done = 0;
    const stop = button(
      uiText('Stop after this chat', '完成当前项后停止'),
      () => {
        cancel = true;
        stop.disabled = true;
      },
      { cls: 'secondary' },
    );
    panel.append(
      node('strong', '', uiText('Deletion progress', '批量删除进度')),
      status,
      track,
      stop,
    );
    wrap.append(panel);
    s.root.append(wrap);
    document.body.append(s.el);
    const intent = new AbortController();
    let interrupted = false;
    const watch = (e: Event) => {
      if (e.isTrusted && !e.composedPath().includes(s.el)) interrupted = true;
    };
    for (const type of ['pointerdown', 'keydown'])
      document.addEventListener(type, watch, { capture: true, signal: intent.signal });
    try {
      for (const ref of chosen) {
        if (cancel) break;
        status.textContent = uiText('Deleting ', '正在删除 ') + (done + 1) + ' / ' + chosen.length;
        await deleteNative(ref, owner.route, () => current() && !interrupted);
        done++;
        fill.style.width = `${Math.round((done / chosen.length) * 100)}%`;
        if (owner.folder && current())
          await folderRequest(owner.folder, { type: 'place', folder: null, ref });
      }
      status.textContent = uiText(
        `Deleted ${done} / ${chosen.length} chats`,
        `已删除 ${done} / ${chosen.length} 段对话`,
      );
    } catch (e) {
      status.textContent =
        uiText('Confirmed deleted: ', '已确认删除 ') +
        done +
        ' / ' +
        chosen.length +
        uiText('. ', ' 段。') +
        (e instanceof Error ? e.message : String(e)) +
        uiText('. Remaining chats were skipped.', '，后续项目已停止。');
    }
    intent.abort();
    stop.remove();
    panel.append(button(uiText('Done', '完成'), () => s.el.remove(), { cls: 'primary' }));
    if (done === chosen.length) {
      s.el.remove();
      notice(uiText(`Chats deleted: ${done}`, `已删除 ${done} 段对话`));
    }
  }
}
