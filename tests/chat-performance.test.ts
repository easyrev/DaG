import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { chatgpt } from '../src/pages/chatgpt/turns';
import { claude } from '../src/pages/claude/turns';
import { setLanguagePreference } from '../src/pages/dag/locale';
import type { ChatAdapter } from '../src/pages/shared/chat';
import { sites } from '../src/pages/shared/sites';

type Listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => void;
const listeners = new Set<Listener>();
const tick = () => vi.advanceTimersByTimeAsync(40);
const rail = () => document.querySelector('dag-outline')!.shadowRoot!;
const stamps = () =>
  [...document.querySelectorAll('dag-message')].map((host) =>
    host.shadowRoot!.querySelector('time')!,
  );

beforeEach(() => {
  vi.useFakeTimers();
  CSSStyleSheet.prototype.replaceSync = () => {};
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
});

afterEach(() => {
  window.dispatchEvent(new PageTransitionEvent('pagehide'));
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  document.documentElement.removeAttribute('class');
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('style');
  history.replaceState({}, '', '/');
  setLanguagePreference('auto');
  expect(listeners.size).toBe(0);
});

async function start(site: ChatAdapter, html: string) {
  const { prefix } = sites[site.id];
  const store: Record<string, unknown> = { [prefix + 'dagTime']: true, dagLanguage: 'en' };
  const set = vi.fn(async (patch: Record<string, unknown>) => {
    Object.assign(store, patch);
    const changes = Object.fromEntries(
      Object.entries(patch).map(([key, newValue]) => [key, { newValue }]),
    );
    for (const listener of listeners) listener(changes, 'local');
  });
  const addListener = vi.fn();
  vi.stubGlobal('chrome', {
    runtime: { onMessage: { addListener } },
    storage: {
      local: { get: async () => ({ ...store }), set },
      onChanged: {
        addListener: (cb: Listener) => listeners.add(cb),
        removeListener: (cb: Listener) => listeners.delete(cb),
      },
    },
  });
  history.replaceState({}, '', site.id === 'claude' ? '/chat/test' : '/c/test');
  document.body.innerHTML =
    '<main>' +
    html +
    '</main><nav></nav><form><div id="prompt-textarea" contenteditable="true" class="ProseMirror"></div><output></output><button type="button"></button></form>';
  const mountedTurns = vi.fn(site.mountedTurns);
  const { startChat } = await import('../src/pages/shared/chat-content');
  await startChat({ ...site, mountedTurns }, async () => {});
  await tick();
  mountedTurns.mockClear();
  return {
    set,
    mountedTurns,
    status: (respond: (value: unknown) => void) =>
      addListener.mock.calls[0][0]({ type: 'dag:' + site.id + ':status' }, {}, respond),
  };
}

it.each([chatgpt, claude])(
  '$id skips composer decorations, sidebar changes and streaming tokens while observing completion',
  async (site) => {
    const question =
      site.id === 'claude' ? 'data-testid="user-message"' : 'data-message-role="user"';
    const answer =
      site.id === 'claude' ? 'data-testid="assistant-message"' : 'data-message-role="assistant"';
    const { mountedTurns, set, status } = await start(
      site,
      `<section ${question} data-turn-key="q"><p>First</p></section>
    <section ${answer} data-turn-key="a" data-is-streaming="true"><p>Reply</p></section>`,
    );
    const reply = document.querySelector('section:last-child p')!;
    const respond = vi.fn();
    status(respond);
    expect(respond).toHaveBeenCalledWith({ conversation: true, hasMessages: true });
    for (let i = 0; i < 5; i++) {
      document.querySelector('[contenteditable]')!.textContent = String(i);
      document.querySelector('output')!.textContent = String(i);
      document.querySelector('form button')!.setAttribute('aria-label', 'Send ' + i);
      document.querySelector('nav')!.innerHTML = '<a href="/other">Updated</a>';
      (reply.firstChild as Text).appendData(' token');
      reply.insertAdjacentHTML('beforeend', '<span><strong>token</strong></span>');
      await tick();
    }
    expect(mountedTurns).not.toHaveBeenCalled();
    expect(stamps()).toHaveLength(0);
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    reply.parentElement!.dataset.isStreaming = 'false';
    await Promise.resolve();
    expect(stamps()).toHaveLength(1);
    expect(set).toHaveBeenCalledTimes(1);
    expect(mountedTurns).toHaveBeenCalledTimes(1);
    mountedTurns.mockClear();
    await set({ dagLanguage: 'zh-CN', [sites[site.id].prefix + 'dagReadingWidth']: 1040 });
    document.documentElement.className = 'dark';
    await tick();
    expect(rail().querySelector('nav')!.ariaLabel).toBe('提问导航');
    expect(stamps()[0].title).toContain('本机记录的回答完成时间');
    expect(rail().host.hasAttribute('data-dark')).toBe(true);
    document.documentElement.dataset.theme = 'light';
    await tick();
    expect(rail().host.hasAttribute('data-dark')).toBe(false);
    expect(mountedTurns).not.toHaveBeenCalled();
    (document.querySelector('section p')!.firstChild as Text).data = 'Edited';
    await tick();
    expect(rail().querySelector('.marker')!.ariaLabel).toContain('Edited');
    reply.parentElement!.dataset.createdAt = '2025-11-01T04:00:00Z';
    await tick();
    expect(stamps()[0].dateTime).toBe('2025-11-01T04:00:00.000Z');
    const next = document.createElement('article');
    next.innerHTML = `<section ${question} data-turn-key="second">Follow-up</section>`;
    next.hidden = true;
    document.querySelector('main')!.append(next);
    await tick();
    expect(rail().querySelectorAll('.marker')).toHaveLength(1);
    next.hidden = false;
    await tick();
    expect(rail().querySelectorAll('.marker')).toHaveLength(2);
  },
);

it('observes a late ChatGPT placeholder, stop controls and text-dependent fallback timestamps', async () => {
  const { mountedTurns } = await start(
    chatgpt,
    '<section data-testid="conversation-turn-0" data-turn="user"></section>',
  );
  document.querySelector('section')!.textContent = 'Mounted';
  await tick();
  expect(rail().querySelector('.marker')!.ariaLabel).toContain('Mounted');
  document
    .querySelector('main')!
    .insertAdjacentHTML(
      'beforeend',
      '<section data-testid="conversation-turn-1" data-turn="assistant"><p>Reply</p></section>',
    );
  const button = document.querySelector('form button')!;
  button.ariaLabel = 'Stop generating';
  await tick();
  mountedTurns.mockClear();
  document.querySelector('main p')!.textContent = 'Final text';
  await tick();
  expect(mountedTurns).not.toHaveBeenCalled();
  button.ariaLabel = 'Send';
  await tick();
  expect(stamps()).toHaveLength(1);
  document.querySelector('main p')!.textContent = 'Different answer';
  await tick();
  expect(stamps()).toHaveLength(0);
});
