import { afterEach, describe, expect, it, vi } from 'vitest';
import { claudeConversation, hasClaudeMessages } from '../src/pages/claude/conversation';

function row(index: number, size: number, role: 'user' | 'assistant', html: string) {
  return `<div data-index="${index}" data-testid="transcript-row">
    <div role="article" aria-setsize="${size}" aria-posinset="${index + 1}">
      <div data-turn-key="turn-${index}"><div data-testid="${role}-message">${html}</div></div>
    </div></div>`;
}

afterEach(() => {
  document.title = '';
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe('Firefox Claude conversation export', () => {
  it('exports the current feed in turn order, preserving rich text and multiline prompts', async () => {
    document.body.innerHTML = `<main><button data-testid="chat-title-button">Plan A/B</button>
      <a href="/project/example"><span class="font-claude-response">Project title</span></a>
      <div data-testid="transcript-list" role="feed">
        ${row(0, 2, 'user', '<h2 class="sr-only">User</h2><div class="cds-user-message-body"><p class="whitespace-pre-wrap">first line\nsecond line</p></div>')}
        ${row(
          1,
          2,
          'assistant',
          `<div class="prose"><div class="standard-markdown"><p>Open <a href="https://example.org/">docs</a></p>
          <div hidden>Hidden branch</div></div><div class="standard-markdown"><pre><code class="language-js">foo()</code></pre></div></div>
          <div data-testid="message-actions">Copy response</div>`,
        )}
      </div><div contenteditable="true">Unsent</div></main>`;
    expect(hasClaudeMessages()).toBe(true);
    const { messages } = await claudeConversation();
    expect(messages.map(({ id, role }) => [id, role])).toEqual([
      ['turn-0', 'user'],
      ['turn-1', 'assistant'],
    ]);
    expect(messages[0].markdown).toMatch(/first line\s*\nsecond line/);
    expect(messages[1].markdown).toContain('Open [docs](https://example.org/)');
    expect(messages[1].markdown).toContain('```js\nfoo()\n```');
    expect(messages.map((m) => m.markdown).join('\n')).not.toMatch(
      /Project title|Copy response|Unsent|Hidden branch/,
    );
  });

  it('coalesces multiple answer blocks in older render wrappers and ignores hidden branches', async () => {
    document.title = 'Legacy - Claude';
    document.body.innerHTML = `<main><div data-testid="user-message">Question</div>
      <div data-test-render-count="2"><div data-is-streaming="false"><div class="font-claude-response"><p class="standard-markdown">Part A</p></div></div>
      <div class="font-claude-response"><div class="standard-markdown">Part B</div></div></div>
      <div hidden><div data-testid="user-message">Other branch</div></div></main>`;
    const conversation = await claudeConversation();
    expect(conversation.title).toBe('Legacy');
    expect(conversation.messages.map((m) => m.markdown)).toEqual(['Question', 'Part A\n\nPart B']);
  });

  it('reads virtual rows across scroll positions, deduplicates the pinned tail, then restores the scroll position', async () => {
    vi.useFakeTimers();
    document.body.innerHTML =
      '<main style="overflow-y:auto"><div data-testid="transcript-list"></div></main>';
    const feed = document.querySelector<HTMLElement>('[data-testid="transcript-list"]')!;
    const scroller = feed.parentElement!;
    const rows = Array.from({ length: 5 }, (_, i) =>
      row(i, 5, i % 2 ? 'assistant' : 'user', 'm' + i),
    );
    let top = 300;
    const render = () => {
      const index = Math.min(3, Math.floor(top / 80));
      feed.innerHTML = rows[index] + rows[4];
    };
    Object.defineProperties(scroller, {
      clientHeight: { value: 100 },
      scrollHeight: { value: 400 },
      scrollTop: {
        get: () => top,
        set(v) {
          top = Math.min(v, 300);
          render();
        },
      },
    });
    render();
    const result = claudeConversation();
    await vi.runAllTimersAsync();
    expect((await result).messages.map((m) => m.markdown)).toEqual(['m0', 'm1', 'm2', 'm3', 'm4']);
    expect(top).toBe(300);
  });

  it('reports incomplete indexed conversations and returns no file for an empty page', async () => {
    document.body.innerHTML = `<div role="feed">${row(2, 4, 'user', 'tail')}</div>`;
    await expect(claudeConversation()).rejects.toThrow(/完整对话/);
    document.body.innerHTML =
      '<main><aside><div class="font-claude-response">Decoy</div></aside></main>';
    expect(hasClaudeMessages()).toBe(false);
    expect((await claudeConversation()).messages).toEqual([]);
  });

  it('waits for an in-progress answer and accepts completed accessible rows without data-index', async () => {
    document.body.innerHTML = `<div data-testid="chat-column"><div role="article" aria-setsize="1" aria-posinset="1">
      <div data-testid="assistant-message" data-is-streaming="true"><p>First part</p></div></div></div>`;
    await expect(claudeConversation()).rejects.toThrow(/回答完毕/);
    const reply = document.querySelector('[data-is-streaming]')!;
    reply.setAttribute('data-is-streaming', 'false');
    reply.textContent = 'Finished answer.';
    expect((await claudeConversation()).messages[0].markdown).toBe('Finished answer.');
  });
});
