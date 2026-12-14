import { afterEach, expect, it, vi } from 'vitest';
import { chatgpt } from '../src/pages/chatgpt/turns';

afterEach(() => {
  window.dispatchEvent(new PageTransitionEvent('pagehide'));
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  document.documentElement.removeAttribute('style');
  history.replaceState({}, '', '/');
});

it('tracks a new ChatGPT chat, completion, star and route changes in the Chrome content script', async () => {
  const saved: Record<string, unknown> = {
    dagOutline: false,
    dagReadingWidth: 480,
    'dag:chatgpt:dagTime': true,
    'dag:chatgpt:dagReadingWidth': 1080,
  };
  type Listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => void;
  const listeners = new Set<Listener>();
  const set = async (patch: Record<string, unknown>) => {
    Object.assign(saved, patch);
    for (const [key, newValue] of Object.entries(patch)) {
      for (const listener of listeners) listener({ [key]: { newValue } }, 'local');
    }
  };
  const onMessage = vi.fn();
  vi.stubGlobal('chrome', {
    runtime: { onMessage: { addListener: onMessage } },
    storage: {
      local: { get: async () => ({ ...saved }), set },
      onChanged: {
        addListener: (cb: Listener) => listeners.add(cb),
        removeListener: (cb: Listener) => listeners.delete(cb),
      },
    },
  });
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  CSSStyleSheet.prototype.replaceSync = () => {};
  history.replaceState({}, '', '/');
  document.body.innerHTML =
    '<main></main><form><div data-composer-markdown contenteditable="true">New question</div></form>';
  const { startChat } = await import('../src/pages/shared/chat-content');
  const open = vi.fn(async () => {});
  await startChat(chatgpt, open);
  const send = (type: string) =>
    new Promise((resolve) =>
      onMessage.mock.calls[0][0]({ type: 'dag:chatgpt:' + type }, {}, resolve),
    );
  expect(await send('status')).toEqual({ conversation: false, hasMessages: false });
  await vi.waitFor(() =>
    expect(document.documentElement.style.getPropertyValue('--dag-chatgpt-width')).toBe('1080px'),
  );
  document
    .querySelector('[data-composer-markdown]')!
    .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  history.pushState({}, '', '/c/new-chat');
  const main = document.querySelector('main')!;
  main.innerHTML = `<section data-testid="conversation-turn-2" data-turn="user">
      <div data-message-author-role="user" data-message-id="q">New question</div></section>
    <section data-testid="conversation-turn-3" data-turn="assistant">
      <div data-message-author-role="assistant" data-message-id="a"><div class="markdown result-streaming">New answer</div></div>
    </section>`;
  const rail = () => document.querySelector('dag-outline')?.shadowRoot;
  await vi.waitFor(() =>
    expect(rail()?.querySelector('.marker')?.getAttribute('aria-label')).toContain('New question'),
  );
  expect(saved['dag:chatgpt:time:/c/new-chat:user:q']).toBeTypeOf('string');
  expect(document.querySelectorAll('dag-message')).toHaveLength(1);
  main.querySelector('.markdown')!.classList.remove('result-streaming');
  await vi.waitFor(() => expect(document.querySelectorAll('dag-message')).toHaveLength(2));
  expect(saved['dag:chatgpt:time:/c/new-chat:assistant:a']).toBeTypeOf('string');
  rail()!.querySelector<HTMLButtonElement>('.marker')!.focus();
  rail()!.querySelector<HTMLButtonElement>('.preview-star')!.click();
  expect(saved['dag:chatgpt:stars:/c/new-chat:q']).toBe(true);
  expect(await send('status')).toEqual({ conversation: true, hasMessages: true });
  expect(await send('export')).toEqual({ ok: true });
  expect(open).toHaveBeenCalledOnce();
  await set({ 'dag:chatgpt:dagTime': false, 'dag:chatgpt:dagReadingWidth': 680 });
  await vi.waitFor(() => expect(document.querySelector('dag-message')).toBeNull());
  expect(document.documentElement.style.getPropertyValue('--dag-chatgpt-width')).toBe('680px');
  history.pushState({}, '', '/c/another-chat');
  main.replaceChildren();
  await vi.waitFor(() => expect(rail()).toBeUndefined());
});

it('replaces a stale content script cleanly when reinjected into an open ChatGPT tab', async () => {
  const removeMessage = vi.fn();
  const removeStorage = vi.fn();
  vi.stubGlobal('chrome', {
    runtime: { onMessage: { addListener: vi.fn(), removeListener: removeMessage } },
    storage: {
      local: { get: async () => ({}), set: async () => {} },
      onChanged: { addListener: vi.fn(), removeListener: removeStorage },
    },
  });
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  CSSStyleSheet.prototype.replaceSync = () => {};
  history.replaceState({}, '', '/c/existing');
  document.body.innerHTML =
    '<main><section data-testid="conversation-turn-1"><div data-message-author-role="user" data-message-id="q1">Hello</div></section></main>';
  const { startChat } = await import('../src/pages/shared/chat-content');
  await startChat(chatgpt, async () => {});
  await vi.waitFor(() => expect(document.querySelectorAll('dag-outline')).toHaveLength(1));

  await startChat(chatgpt, async () => {});
  await vi.waitFor(() => expect(document.querySelectorAll('dag-outline')).toHaveLength(1));
  expect(removeMessage).toHaveBeenCalledOnce();
  expect(removeStorage).toHaveBeenCalled();
});
