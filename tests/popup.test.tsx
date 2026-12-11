import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLanguagePreference } from '../src/pages/dag/locale';
import { App } from '../src/pages/dag/popup/App';

beforeEach(() => {
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal('ResizeObserver', ResizeObserverStub);
});

afterEach(() => {
  cleanup();
  setLanguagePreference('auto');
  vi.unstubAllGlobals();
});

function setupChromeMock(options?: {
  tabUrl?: string;
  stored?: Record<string, unknown>;
  preferredModel?: string | null;
  grantNotifications?: boolean;
}) {
  const store: Record<string, unknown> = { ...(options?.stored ?? {}) };
  const listeners = new Set<
    (changes: Record<string, chrome.storage.StorageChange>, area: string) => void
  >();

  const set = vi.fn(async (items: Record<string, unknown>) => {
    const changes: Record<string, chrome.storage.StorageChange> = {};
    for (const [k, v] of Object.entries(items)) {
      changes[k] = { oldValue: store[k], newValue: v };
      store[k] = v;
    }
    for (const fn of listeners) fn(changes, 'local');
  });

  const tabsCreate = vi.fn(async () => ({ id: 99 }));
  const sendTabMessage = vi.fn(async (_tabId: number, msg: { dagAction?: string }) => {
    if (msg.dagAction === 'status') {
      return {
        ok: true,
        value: {
          account: 'user@example.com',
          accountKey: 'dag:acct:abc',
          inChat: true,
          preferredModel: options?.preferredModel ?? null,
        },
      };
    }
    if (msg.dagAction === 'remember') {
      return { ok: true, value: 'Gemini 2.5 Pro' };
    }
    if (msg.dagAction === 'forget') {
      return { ok: true };
    }
    return { ok: true };
  });

  vi.stubGlobal('chrome', {
    i18n: { getUILanguage: () => 'en-US' },
    runtime: {
      getManifest: () => ({ version: '1.1.3' }),
      sendMessage: vi.fn(async () => ({ ok: true, value: true })),
    },
    tabs: {
      query: vi.fn(async () => [
        { id: 7, url: options?.tabUrl ?? 'https://gemini.google.com/app/chat-1' },
      ]),
      sendMessage: sendTabMessage,
      create: tabsCreate,
    },
    permissions: {
      request: vi.fn(async () => options?.grantNotifications ?? false),
    },
    storage: {
      local: {
        get: vi.fn(async () => ({ ...store })),
        set,
      },
      onChanged: {
        addListener: (
          fn: (changes: Record<string, chrome.storage.StorageChange>, area: string) => void,
        ) => {
          listeners.add(fn);
        },
        removeListener: (
          fn: (changes: Record<string, chrome.storage.StorageChange>, area: string) => void,
        ) => {
          listeners.delete(fn);
        },
      },
    },
  });

  return { store, set, tabsCreate, sendTabMessage, listeners };
}

describe('DaG popup (Plan A)', () => {
  it('shows Open Gemini instead of a red error box on non-Gemini tabs', async () => {
    const { tabsCreate } = setupChromeMock({ tabUrl: 'https://example.com/' });
    const closeSpy = vi.spyOn(window, 'close').mockImplementation(() => {});

    render(<App />);

    const openBtn = await screen.findByRole('button', { name: /Open Gemini/i });
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('button', { name: /Delete multiple chats/i })).toBeNull();

    fireEvent.click(openBtn);
    expect(tabsCreate).toHaveBeenCalledWith({ url: 'https://gemini.google.com/app' });
    closeSpy.mockRestore();
  });

  it('displays version, default model status, and updates live when remembering or clearing model', async () => {
    setupChromeMock({ preferredModel: '2.5 Flash' });

    render(<App />);

    expect(screen.getByText(/v1\.1\.3/)).toBeTruthy();
    await screen.findByText('2.5 Flash');

    fireEvent.click(screen.getByRole('button', { name: 'Use current' }));
    await screen.findByText('Gemini 2.5 Pro');
    expect(screen.getByRole('status').textContent).toBe('Default model saved · Gemini 2.5 Pro');

    fireEvent.click(screen.getByRole('button', { name: 'Clear default model' }));
    await screen.findByText('Not set');
    expect(screen.getByRole('status').textContent).toBe('Default model cleared');
  });

  it('formats live model + thinking tier updates from chrome.storage.onChanged', async () => {
    const { listeners } = setupChromeMock({ preferredModel: '4 Hydrogen' });

    render(<App />);
    await screen.findByText('4 Hydrogen');

    for (const fn of listeners) {
      fn(
        {
          'dag:acct:abc:model': {
            oldValue: { id: 'hydrogen', label: '4 Hydrogen' },
            newValue: {
              id: 'carbon',
              label: '4 Carbon',
              thinkingLevel: 'high',
              thinkingLabel: '高',
            },
          },
        },
        'local',
      );
    }

    await screen.findByText('4 Carbon · 高');
  });

  it('re-localizes active status notices immediately when language changes', async () => {
    const { listeners } = setupChromeMock({ grantNotifications: false });

    render(<App />);

    const notifySwitch = await screen.findByRole('switch', { name: 'Reply notifications' });
    fireEvent.click(notifySwitch);

    const status = await screen.findByRole('status');
    expect(status.textContent).toBe('Chrome did not grant notification permission');

    for (const fn of listeners) {
      fn({ dagLanguage: { oldValue: 'auto', newValue: 'zh-CN' } }, 'local');
    }

    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toBe('Chrome 未授予通知权限');
      expect(document.documentElement.lang).toBe('zh-CN');
    });
  });

  it('applies reading presets, fine-tune sliders, and feature switches to chrome.storage.local', async () => {
    const { set } = setupChromeMock();

    render(<App />);

    fireEvent.click(screen.getByRole('button', { name: 'Wide' }));
    expect(set).toHaveBeenCalledWith({
      dagReadingWidth: 1080,
      dagBodySize: 16,
      dagHeadingScale: 125,
      dagLineHeight: 165,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Fine-tune' }));
    const resetBtn = await screen.findByRole('button', { name: 'Reset' });
    expect(resetBtn.hasAttribute('disabled')).toBe(false);

    fireEvent.click(resetBtn);
    expect(set).toHaveBeenCalledWith({
      dagReadingWidth: 830,
      dagBodySize: 16,
      dagHeadingScale: 125,
      dagLineHeight: 160,
    });

    const outlineSwitch = screen.getByRole('switch', { name: 'Question outline' });
    fireEvent.click(outlineSwitch);
    expect(set).toHaveBeenCalledWith({ dagOutline: false });
  });

  it('shows an active Custom pill when reading values differ from presets', async () => {
    setupChromeMock({ stored: { dagReadingWidth: 920 } });

    render(<App />);

    const customBtn = await screen.findByRole('button', { name: 'Custom' });
    expect(customBtn.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: 'Standard' }));
    expect(screen.queryByRole('button', { name: 'Custom' })).toBeNull();
  });

  it('loads the entire popup module graph cleanly when CSSStyleSheet.replaceSync is unavailable', async () => {
    const origDesc = Object.getOwnPropertyDescriptor(CSSStyleSheet.prototype, 'replaceSync');
    Object.defineProperty(CSSStyleSheet.prototype, 'replaceSync', {
      configurable: true,
      value: undefined,
    });
    try {
      vi.resetModules();
      setupChromeMock({ preferredModel: '4 Carbon · 高' });
      const { App: FreshApp } = await import('../src/pages/dag/popup/App');
      render(<FreshApp />);
      await screen.findByText('4 Carbon · 高');
    } finally {
      if (origDesc) {
        Object.defineProperty(CSSStyleSheet.prototype, 'replaceSync', origDesc);
      }
    }
  });
});
