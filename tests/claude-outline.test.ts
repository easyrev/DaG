import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { chatgpt } from '../src/pages/chatgpt/turns';
import { claude, mountedClaudeTurns } from '../src/pages/claude/turns';
import type { chatOutline } from '../src/pages/shared/chat-outline';

let outline: ReturnType<typeof chatOutline>;
let port: HTMLElement;
let top = 0;
let saved: Record<string, boolean>;
let paint: () => void;
const scrollIntoView = vi.fn();

function showRows(...rows: [number, string][]) {
  port.replaceChildren();
  for (const [index, id] of rows) {
    const row = document.createElement('div');
    row.dataset.testid = 'transcript-row';
    row.dataset.index = String(index);
    row.innerHTML = `<div data-turn-key="${id}" data-testid="${index % 2 ? 'assistant' : 'user'}-message">${id}</div>`;
    port.append(row);
    row.getBoundingClientRect = () => new DOMRect(0, index * 100 - top, 600, 100);
    row.firstElementChild!.scrollIntoView = scrollIntoView;
  }
}
const root = () => document.querySelector('dag-outline')!.shadowRoot!;
const markerIds = () =>
  [...root().querySelectorAll<HTMLButtonElement>('.marker')].map((b) => b.dataset.id);
const marker = (id: string) => root().querySelector<HTMLButtonElement>(`[data-id="${id}"]`)!;
const sync = (enabled = true) => outline.sync(location.pathname, mountedClaudeTurns(), enabled);

beforeEach(async () => {
  CSSStyleSheet.prototype.replaceSync = () => {};
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
    paint = cb;
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  top = 0;
  saved = {};
  const listeners = new Set<
    (changes: Record<string, chrome.storage.StorageChange>, area: string) => void
  >();
  vi.stubGlobal('browser', {
    storage: {
      local: {
        get: async (keys: string[]) =>
          Object.fromEntries(keys.filter((key) => key in saved).map((key) => [key, saved[key]])),
        set: async (values: Record<string, boolean>) => {
          Object.assign(saved, values);
          for (const [key, value] of Object.entries(values))
            listeners.forEach((cb) => cb({ [key]: { newValue: value } }, 'local'));
        },
        remove: async (key: string) => {
          delete saved[key];
          listeners.forEach((cb) => cb({ [key]: { oldValue: true } }, 'local'));
        },
      },
      onChanged: {
        addListener: (cb: Parameters<typeof listeners.add>[0]) => listeners.add(cb),
        removeListener: (cb: Parameters<typeof listeners.delete>[0]) => listeners.delete(cb),
      },
    },
  });
  history.replaceState(null, '', '/chat/one');
  document.body.innerHTML = '<main style="overflow-y:auto"></main>';
  port = document.querySelector('main')!;
  port.getBoundingClientRect = () => new DOMRect(0, 0, 600, 200);
  Object.defineProperties(port, {
    scrollHeight: { value: 1000 },
    clientHeight: { value: 200 },
    scrollTop: {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        top = value;
      },
    },
  });
  const { chatOutline } = await import('../src/pages/shared/chat-outline');
  outline = chatOutline(claude);
  scrollIntoView.mockClear();
});
afterEach(() => {
  outline.dispose();
  document.body.replaceChildren();
  history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('reads at most nine row positions for 256 turns and reuses a mounted question on jump', () => {
  showRows(...Array.from({ length: 256 }, (_, i): [number, string] => [i, 'row-' + i]));
  sync();
  let reads = 0;
  for (const row of port.children) {
    const rect = row.getBoundingClientRect;
    row.getBoundingClientRect = () => {
      reads++;
      return rect();
    };
  }
  top = 80;
  paint();
  expect(marker('row-0').getAttribute('aria-current')).toBe('location');
  expect(reads).toBeGreaterThan(0);
  expect(reads).toBeLessThanOrEqual(9);
  const scan = vi.spyOn(claude, 'mountedTurns');
  marker('row-4').click();
  expect(scan).not.toHaveBeenCalled();
  expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start', behavior: 'instant' });
});

it('keeps the original question active when only its indexed answer remains in the viewport', () => {
  showRows([2, 'prior'], [3, 'answer'], [4, 'next']);
  sync();
  top = 300;
  showRows([3, 'answer'], [4, 'next']);
  sync();
  paint();
  expect(marker('prior').getAttribute('aria-current')).toBe('location');
});

it('tracks the reverse ChatGPT timeline and briefly highlights just the prompt on a jump', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  const highlights = new Map<string, { range: Range }>();
  vi.stubGlobal('CSS', { highlights });
  vi.stubGlobal(
    'Highlight',
    class {
      constructor(public range: Range) {}
    },
  );
  outline.dispose();
  history.pushState(null, '', '/c/reverse');
  outline = (await import('../src/pages/shared/chat-outline')).chatOutline(chatgpt);
  port.style.flexDirection = 'column-reverse';
  for (let i = 0; i < 8; i++) {
    const row = document.createElement('div');
    row.dataset.messageRole = i % 2 ? 'assistant' : 'user';
    row.dataset.messageId = 'm' + i;
    row.innerHTML =
      i % 2
        ? 'Answer'
        : '<div data-user-message-bubble>Prompt ' + i + '</div><button>Copy</button>';
    row.getBoundingClientRect = () => new DOMRect(0, i * 100 - top - 800, 600, 100);
    row.scrollIntoView = scrollIntoView;
    port.append(row);
  }
  outline.sync(location.pathname, chatgpt.mountedTurns(), true);
  paint();
  expect(marker('m6').getAttribute('aria-current')).toBe('location');
  top = -680;
  port.dispatchEvent(new Event('scroll'));
  paint();
  expect(marker('m0').getAttribute('aria-current')).toBe('location');
  marker('m4').click();
  expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start', behavior: 'smooth' });
  expect(highlights.get('dag-jump')?.range.toString()).toBe('Prompt 4');
  await vi.advanceTimersByTimeAsync(2200);
  expect(highlights.size).toBe(0);
  marker('m0').click();
  expect(highlights.get('dag-jump')?.range.toString()).toBe('Prompt 0');
  outline.sync(null, [], true);
  expect(highlights.size).toBe(0);
});

it('previews questions, tracks reading, retains stars across remounts and isolates SPA routes', async () => {
  showRows([0, 'first'], [1, 'answer'], [2, 'second']);
  sync();
  paint();
  await Promise.resolve();
  expect(marker('first').getAttribute('aria-current')).toBe('location');
  top = 160;
  port.dispatchEvent(new Event('scroll'));
  paint();
  expect(marker('second').getAttribute('aria-current')).toBe('location');
  marker('first').focus();
  marker('first').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  expect(root().activeElement).toBe(marker('second'));
  expect(root().querySelector('.preview-text')?.textContent).toBe('second');
  root().querySelector<HTMLButtonElement>('.preview-star')!.click();
  expect(marker('second').hasAttribute('data-starred')).toBe(true);
  showRows([0, 'first'], [2, 'second']);
  sync();
  marker('second').click();
  expect(scrollIntoView.mock.instances[0]).toBe(port.lastElementChild!.firstElementChild);
  sync(false);
  expect(document.querySelector('dag-outline')).toBeNull();
  sync();
  expect(marker('second').hasAttribute('data-starred')).toBe(true);
  outline.dispose();
  outline = (await import('../src/pages/shared/chat-outline')).chatOutline(claude);
  sync();
  await Promise.resolve();
  expect(marker('second').hasAttribute('data-starred')).toBe(true);
  history.pushState(null, '', '/chat/two');
  sync();
  expect(document.querySelector('dag-outline')).toBeNull();
  showRows([0, 'second']);
  sync();
  await Promise.resolve();
  expect(markerIds()).toEqual(['second']);
  expect(marker('second').hasAttribute('data-starred')).toBe(false);
});

it('keeps known rows in transcript order and finds an unmounted question by its saved offset only on click', async () => {
  vi.useFakeTimers();
  top = 600;
  showRows([6, 'later'], [7, 'answer']);
  sync();
  top = 0;
  showRows([0, 'earlier']);
  sync();
  expect(markerIds()).toEqual(['earlier', 'later']);
  // Passive sync never scrolls the conversation.
  expect(top).toBe(0);
  Object.defineProperty(port, 'scrollTop', {
    get: () => top,
    set: (value: number) => {
      top = value;
      if (top === 600) showRows([6, 'later'], [7, 'answer']);
    },
  });
  marker('later').click();
  await vi.advanceTimersByTimeAsync(110);
  expect(top).toBe(600);
  expect(scrollIntoView.mock.instances[0]).toBe(port.firstElementChild!.firstElementChild);
});

it('discards stale questions when an indexed branch changes and cancels an in-flight jump on navigation', async () => {
  vi.useFakeTimers();
  showRows([0, 'first'], [2, 'old'], [4, 'stale']);
  sync();
  showRows([2, 'replacement']);
  sync();
  expect(markerIds()).toEqual(['first', 'replacement']);
  marker('first').click();
  history.pushState(null, '', '/chat/new');
  sync();
  await vi.advanceTimersByTimeAsync(200);
  expect(scrollIntoView).not.toHaveBeenCalled();
  expect(document.querySelector('dag-outline')).toBeNull();
});

it('removes questions beyond the end of a shortened transcript with an unchanged first row', () => {
  showRows([0, 'first'], [2, 'second'], [4, 'removed']);
  sync();
  showRows([0, 'first']);
  port.firstElementChild!.setAttribute('aria-setsize', '4');
  sync();
  expect(markerIds()).toEqual(['first', 'second']);
});
