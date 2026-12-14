import { watchLanguage } from './language-setting';
import { uiText } from './locale';
import { connectOpenTabs, connectTab } from './connect';
import { refreshUsage } from './manual-usage';
import { migrateAccountFolders, transactBucket } from './buckets';
import type { FolderChange } from './folders';
import { handleDraft, type DraftOperation } from './draft-operations';
import { openOutputTab, forgetOutputTab } from '../shared/output-tab';
import { chatSite } from '../shared/sites';
import { renderAnswer } from './offscreen';
import type { ExportMessage, Packet } from './extract';
const languageReady = watchLanguage();
interface Pending {
  folder: string;
  scope: string;
  from: string;
  sent: boolean;
  created: number;
}
async function handle(msg: Record<string, unknown>, sender: chrome.runtime.MessageSender) {
  await languageReady;
  if (
    msg.kind === 'connect' &&
    sender.id === chrome.runtime.id &&
    sender.url === chrome.runtime.getURL('src/pages/dag/index.html') &&
    typeof msg.tabId === 'number'
  ) {
    await connectTab(msg.tabId);
    return true;
  }
  // ChatGPT is allowed to render exports only. Keep Gemini's account and draft
  // operations behind their original origin check.
  if (sender.id === chrome.runtime.id && sender.tab?.id && chatSite(sender.url) === 'chatgpt') {
    if (msg.kind === 'image') return renderAnswer(msg.message as ExportMessage, 'ChatGPT');
    if (msg.kind === 'output')
      return openOutputTab(
        { ...(msg.packet as Packet), assistant: 'ChatGPT' },
        chrome,
        sender.tab.windowId,
      );
  }
  if (
    sender.id !== chrome.runtime.id ||
    !sender.tab?.id ||
    !sender.url ||
    new URL(sender.url).origin !== 'https://gemini.google.com'
  )
    throw new Error(uiText('Invalid request source', '无效的操作来源'));
  const key = String(msg.key ?? '');
  const tabKey = 'dagPending:' + sender.tab.id;
  switch (msg.kind) {
    case 'refresh-usage': {
      // Chrome's sender.url can lag behind SPA history.pushState navigations.
      let page = new URL(sender.url);
      if (sender.tab.url) {
        try {
          const live = new URL(sender.tab.url);
          if (live.origin === 'https://gemini.google.com') page = live;
        } catch {
          /* Keep sender.url when tab.url is not parseable. */
        }
      }
      return refreshUsage(msg.account, page, sender.tab.windowId);
    }
    case 'folders':
      return navigator.locks.request('dag:' + key, async () => {
        if (key === 'dagFolderData') await migrateAccountFolders();
        return transactBucket(
          key,
          msg.mirror as Record<string, unknown> | undefined,
          msg.change as FolderChange | undefined,
        );
      });
    case 'draft':
      return handleDraft({ ...msg, key } as DraftOperation, sender.tab.id);
    case 'time': {
      if (!/^dag(?::acct:[a-z0-9]+|:public):time:/.test(key) || typeof msg.id !== 'string')
        throw Error(uiText('Invalid message ID', '无效的消息标识'));
      const id = msg.id;
      return navigator.locks.request(key, async () => {
        const current = (await chrome.storage.local.get(key))[key];
        await chrome.storage.local.set({ [key]: { ...current, [id]: msg.date } });
        return true;
      });
    }
    case 'pending':
      return navigator.locks.request(tabKey, async () => {
        const session = chrome.storage.session;
        if (msg.value === null) {
          await session.remove(tabKey);
          return null;
        }
        if (msg.value) {
          await session.set({ [tabKey]: msg.value });
          return msg.value;
        }
        const pending = (await session.get(tabKey))[tabKey] as Pending | undefined;
        return pending && Date.now() - pending.created < 86400000 ? pending : null;
      });
    case 'image':
      return renderAnswer(msg.message as ExportMessage);
    case 'output':
      return openOutputTab(msg.packet as Packet, chrome);
    case 'complete': {
      if (!(await chrome.permissions.contains({ permissions: ['notifications'] }))) return false;
      bindNotificationClick();
      await chrome.notifications.create('dag-answer:' + sender.tab.id, {
        type: 'basic',
        title: uiText('Gemini finished responding', 'Gemini 已完成回答'),
        message: uiText('Click to return to this chat', '点击返回这段对话'),
        iconUrl: chrome.runtime.getURL('icon-128.png'),
      });
      return true;
    }
    default:
      throw new Error(uiText('Unknown action', '未知操作'));
  }
}
chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (!msg?.kind || msg.target) return;
  void handle(msg, sender).then(
    (value) => respond({ ok: true, value }),
    (e) => respond({ ok: false, error: e instanceof Error ? e.message : String(e) }),
  );
  return true;
});
chrome.runtime.onInstalled.addListener(() => {
  void connectOpenTabs();
});
chrome.tabs.onRemoved.addListener((id) => {
  void forgetOutputTab(id, chrome);
  void chrome.storage.session.remove('dagPending:' + id);
});
function returnToAnswer(id: string) {
  const m = /^dag-answer:(\d+)$/.exec(id);
  if (!m) return;
  void chrome.tabs
    .update(+m[1], { active: true })
    .then((tab) => tab && chrome.windows.update(tab.windowId, { focused: true }))
    .catch(() => {});
}
function bindNotificationClick() {
  const event = chrome.notifications?.onClicked;
  if (event && !event.hasListener(returnToAnswer)) event.addListener(returnToAnswer);
}
bindNotificationClick();
