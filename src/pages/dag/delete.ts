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
    if (!current()) throw new Error('帐号或操作已切换');
  };
  guard();
  const id = ref.conversationId;
  const original = nativeChats(route).get(id)?.link;
  if (!original) throw new Error('对话已离开最近列表');
  if (roots(panels).length || roots(dialogs).length)
    throw new Error('请先关闭 Gemini 当前的菜单或对话框');
  original.scrollIntoView({ block: 'nearest' });
  const moreButton = await waitFor(() => {
    guard();
    return original.isConnected && rowTrigger(original);
  });
  if (nativeChats(route).get(id)?.link !== original) throw new Error('最近列表已更新');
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
    throw new Error('无法确认对话菜单归属');
  const remove = action(
    panel,
    '[data-test-id="delete-button"]',
    /^(删除|删除对话|Delete|Delete chat)$/i,
  );
  if (!remove || !original.isConnected) throw new Error('这个对话没有可用的删除入口');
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
    throw new Error('无法确认 Gemini 的删除提示');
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
  if (!owner.personal) throw new Error('请等待 Gemini 识别帐号');
  const current = () =>
    !signal.aborted &&
    owner.personal === getScope().personal &&
    owner.folder === getScope().folder &&
    owner.route === getScope().route;
  const d = dialog('批量删除对话'),
    list = node('div', 'list'),
    picks = new Set<ConversationReference>(),
    count = node('span', 'minor');
  const filter = node('input');
  filter.type = 'search';
  filter.placeholder = '筛选最近列表中已加载的对话';
  filter.setAttribute('aria-label', filter.placeholder);
  const go = button('核对所选对话', review, { cls: 'danger' });
  go.disabled = true;
  for (const ref of refs) {
    const row = node('label', 'choice'),
      cb = node('input');
    cb.type = 'checkbox';
    cb.onchange = () => {
      if (cb.checked) picks.add(ref);
      else picks.delete(ref);
      count.textContent = '已选 ' + picks.size + ' 段';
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
    d.body.append(node('p', 'minor', '先展开 Gemini 最近对话，让要删除的对话出现在列表中。'));
  d.foot.append(go);
  function review() {
    if (!current()) throw new Error('帐号已切换');
    const chosen = [...picks];
    if (!chosen.length) return;
    d.body.replaceChildren(
      node('strong', '', '将从 Gemini 永久删除 ' + chosen.length + ' 段对话。'),
      node('div', 'minor', '此操作同时影响登录此帐号的其他设备。'),
    );
    const titles = node('div', 'list');
    for (const ref of chosen) titles.append(node('div', 'truncate', ref.title));
    d.body.append(titles);
    d.foot.replaceChildren(
      button('取消', d.close),
      button(
        '确认删除 ' + chosen.length + ' 段',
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
      status = node('p');
    let cancel = false,
      done = 0;
    const stop = button('完成当前项后停止', () => {
      cancel = true;
      stop.disabled = true;
    });
    panel.append(status, stop);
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
        status.textContent = '正在删除 ' + (done + 1) + ' / ' + chosen.length;
        await deleteNative(ref, owner.route, () => current() && !interrupted);
        done++;
        if (owner.folder && current())
          await folderRequest(owner.folder, { type: 'place', folder: null, ref });
      }
      status.textContent = '已删除 ' + done + ' / ' + chosen.length + ' 段对话';
    } catch (e) {
      status.textContent =
        '已确认删除 ' +
        done +
        ' / ' +
        chosen.length +
        ' 段。' +
        (e instanceof Error ? e.message : String(e)) +
        '，后续项目已停止。';
    }
    intent.abort();
    stop.remove();
    panel.append(button('完成', () => s.el.remove()));
    if (done === chosen.length) {
      s.el.remove();
      notice('已删除 ' + done + ' 段对话');
    }
  }
}
