import { uiText } from './locale';
import { request } from './bridge';
import { recoveryKey, type Draft } from './draft-store';
import { button, dialog, node, notice } from './ui';

export function draftRecovery(account: () => string | null, signal: AbortSignal) {
  let visible: { owner: string; close: () => void } | undefined;
  signal.addEventListener('abort', () => visible?.close(), { once: true });
  function sync() {
    if (visible && visible.owner !== account()) visible.close();
  }
  async function open() {
    const owner = account();
    if (!owner) return;
    const key = recoveryKey(owner);
    const rows = ((await chrome.storage.local.get(key))[key] ?? []) as Draft[];
    if (signal.aborted || account() !== owner) return;
    if (!rows.length)
      return notice(uiText('No messages awaiting confirmation', '没有待确认的消息'));
    visible?.close();
    const view = dialog(uiText('Messages awaiting confirmation', '待确认的消息'));
    visible = { owner, close: view.close };
    view.box.addEventListener(
      'close',
      () => {
        if (visible?.close === view.close) visible = undefined;
      },
      { once: true },
    );
    for (const draft of rows.toReversed()) {
      const row = node('div');
      row.append(
        node('p', '', draft.text),
        button(uiText('Copy', '复制'), async () => {
          if (account() === owner) await navigator.clipboard.writeText(draft.text);
        }),
        button(uiText('Remove copy', '移除副本'), async () => {
          if (account() !== owner) return;
          await request('draft', { op: 'forget', key: owner + ':draft:new', expected: draft });
          row.remove();
          if (!view.body.childElementCount) view.close();
        }),
      );
      view.body.append(row);
    }
  }

  return { open, sync };
}
