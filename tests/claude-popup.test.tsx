import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PopupRouter } from '../src/pages/shared/ChatPopup';

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function openPopup(
  sendMessage = vi.fn().mockResolvedValue({ conversation: true, hasMessages: true }),
  url = 'https://claude.ai/chat/test',
  lang = 'en-US',
  saved: Record<string, unknown> = {},
  connectTab?: (tabId: number) => Promise<unknown>,
) {
  const store: Record<string, unknown> = { dagReadingWidth: 1000, ...saved };
  type Listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => void;
  const listeners = new Set<Listener>();
  const set = vi.fn(async (patch: Record<string, unknown>) => {
    const changes: Record<string, chrome.storage.StorageChange> = {};
    for (const [key, newValue] of Object.entries(patch)) {
      changes[key] = { oldValue: store[key], newValue };
      store[key] = newValue;
    }
    for (const listener of listeners) listener(changes, 'local');
  });
  vi.stubGlobal('browser', {
    i18n: { getUILanguage: () => lang },
    storage: {
      local: {
        get: async (keys: string[]) => Object.fromEntries(keys.map((key) => [key, store[key]])),
        set,
      },
      onChanged: {
        addListener: (listener: Listener) => listeners.add(listener),
        removeListener: (listener: Listener) => listeners.delete(listener),
      },
    },
    tabs: { query: async () => [{ id: 7, url }], sendMessage },
  });
  render(<PopupRouter connectTab={connectTab} />);
  return set;
}

it('shares all Gemini presets, exposes the four named sliders and persists individual changes', async () => {
  const set = openPopup();
  await screen.findByRole('button', { name: 'Custom' });
  fireEvent.click(screen.getByRole('button', { name: 'Wide' }));
  expect(set).toHaveBeenCalledWith({
    dagReadingWidth: 1080,
    dagBodySize: 16,
    dagHeadingScale: 125,
    dagLineHeight: 165,
  });
  fireEvent.click(screen.getByRole('button', { name: 'Compact' }));
  expect(set).toHaveBeenCalledWith({
    dagReadingWidth: 680,
    dagBodySize: 15,
    dagHeadingScale: 120,
    dagLineHeight: 150,
  });
  fireEvent.click(screen.getByRole('button', { name: 'Fine-tune' }));
  const sliders = screen.getAllByRole('slider');
  expect(sliders).toHaveLength(4);
  for (const [label, key, value] of [
    ['Text width', 'dagReadingWidth', 690],
    ['Font size', 'dagBodySize', 16],
    ['Largest heading', 'dagHeadingScale', 125],
    ['Line spacing', 'dagLineHeight', 155],
  ] as const) {
    const slider = screen.getByRole('slider', { name: label });
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(set).toHaveBeenCalledWith({ [key]: value });
    expect(slider.getAttribute('aria-valuenow')).toBe(String(value));
  }
  fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
  expect(screen.getByText('Default reading settings restored')).toBeTruthy();
  expect(set).toHaveBeenCalledWith({
    dagReadingWidth: 830,
    dagBodySize: 16,
    dagHeadingScale: 125,
    dagLineHeight: 160,
  });
  expect(screen.getByRole('button', { name: 'Standard' }).getAttribute('aria-pressed')).toBe(
    'true',
  );
});

it('restores feature defaults, persists toggles, and updates on external changes', async () => {
  const set = openPopup();
  await screen.findByRole('button', { name: 'Custom' });
  const outline = screen.getByRole('switch', { name: 'Question outline' });
  const time = screen.getByRole('switch', { name: 'Message timestamps' });
  expect(outline.getAttribute('aria-checked')).toBe('true');
  expect(time.getAttribute('aria-checked')).toBe('false');
  fireEvent.click(outline);
  fireEvent.click(time);
  expect(set).toHaveBeenCalledWith({ dagOutline: false });
  expect(set).toHaveBeenCalledWith({ dagTime: true });
  await act(async () => {
    await set({ dagOutline: true });
  });
  expect(outline.getAttribute('aria-checked')).toBe('true');
});

it('explains an empty chat, shows late errors as text, then closes when the selection dialog opens', async () => {
  const error = 'Wait for <Claude> to finish responding.';
  const send = vi
    .fn()
    .mockResolvedValueOnce({ conversation: true, hasMessages: false })
    .mockResolvedValueOnce({ ok: false, error })
    .mockResolvedValueOnce({ ok: true });
  const close = vi.spyOn(window, 'close').mockImplementation(() => {});
  openPopup(send);
  await screen.findByText(/No messages to export yet/);
  const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Export conversation' });
  expect(button.disabled).toBe(false);
  fireEvent.click(button);
  const notice = await screen.findByText(error);
  expect(notice.childElementCount).toBe(0);
  expect(close).not.toHaveBeenCalled();
  fireEvent.click(button);
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(send).toHaveBeenLastCalledWith(7, { type: 'dag:claude:export' });
});

it('localizes guidance on a non-chat Claude page and keeps export unavailable', async () => {
  openPopup(vi.fn().mockResolvedValue({ conversation: false }), 'https://claude.ai/new', 'zh-CN');
  await screen.findByText('请打开一个 Claude 对话。');
  expect(document.documentElement.lang).toBe('zh-CN');
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '导出对话' }).disabled).toBe(true);
});

it('gives site access guidance for a Claude tab whose content script cannot respond', async () => {
  openPopup(vi.fn().mockRejectedValue(new Error('unreachable')));
  await screen.findByText(/Allow access to claude.ai/);
  expect(
    screen.getByRole<HTMLButtonElement>('button', { name: 'Export conversation' }).disabled,
  ).toBe(true);
});

it('routes ChatGPT to the same controls and keeps its settings separate from Claude', async () => {
  const send = vi
    .fn()
    .mockResolvedValueOnce({ conversation: true, hasMessages: true })
    .mockResolvedValueOnce({ ok: true });
  const close = vi.spyOn(window, 'close').mockImplementation(() => {});
  const set = openPopup(send, 'https://chatgpt.com/g/g-sample/c/test');
  await screen.findByText('· ChatGPT');
  expect(send).toHaveBeenCalledWith(7, { type: 'dag:chatgpt:status' });
  fireEvent.click(screen.getByRole('button', { name: 'Wide' }));
  expect(set).toHaveBeenCalledWith(
    expect.objectContaining({ 'dag:chatgpt:dagReadingWidth': 1080 }),
  );
  fireEvent.click(screen.getByRole('switch', { name: 'Message timestamps' }));
  expect(set).toHaveBeenCalledWith({ 'dag:chatgpt:dagTime': true });
  fireEvent.click(screen.getByRole('button', { name: 'Export conversation' }));
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(send).toHaveBeenLastCalledWith(7, { type: 'dag:chatgpt:export' });
});

it('shares the language menu, localizes active guidance, and avoids rechecking a long conversation', async () => {
  const send = vi.fn().mockResolvedValue({ conversation: true, hasMessages: false });
  const set = openPopup(send, 'https://chatgpt.com/c/test', 'en-US', {
    dagLanguage: 'zh-CN',
    'dag:chatgpt:dagLanguage': 'en',
  });
  await screen.findByText(/当前没有可导出的消息/);
  expect(screen.getAllByRole('switch')).toHaveLength(2);
  expect(screen.getByRole('region', { name: '快捷操作' }).querySelectorAll('button')).toHaveLength(
    1,
  );
  fireEvent.keyDown(screen.getByRole('button', { name: '界面语言' }), { key: 'Enter' });
  fireEvent.click(await screen.findByRole('menuitemradio', { name: 'English' }));
  expect(set).toHaveBeenCalledWith({ dagLanguage: 'en' });
  await screen.findByText(/No messages to export yet/);
  expect(document.documentElement.lang).toBe('en');
  await act(async () => {
    await set({ dagLanguage: 'zh-CN' });
  });
  expect(screen.getByRole('switch', { name: '右侧提问目录' })).toBeTruthy();
  expect(send).toHaveBeenCalledTimes(1);
});

it('updates the slider immediately and rolls back if a write fails', async () => {
  const set = openPopup();
  await screen.findByRole('button', { name: 'Custom' });
  fireEvent.click(screen.getByRole('button', { name: 'Fine-tune' }));
  const slider = screen.getByRole('slider', { name: 'Text width' });
  let fail!: () => void;
  set.mockReturnValueOnce(
    new Promise<void>((_resolve, reject) => {
      fail = () => reject(new Error('storage failure'));
    }),
  );
  fireEvent.keyDown(slider, { key: 'ArrowRight' });
  expect(slider.getAttribute('aria-valuenow')).toBe('1010');
  await act(async () => fail());
  expect(slider.getAttribute('aria-valuenow')).toBe('1000');
  expect(screen.getByRole('alert').textContent).toContain('Could not save');
});

it('auto-connects a missed ChatGPT tab in Chrome and surfaces non-permission connect errors', async () => {
  const send = vi
    .fn()
    .mockRejectedValueOnce(new Error('Could not establish connection.'))
    .mockResolvedValueOnce({ conversation: true, hasMessages: true });
  const connectTab = vi.fn().mockResolvedValue(true);
  openPopup(send, 'https://chatgpt.com/c/test', 'en-US', {}, connectTab);
  await waitFor(() =>
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Export conversation' }).disabled,
    ).toBe(false),
  );
  expect(connectTab).toHaveBeenCalledWith(7);
  expect(send).toHaveBeenCalledTimes(2);
  expect(screen.queryByText(/Allow access to chatgpt.com/)).toBeNull();

  cleanup();
  openPopup(
    vi.fn().mockRejectedValue(new Error('Could not establish connection.')),
    'https://chatgpt.com/c/test',
    'en-US',
    {},
    vi
      .fn()
      .mockRejectedValue(
        new Error('The local build has changed. Reload DaG at chrome://extensions.'),
      ),
  );
  await screen.findByText(/The local build has changed/);

  cleanup();
  openPopup(
    vi.fn().mockRejectedValue(new Error('Could not establish connection.')),
    'https://chatgpt.com/c/test',
    'en-US',
    {},
    vi
      .fn()
      .mockRejectedValue(new Error('Cannot access contents of url "https://chatgpt.com/c/test".')),
  );
  await screen.findByText(/Allow access to chatgpt.com/);
});
