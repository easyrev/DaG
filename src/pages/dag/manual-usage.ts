import { uiText } from './locale';
import type { Usage } from './quota';
const pending = new Map<string, Promise<Usage>>();

export function refreshUsage(account: unknown, page: URL, windowId: number) {
  if (
    typeof account !== 'string' ||
    !/^dag:acct:[a-z0-9]+$/.test(account) ||
    page.origin !== 'https://gemini.google.com'
  )
    throw new Error(
      uiText('Could not identify the current Gemini account', '无法确定当前 Gemini 帐号'),
    );
  const route = /^(\/u\/\d+)?\/(?:app|gem)(?:\/|$)/.exec(page.pathname);
  if (!route)
    throw new Error(uiText('Refresh usage from a Gemini chat', '请从 Gemini 对话刷新用量'));
  const url = page.origin + (route[1] ?? '') + '/usage',
    key = account + ':usage';
  const current = pending.get(key);
  if (current) return current;
  const work = readOfficialPage(url, key, windowId).finally(() => pending.delete(key));
  pending.set(key, work);
  return work;
}

async function readOfficialPage(url: string, key: string, windowId: number) {
  const tab = await chrome.tabs.create({ url: 'about:blank', active: false, windowId });
  const id = tab.id;
  if (id === undefined)
    throw new Error(uiText('Could not open the official usage page', '无法打开官方限额页'));
  let claimed = false,
    partial: ReturnType<typeof setTimeout> | undefined;
  const activated = (active: chrome.tabs.OnActivatedInfo) => {
    if (active.tabId === id) claimed = true;
  };
  let finish!: (value: Usage) => void, fail!: (error: Error) => void;
  const result = new Promise<Usage>((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  const start = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let latest: Usage;
  function accept(value: Usage) {
    latest = value;
    if (value.daily && value.weekly) finish(value);
    else if (!partial && (value.daily || value.weekly))
      partial = setTimeout(() => finish(latest), 1200);
  }
  const sample = async () => {
    try {
      const reply = await chrome.tabs.sendMessage(id, { dagAction: 'read-usage' }, { frameId: 0 });
      const value = reply?.value;
      if (
        !stopped &&
        reply?.ok &&
        value?.account + ':usage' === key &&
        value.at >= start &&
        (value.daily || value.weekly)
      ) {
        accept({ daily: value.daily, weekly: value.weekly, at: value.at });
      }
    } catch {
      // Navigation can finish before the content script registers its listener.
    }
    if (!stopped) timer = setTimeout(sample, 500);
  };
  const changed = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    const fresh = changes[key]?.newValue;
    if (area !== 'local' || !fresh || typeof fresh.at !== 'number' || fresh.at < start) return;
    accept(fresh);
  };
  const removed = (tabId: number) => {
    if (tabId === id)
      fail(new Error(uiText('The official usage page was closed', '官方限额页已关闭')));
  };
  chrome.storage.onChanged.addListener(changed);
  chrome.tabs.onRemoved.addListener(removed);
  chrome.tabs.onActivated.addListener(activated);
  const timeout = setTimeout(
    () =>
      fail(
        new Error(
          uiText(
            'Usage is not available for this account yet. Select “View official usage” to check.',
            '官方页面尚未显示这个帐号的额度，可点「查看官方用量」',
          ),
        ),
      ),
    20000,
  );
  try {
    // Register listeners before navigation so even a cached page can complete the read.
    const [, snapshot] = await Promise.all([
      chrome.tabs.update(id, { url }).then(() => {
        if (!stopped) void sample();
      }),
      result,
    ]);
    await chrome.storage.local.set({ [key]: snapshot });
    return snapshot;
  } finally {
    stopped = true;
    clearTimeout(timer);
    clearTimeout(timeout);
    clearTimeout(partial);
    chrome.storage.onChanged.removeListener(changed);
    chrome.tabs.onRemoved.removeListener(removed);
    const live = await chrome.tabs.get(id).catch(() => undefined);
    chrome.tabs.onActivated.removeListener(activated);
    // Redirects (including sign-in) are still ours until the user selects the tab.
    if (live && !live.active && !claimed) await chrome.tabs.remove(id).catch(() => {});
  }
}
