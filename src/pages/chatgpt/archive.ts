import { uiText } from '../dag/locale';
import { button, dialog, node, surface } from '../dag/ui';

const archive = () => location.pathname === '/settings/archived-chats';
const prompts = '[role="dialog"],[role="alertdialog"]';
const available = (b: HTMLButtonElement) =>
  !b.matches(':disabled,[aria-disabled="true"]') &&
  !b.closest('[hidden],[aria-hidden="true"],[inert]');

function chats(panel: HTMLElement) {
  return [
    ...panel.querySelectorAll<HTMLButtonElement>('button[data-archived-chat-unarchive]'),
  ].flatMap((restore) => {
    const controls = restore.parentElement;
    const row = controls?.parentElement;
    const links = row?.querySelectorAll<HTMLAnchorElement>('a[href^="/c/"]');
    const actions = controls?.querySelectorAll<HTMLButtonElement>('button[aria-label]');
    if (!links || links.length !== 1 || !actions || actions.length !== 1) return [];
    const link = links[0],
      remove = actions[0],
      title = link.textContent.trim();
    if (
      !title ||
      !/^\/c\/[\w-]+$/.test(link.pathname) ||
      !available(restore) ||
      !available(remove) ||
      remove === restore ||
      !remove.ariaLabel?.includes(title) ||
      !/^(delete|删除|刪除)$/i.test(remove.textContent.trim())
    )
      return [];
    const date = row?.querySelector('.text-secondary')?.textContent.trim();
    return [
      { link, remove, title, path: link.pathname, label: date ? title + ' · ' + date : title },
    ];
  });
}

type Chat = ReturnType<typeof chats>[number];

async function deleteChat(panel: HTMLElement, chat: Chat, active: () => boolean) {
  const guard = () => {
    if (!active() || !panel.isConnected || !archive()) throw new Error('Stopped');
  };
  guard();
  const current = chats(panel).find((item) => item.path === chat.path);
  if (
    current?.remove !== chat.remove ||
    current.link !== chat.link ||
    current.title !== chat.title ||
    document.querySelector(prompts)
  )
    throw new Error('List changed');
  chat.remove.click();
  const prompt = await waitFor(() => {
    guard();
    const boxes = document.querySelectorAll<HTMLElement>(prompts);
    if (boxes.length !== 1) return;
    const box = boxes[0];
    const confirms = [...box.querySelectorAll('button')].filter(
      (b) =>
        available(b) &&
        /^(delete chat|delete|删除对话|删除聊天|删除|刪除對話|刪除聊天|刪除)$/i.test(
          b.textContent.trim(),
        ),
    );
    if (
      confirms.length !== 1 ||
      ![...box.querySelectorAll('p')].some(({ textContent }) =>
        textContent.startsWith('This will permanently delete ')
          ? textContent.startsWith('This will permanently delete ' + chat.title + '. This')
          : /[删除刪]/.test(textContent) && textContent.includes(chat.title),
      )
    )
      return;
    return { box, confirm: confirms[0] };
  });
  guard();
  // The native modal makes the settings panel inert while it is open.
  if (
    !chat.remove.isConnected ||
    !chat.link.isConnected ||
    chat.link.pathname !== chat.path ||
    chat.link.textContent.trim() !== chat.title ||
    !prompt.confirm.isConnected
  )
    throw new Error('Chat changed');
  prompt.confirm.click();
  await waitFor(() => {
    guard();
    return (
      !prompt.box.isConnected &&
      !chat.link.isConnected &&
      ![...panel.querySelectorAll('a')].some((a) => a.pathname === chat.path)
    );
  });
}

async function waitFor<T>(read: () => T | undefined) {
  for (let i = 0; i < 80; i++) {
    const result = read();
    if (result) return result;
    await new Promise((resolve) => window.setTimeout(resolve, 100));
  }
  throw new Error('Timed out');
}

export function startArchive(signal: AbortSignal) {
  const host = surface('archive');
  let running = false,
    stopped = false;
  let picker: HTMLDialogElement | undefined;
  const launch = button(uiText('DaG · Batch delete', 'DaG · 批量删除'), select);
  const status = node('span', 'minor');
  status.setAttribute('role', 'status');
  const stop = button(uiText('Stop', '停止'), () => {
    stopped = true;
    stop.disabled = true;
  });
  host.root.append(launch, status);

  function select() {
    const panel = host.el.closest<HTMLElement>('[data-settings-panel]');
    if (!archive() || !panel || running || picker?.open) return;
    const items = chats(panel);
    const d = dialog(uiText('Delete archived chats', '删除已归档对话'), { wide: true });
    picker = d.box;
    d.box.addEventListener(
      'close',
      () => {
        if (picker === d.box) picker = undefined;
      },
      { once: true },
    );
    const list = node('div', 'list');
    const all = node('input');
    all.type = 'checkbox';
    const label = node('label', 'choice');
    label.append(
      all,
      uiText('Select all loaded chats with Delete', '全选已加载且有删除按钮的普通对话'),
    );
    const choices = items.map((item) => {
      const row = node('label', 'choice'),
        check = node('input');
      check.type = 'checkbox';
      row.append(check, node('span', '', item.label));
      list.append(row);
      check.onchange = update;
      return { check, item };
    });
    const count = node('span', 'minor');
    const review = button(uiText('Review selection', '核对所选对话'), () => {
      const chosen = choices.filter((c) => c.check.checked).map((c) => c.item);
      if (!chosen.length) return;
      const titles = node('div', 'list');
      for (const item of chosen) titles.append(node('div', 'choice', item.title));
      d.body.replaceChildren(
        node(
          'p',
          'dialog-callout',
          uiText(
            'Deleting chats is permanent. ChatGPT may also delete uploaded or created files and pause linked scheduled tasks.',
            '对话删除后无法恢复。ChatGPT 可能同时删除上传或生成的文件，并暂停关联的定时任务。',
          ),
        ),
        titles,
      );
      d.foot.replaceChildren(
        button(uiText('Cancel', '取消'), d.close),
        button(
          uiText(
            chosen.length === 1 ? 'Delete 1 chat' : `Delete ${chosen.length} chats`,
            `确认删除 ${chosen.length} 段对话`,
          ),
          () => {
            if (!d.box.open || running || !host.el.isConnected) return;
            d.close();
            return run(panel, chosen);
          },
          { cls: 'danger' },
        ),
      );
    });
    function update() {
      const n = choices.filter((c) => c.check.checked).length;
      all.disabled = !items.length;
      all.checked = n > 0 && n === items.length;
      all.indeterminate = n > 0 && n < items.length;
      review.disabled = !n;
      count.textContent = uiText(
        `${n} of ${items.length} selected`,
        `已选 ${n} / ${items.length} 段`,
      );
    }
    all.onchange = () => {
      for (const { check } of choices) check.checked = all.checked;
      update();
    };
    update();
    d.body.append(
      label,
      list,
      node(
        'p',
        'minor',
        uiText('Unarchive-only threads are skipped.', '仅支持取消归档的线程会跳过。'),
      ),
    );
    d.foot.append(count, review);
  }

  async function run(panel: HTMLElement, chosen: Chat[]) {
    running = true;
    stopped = false;
    stop.disabled = false;
    host.root.replaceChildren(stop, status);
    let done = 0;
    try {
      for (const chat of chosen) {
        status.textContent = ` ${done} / ${chosen.length}`;
        await deleteChat(panel, chat, () => !stopped && host.el.isConnected);
        done++;
        if (done < chosen.length) await new Promise((resolve) => window.setTimeout(resolve, 700));
      }
      status.textContent = uiText(` Removed from list: ${done}`, ` 已从列表移除 ${done} 段`);
    } catch {
      status.textContent = uiText(
        ` Stopped at ${done}/${chosen.length}. Check the current chat before retrying.`,
        ` 已停止，已移除 ${done}/${chosen.length}，请核对当前对话后再重试。`,
      );
    } finally {
      running = false;
      host.root.replaceChildren(launch, status);
    }
  }

  function sync() {
    const bar =
      archive() && document.querySelector('#archived-tasks-search')?.parentElement?.parentElement;
    if (bar ? host.el.parentElement === bar : !host.el.parentElement) return;
    stopped = true;
    if (picker?.open) picker.close();
    host.el.remove();
    if (bar) bar.append(host.el);
  }
  const observer = new MutationObserver(sync);
  observer.observe(document.body, { childList: true, subtree: true });
  const options = { signal };
  window.navigation?.addEventListener('currententrychange', sync, options);
  window.addEventListener('popstate', sync, options);
  function dispose() {
    observer.disconnect();
    stopped = true;
    if (picker?.open) picker.close();
    host.el.remove();
  }
  signal.addEventListener('abort', dispose, { once: true });
  sync();
}
