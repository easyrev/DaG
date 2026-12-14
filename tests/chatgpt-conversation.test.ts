import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { chatgptConversation } from '../src/pages/chatgpt/conversation';
import { chatPath, mountedChatGPTTurns, siteTurnTime } from '../src/pages/chatgpt/turns';
import { chatSite } from '../src/pages/shared/sites';

function pair(id: number) {
  return `<div data-turn-key="turn-${id}">
    <div data-content-search-turn-key="fallback-turn-${id}">
      <div data-chatgpt-search-unit-key="turn-${id}:0:user" data-chatgpt-search-message-ids="q${id}">
        <div data-content-search-unit-key="turn-${id}:0:user" data-created-at="2026-12-01T07:30:00Z">
          <h4 data-conversation-role="user">You said:</h4>
          <div data-user-message-bubble="true"><div dir="auto">Question ${id}</div></div>
          <button>Share</button>
        </div>
      </div>
      <div data-content-search-unit-key="turn-${id}:1:assistant" data-chatgpt-search-message-ids="a${id},a${id}">
        <h4 data-conversation-role="assistant">ChatGPT said:</h4>
        <div data-response-body><div data-markdown-text-style>
          <p><strong>Answer ${id}</strong> <time datetime="2024-01-01">yesterday</time></p>
        </div></div>
        <div role="toolbar">Copy</div>
      </div>
    </div>
  </div>`;
}

beforeEach(() => {
  history.replaceState({}, '', '/c/example');
  document.title = 'Study - ChatGPT';
});

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
  document.title = '';
  history.replaceState({}, '', '/');
});

it('accepts saved chats, project and custom GPT routes only on the expected origin', () => {
  expect(chatPath()).toBe('/c/example');
  expect(chatSite('https://chatgpt.com/g/g-p-project/c/example?model=x')).toBe('chatgpt');
  expect(chatSite('https://chatgpt.com/g/g-test/c/example/')).toBe('chatgpt');
  expect(chatSite('https://chatgpt.com.evil.test/c/example')).toBeUndefined();
  expect(chatSite('http://chatgpt.com/c/example')).toBeUndefined();
  expect(chatSite('https://claude.ai/chat/a')).toBe('claude');
  for (const url of ['/', '/g/g-test', '/g/g-test/project', '/c/', '/c/test/other']) {
    history.replaceState({}, '', url);
    expect(chatPath()).toBeNull();
  }
});

it('reads paired search units once, ignoring inactive timelines, UI, drafts and quoted dates', async () => {
  document.body.innerHTML = `<main>
    <div role="presentation" data-app-action-timeline-scroll>${pair(0)}</div>
    <div role="region" data-app-action-timeline-scroll>
      <div role="separator"><time datetime="2025-10-01">Today</time></div>
      ${pair(1)}
      <div hidden>${pair(2)}</div><aside>${pair(3)}</aside>
      <div contenteditable="true">Draft</div>
    </div></main>`;
  const turns = mountedChatGPTTurns();
  expect(turns.map((t) => [t.id, t.text])).toEqual([
    ['q1', 'Question 1'],
    ['a1', ''],
  ]);
  expect(siteTurnTime(turns[0])).toBe('2026-12-01T07:30:00.000Z');
  expect(siteTurnTime(turns[1])).toBeNull();
  const { title, messages } = await chatgptConversation();
  expect(title).toBe('Study');
  expect(messages.map((m) => m.markdown)).toEqual(['Question 1', '**Answer 1** yesterday']);
});

it('exports classic turns with multiline prompts, code, math and split response bodies', async () => {
  document.body.innerHTML = `<main>
    <section data-turn="user" data-testid="conversation-turn-2"><h4 class="sr-only">You said</h4>
      <div data-message-author-role="user" data-message-id="question"><div class="whitespace-pre-wrap">first\nsecond</div></div>
    </section>
    <article data-testid="conversation-turn-3" data-turn="assistant">
      <div data-message-author-role="assistant" data-message-id="answer">
        <div class="markdown"><p>Hello <a href="https://example.org/">link</a></p>
        <pre><div>js<button>Copy code</button></div><div><code class="language-js">f()</code></div></pre></div>
        <div class="markdown"><span class="katex"><annotation encoding="application/x-tex">x+1</annotation></span></div>
      </div><div role="toolbar">Bad</div>
    </article>
    <article hidden data-turn="user" data-testid="conversation-turn-4">Another branch</article>
  </main>`;
  const { messages } = await chatgptConversation();
  expect(messages.map((m) => m.id)).toEqual(['question', 'answer']);
  expect(messages[0].markdown).toMatch(/first\s*\nsecond/);
  expect(messages[1].markdown).toContain('Hello [link](https://example.org/)');
  expect(messages[1].markdown).toContain('```js\nf()\n```');
  expect(messages[1].markdown).toContain('$x+1$');
  expect(messages[1].markdown).not.toMatch(/Copy code|Bad/);
});

it('reads role-tagged list items and blocks export during generation', async () => {
  document.body.innerHTML = `<main><ol data-conversation-transcript>
    <li data-message-role="user" data-message-id="a">prompt</li>
    <li data-message-role="assistant" data-message-id="b"><div data-markdown-text-style>response</div></li>
  </ol><button data-testid="stop-button"></button></main>`;
  await expect(chatgptConversation()).rejects.toThrow(/回答完毕/);
  document.querySelector('button')!.remove();
  expect((await chatgptConversation()).messages.map((m) => m.markdown)).toEqual([
    'prompt',
    'response',
  ]);
});

it('walks a reverse virtual timeline only for export and restores the original position', async () => {
  vi.useFakeTimers();
  document.body.innerHTML =
    '<main><div data-app-action-timeline-scroll style="overflow-y:auto;flex-direction:column-reverse"></div></main>';
  const feed = document.querySelector<HTMLElement>('main div')!;
  let top = -80;
  const render = () => {
    const first = Math.floor((top + 240) / 80);
    feed.innerHTML = pair(first) + pair(first + 1) + (first < 3 ? pair(4) : '');
  };
  Object.defineProperties(feed, {
    clientHeight: { value: 100 },
    scrollHeight: { value: 340 },
    scrollTop: {
      get: () => top,
      set(v) {
        top = v;
        render();
      },
    },
  });
  render();
  expect(mountedChatGPTTurns().map((t) => t.id)).toEqual(['q2', 'a2', 'q3', 'a3', 'q4', 'a4']);
  expect(top).toBe(-80);
  const result = chatgptConversation();
  await vi.runAllTimersAsync();
  expect((await result).messages.map((m) => m.id)).toEqual([
    'q0',
    'a0',
    'q1',
    'a1',
    'q2',
    'a2',
    'q3',
    'a3',
    'q4',
    'a4',
  ]);
  expect(top).toBe(-80);
});

it('refuses incomplete numbered transcripts instead of silently dropping a shell', async () => {
  document.body.innerHTML = `<main><section data-turn="user" data-testid="conversation-turn-2"></section>
    <section data-turn="assistant" data-testid="conversation-turn-3"><div class="markdown">Answer</div></section></main>`;
  await expect(chatgptConversation()).rejects.toThrow(/完整对话/);
});

it('checks the declared list size and never treats a partial list as complete', async () => {
  document.body.innerHTML = `<main><ol data-conversation-transcript>
    <li data-message-role="user" aria-posinset="1" aria-setsize="3">Question</li>
    <li data-message-role="assistant" aria-posinset="3" aria-setsize="3">Tail</li>
  </ol></main>`;
  await expect(chatgptConversation()).rejects.toThrow(/完整对话/);
});

it('opens export without scrolling or waiting when every indexed timeline row is present', async () => {
  document.body.innerHTML = `<main><ol data-app-action-timeline-scroll style="overflow-y:auto">
    <li data-message-role="user" aria-posinset="1" aria-setsize="2">Question</li>
    <li data-message-role="assistant" aria-posinset="2" aria-setsize="2">Answer</li>
  </ol></main>`;
  const scroll = vi.fn();
  Object.defineProperties(document.querySelector('ol')!, {
    clientHeight: { value: 100 },
    scrollHeight: { value: 900 },
    scrollTop: { get: () => 200, set: scroll },
  });
  const { messages } = await chatgptConversation();
  expect(messages.map((message) => message.markdown)).toEqual(['Question', 'Answer']);
  expect(scroll).not.toHaveBeenCalled();
});

it('aborts an in-flight export on SPA navigation without moving the next conversation', async () => {
  vi.useFakeTimers();
  document.body.innerHTML = `<main><div data-app-action-timeline-scroll style="overflow-y:auto">${pair(0)}</div></main>`;
  const feed = document.querySelector<HTMLElement>('[data-app-action-timeline-scroll]')!;
  Object.defineProperties(feed, { clientHeight: { value: 100 }, scrollHeight: { value: 400 } });
  feed.scrollTop = 200;
  const pending = expect(chatgptConversation()).rejects.toThrow(/完整对话/);
  history.pushState(null, '', '/c/other');
  feed.innerHTML = pair(2);
  feed.scrollTop = 33;
  await vi.runAllTimersAsync();
  await pending;
  expect(feed.scrollTop).toBe(33);
});
