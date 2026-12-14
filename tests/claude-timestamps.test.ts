import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { claude, chatPath, mountedClaudeTurns } from '../src/pages/claude/turns';
import type { chatTimestamps } from '../src/pages/shared/chat-timestamps';

let sync: ReturnType<typeof chatTimestamps>;
let lifetime: AbortController;
const records: Record<string, string> = {};
const save = vi.fn(async (values: Record<string, string>) => Object.assign(records, values));
const refresh = () => sync(chatPath(), mountedClaudeTurns(), true);
const labels = () =>
  [...document.querySelectorAll('dag-message')].map((host) =>
    host.shadowRoot!.querySelector('time')!,
  );
const first = '2026-12-01T08:45:00.000Z';

beforeAll(() => {
  CSSStyleSheet.prototype.replaceSync = () => {};
});
beforeEach(async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  history.replaceState({}, '', '/chat/abc');
  lifetime = new AbortController();
  const storage = {
    local: {
      get: async (keys: string[]) =>
        Object.fromEntries(keys.filter((k) => records[k]).map((k) => [k, records[k]])),
      set: save,
    },
    onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
  };
  sync = (await import('../src/pages/shared/chat-timestamps')).chatTimestamps(
    claude,
    storage as unknown as typeof chrome.storage,
    refresh,
    lifetime.signal,
  );
});
afterEach(() => {
  lifetime.abort();
  for (const key of Object.keys(records)) delete records[key];
  save.mockClear();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  history.replaceState({}, '', '/');
});

it('keeps old undated rows blank, ignores dates quoted in an answer, and prefers site metadata', async () => {
  document.body.innerHTML = `<main><div data-testid="user-message" data-turn-key="q" data-created-at="${first}">Intro</div>
    <div data-testid="assistant-message" data-turn-key="a"><div class="standard-markdown"><time datetime="${first}">Quoted</time></div></div></main>`;
  records['dag:claude:time:/chat/abc:user:q'] = '2026-12-11T15:00:00.000Z';
  sync(chatPath(), mountedClaudeTurns(), false);
  expect(labels()).toHaveLength(0);
  refresh();
  await Promise.resolve();
  expect(labels().map((t) => t.dateTime)).toEqual([first]);
  expect(labels()[0].title).toContain('Claude');
  expect(save).not.toHaveBeenCalled();
});

it('records a send from /new and a matching completed stream only, and rehydrates after remount', async () => {
  history.replaceState({}, '', '/new');
  document.body.innerHTML =
    '<main></main><div data-testid="chat-input" contenteditable="true">Hello again</div>';
  refresh();
  const editor = document.querySelector('[contenteditable]')!;
  editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  history.replaceState({}, '', '/chat/next');
  const main = document.querySelector('main')!;
  main.innerHTML =
    '<div data-testid="user-message" data-turn-key="u">Hello again</div><div data-testid="assistant-message" data-turn-key="a" data-is-streaming="true">Hello</div>';
  refresh();
  expect(labels()).toHaveLength(1);
  main.querySelector('[data-is-streaming]')!.setAttribute('data-is-streaming', 'false');
  refresh();
  expect(labels().map((t) => t.dataset.source)).toEqual([
    '本机记录的发送时间',
    '本机记录的回答完成时间',
  ]);
  const saved = labels().map((t) => t.dateTime);
  sync(chatPath(), mountedClaudeTurns(), false);
  main.replaceWith(main.cloneNode(true));
  refresh();
  await vi.waitFor(() => expect(labels().map((t) => t.dateTime)).toEqual(saved));
  history.replaceState({}, '', '/chat/another');
  refresh();
  await Promise.resolve();
  expect(labels()).toHaveLength(0);
});

it('does not stamp an interrupted answer or an unrelated historical question matching an unsent draft', () => {
  document.body.innerHTML =
    '<main><div data-testid="user-message" data-turn-key="old">Repeated</div><div data-testid="assistant-message" data-turn-key="a" data-is-streaming="true">Text</div></main><div data-testid="chat-input" contenteditable="true">Repeated</div><button data-testid="stop-button"></button>';
  refresh();
  document
    .querySelector('[contenteditable]')!
    .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  document.querySelector<HTMLElement>('[data-testid="stop-button"]')!.click();
  document.querySelector('[data-is-streaming]')!.setAttribute('data-is-streaming', 'false');
  refresh();
  expect(save).not.toHaveBeenCalled();
  expect(labels()).toHaveLength(0);
});
