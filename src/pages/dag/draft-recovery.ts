import { uiLanguage, uiText } from './locale';
import { request } from './bridge';
import { recoveryKey, type Draft } from './draft-store';
import { button, dialog, node, notice } from './ui';

export function draftRecovery(
  account: () => string | null,
  signal: AbortSignal,
  restore: (draft: Draft) => boolean,
) {
  let visible: { owner: string; close: () => void } | undefined;
  let opening = 0;
  signal.addEventListener('abort', () => visible?.close(), { once: true });
  function sync() {
    if (visible && visible.owner !== account()) visible.close();
  }
  async function open() {
    const owner = account();
    if (!owner || signal.aborted) return;
    const ticket = ++opening;
    const key = recoveryKey(owner);
    const rows = ((await chrome.storage.local.get(key))[key] ?? []) as Draft[];
    if (signal.aborted || account() !== owner || ticket !== opening) return;
    visible?.close();
    if (!rows.length)
      return notice(uiText('No messages awaiting confirmation', '没有待确认的消息'));
    const view = dialog(uiText('Messages awaiting confirmation', '待确认的消息'), { wide: true });
    visible = { owner, close: view.close };
    const current = () =>
      !signal.aborted && view.box.open && visible?.close === view.close && account() === owner;
    view.box.addEventListener(
      'close',
      () => {
        if (visible?.close === view.close) visible = undefined;
      },
      { once: true },
    );
    // Page notices are behind the modal. Keep feedback visible in its fixed footer.
    const status = node(
      'span',
      'minor grow',
      uiText(
        'These messages may have gone through. Check the chat before sending again.',
        '这些消息可能已发送。再次发送前，请先核对对话记录。',
      ),
    );
    status.setAttribute('role', 'status');
    view.foot.append(status);
    const date = new Intl.DateTimeFormat(uiLanguage(), {
      dateStyle: 'medium',
      timeStyle: 'medium',
    });
    for (const draft of rows.toReversed()) {
      const row = node('article');
      row.style.minWidth = '0';
      const preview = node('p', 'dialog-context', draft.text);
      preview.dir = 'auto';
      preview.style.cssText = `
        display: block; color: var(--ink); margin: 6px 0; max-height: 26vh; overflow: auto;
        white-space: pre-wrap; overflow-wrap: anywhere; user-select: text;
      `;
      const actions = node('div', 'bar');
      actions.style.flexWrap = 'wrap';
      const putBack = button(
        uiText('Restore to input', '放回输入框'),
        () => {
          if (!current()) return;
          if (!restore(draft)) {
            status.textContent = uiText(
              'An empty input is required. You can copy the message instead.',
              '暂时无法放回。请确认输入框为空，或复制这条消息。',
            );
            return;
          }
          view.close();
          notice(uiText('Restored to input. Copy kept.', '已放回输入框，副本已保留'));
        },
        { cls: 'secondary' },
      );
      const copy = button(uiText('Copy', '复制'), async () => {
        if (!current()) return;
        copy.disabled = true;
        try {
          await navigator.clipboard.writeText(draft.text);
          if (current() && copy.isConnected) status.textContent = uiText('Copied', '已复制');
        } catch {
          if (current() && copy.isConnected)
            status.textContent = uiText(
              'Could not copy. Select the text and copy it manually.',
              '复制失败，请选中文字手动复制。',
            );
        } finally {
          copy.disabled = false;
        }
      });
      const remove = button(
        uiText('Remove copy', '移除副本'),
        () => {
          if (!current()) return;
          actions.replaceChildren(cancel, confirm);
          cancel.focus();
        },
        { cls: 'danger-ghost' },
      );
      const cancel = button(uiText('Cancel', '取消'), () => {
        if (!current()) return;
        actions.replaceChildren(remove, copy, putBack);
        remove.focus();
      });
      const confirm = button(
        uiText('Confirm removal', '确认移除'),
        async () => {
          if (!current()) return;
          confirm.disabled = cancel.disabled = true;
          try {
            await request('draft', { op: 'forget', key: owner + ':draft:new', expected: draft });
          } catch {
            if (current())
              status.textContent = uiText('Could not remove this copy', '移除副本失败');
            confirm.disabled = cancel.disabled = false;
            return;
          }
          if (!current()) return;
          row.remove();
          const removed = uiText('Copy removed', '副本已移除');
          if (view.body.childElementCount) status.textContent = removed;
          else {
            view.close();
            notice(removed);
          }
        },
        { cls: 'danger' },
      );
      remove.style.marginInlineEnd = 'auto';
      actions.append(remove, copy, putBack);
      row.append(node('time', 'minor', date.format(draft.at)), preview, actions);
      view.body.append(row);
    }
  }

  return { open, sync };
}
