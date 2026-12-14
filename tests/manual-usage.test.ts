import { afterEach, expect, it, vi } from 'vitest';
import { refreshUsage } from '../src/pages/dag/manual-usage';
import { scopes } from '../src/pages/dag/account';

function event<Args extends unknown[]>() {
  const listeners = new Set<(...args: Args) => void>();
  return {
    addListener: (listener: (...args: Args) => void) => listeners.add(listener),
    removeListener: (listener: (...args: Args) => void) => listeners.delete(listener),
    emit: (...args: Args) => listeners.forEach((listener) => listener(...args)),
  };
}
function browser() {
  vi.useFakeTimers();
  const changed = event<[Record<string, chrome.storage.StorageChange>, string]>();
  const activated = event<[{ tabId: number }]>();
  const tabs = {
    create: vi.fn(async () => ({ id: 27 })),
    sendMessage: vi.fn(async (): Promise<unknown> => null),
    update: vi.fn(async () => ({})),
    get: async () => ({ active: false }),
    remove: vi.fn(async () => {}),
    onActivated: activated,
    onRemoved: event<[number]>(),
  };
  vi.stubGlobal('chrome', {
    tabs,
    storage: { local: { set: vi.fn(async () => {}) }, onChanged: changed },
  });
  return { tabs, changed, activated };
}
const url = new URL('https://gemini.google.com/u/2/app/thread');
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  history.replaceState(null, '', '/');
});

it('waits for fresh data from the requested account and shares concurrent refreshes', async () => {
  const { tabs, changed } = browser();
  const first = refreshUsage('dag:acct:a', url, 8);
  const second = refreshUsage('dag:acct:a', url, 8);
  await vi.advanceTimersByTimeAsync(0);
  expect(tabs.create.mock.calls).toEqual([[{ url: 'about:blank', active: false, windowId: 8 }]]);
  expect(tabs.update).toHaveBeenCalledWith(27, { url: 'https://gemini.google.com/u/2/usage' });
  const value = { daily: { percent: '16%' }, weekly: { percent: '51%' }, at: Date.now() };
  changed.emit({ 'dag:acct:b:usage': { newValue: value } }, 'local');
  changed.emit({ 'dag:acct:a:usage': { newValue: { ...value, at: value.at - 1 } } }, 'local');
  changed.emit({ 'dag:acct:a:usage': { newValue: value } }, 'sync');
  await vi.advanceTimersByTimeAsync(2000);
  expect(tabs.remove).not.toHaveBeenCalled();
  changed.emit({ 'dag:acct:a:usage': { newValue: value } }, 'local');
  await Promise.all([first, second]);
  expect(tabs.remove.mock.calls).toEqual([[27]]);
});

it('leaves a temporary tab the user visited open, even after a timeout and switching back', async () => {
  const { tabs, activated } = browser();
  const failed = expect(refreshUsage('dag:acct:a', url, 8)).rejects.toThrow('查看官方用量');
  await vi.advanceTimersByTimeAsync(0);
  activated.emit({ tabId: 27 });
  activated.emit({ tabId: 7 });
  await vi.runAllTimersAsync();
  await failed;
  expect(tabs.remove).not.toHaveBeenCalled();
  const retry = refreshUsage('dag:acct:a', url, 8);
  const cancelled = expect(retry).rejects.toThrow('已关闭');
  await vi.advanceTimersByTimeAsync(0);
  tabs.onRemoved.emit(27);
  await cancelled;
  expect(tabs.create).toHaveBeenCalledTimes(2);
});

it('queries only on a refresh click and keeps the last reading visible after an error', async () => {
  history.replaceState(null, '', '/app/thread');
  const scope = scopes(location.pathname, 'reader@example.test', {}, false);
  const cached = { daily: { percent: '82%', detail: '' }, weekly: null, at: 1700000000000 };
  const sendMessage = vi.fn(async () => ({ ok: false, error: '官方限额页已关闭' }));
  vi.stubGlobal('chrome', {
    runtime: { id: 'test', sendMessage },
    storage: {
      local: { get: async (key: string) => ({ [key]: cached }) },
      onChanged: event<[Record<string, chrome.storage.StorageChange>, string]>(),
    },
  });
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  CSSStyleSheet.prototype.replaceSync = () => {};
  const { usagePanel } = await import('../src/pages/dag/quota');
  const controller = new AbortController();
  try {
    const panel = usagePanel(() => scope, controller.signal);
    panel.sync(true);
    await Promise.resolve();
    const root = document.querySelector('dag-quota')!.shadowRoot!;
    root.querySelector<HTMLButtonElement>('.pill')!.click();
    panel.sync(true);
    expect(root.textContent).toContain('82%');
    expect(sendMessage).not.toHaveBeenCalled();
    root.querySelector<HTMLButtonElement>('[aria-label="刷新用量"]')!.click();
    await vi.waitFor(() => expect(root.textContent).toContain('官方限额页已关闭'));
    expect(root.textContent).toContain('82%');
    expect(sendMessage.mock.calls).toEqual([[{ kind: 'refresh-usage', account: scope.personal }]]);
  } finally {
    controller.abort();
  }
});

it('reads the temporary tab directly when no storage change reaches the worker', async () => {
  const { tabs } = browser();
  const account = 'dag:acct:a';
  const metrics = {
    daily: { percent: '7%', detail: '' },
    weekly: { percent: '21%', detail: '' },
    at: Date.now(),
  };
  tabs.sendMessage
    .mockRejectedValueOnce(new Error('No listener yet'))
    .mockResolvedValueOnce({ ok: true, value: { ...metrics, account: 'dag:acct:b' } })
    .mockResolvedValueOnce({ ok: true, value: { ...metrics, account } });
  const result = refreshUsage(account, url, 8);
  await vi.advanceTimersByTimeAsync(500);
  expect(chrome.storage.local.set).not.toHaveBeenCalled();
  expect(tabs.remove).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(500);
  await expect(result).resolves.toEqual(metrics);
  expect(chrome.storage.local.set).toHaveBeenCalledWith({ [account + ':usage']: metrics });
  expect(tabs.remove).toHaveBeenCalledWith(27);
});

it.each([
  ['https://gemini.google.com/', 'https://gemini.google.com/usage'],
  ['https://gemini.google.com/u/2/', 'https://gemini.google.com/u/2/usage'],
  ['https://gemini.google.com/u/2/gems/view', 'https://gemini.google.com/u/2/usage'],
])('refreshes usage from non-chat or pre-pushState Gemini URL %s', async (from, expected) => {
  const { tabs, changed } = browser();
  const work = refreshUsage('dag:acct:a', new URL(from), 8);
  await vi.advanceTimersByTimeAsync(0);
  expect(tabs.update).toHaveBeenCalledWith(27, { url: expected });
  const value = { daily: { percent: '10%' }, weekly: { percent: '20%' }, at: Date.now() };
  changed.emit({ 'dag:acct:a:usage': { newValue: value } }, 'local');
  await expect(work).resolves.toEqual(value);
});
