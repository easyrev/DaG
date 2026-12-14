import { unzipSync, zipSync, strFromU8 } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { chatgptConversation } from '../src/pages/chatgpt/conversation';
import { claudeConversation } from '../src/pages/claude/conversation';
import { message } from '../src/pages/dag/extract';
import { turns } from '../src/pages/dag/gemini';
import { buildConversationZip, ownBytes } from '../src/pages/shared/export-zip';

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
const JPG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAAB';

function blobToBytes(blob: Blob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = reject;
    reader.readAsArrayBuffer(blob);
  });
}

afterEach(() => {
  document.body.replaceChildren();
  history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

describe('Image attachment extraction across platforms', () => {
  it('captures Gemini user-uploaded images outside .query-text while ignoring avatars', () => {
    document.body.innerHTML = `
      <user-query>
        <div class="avatar"><img src="https://lh3.googleusercontent.com/a/avatar" alt="User avatar"></div>
        <div class="file-preview"><button type="button"><img src="https://contribution.usercontent.google.com/shot.png" alt="Console error"></button></div>
        <div class="query-text">Why is this failing?</div>
      </user-query>
      <model-response>
        <message-content><p>Here is the fix.</p><img src="https://lh3.googleusercontent.com/gg/diagram" alt="Flowchart"></message-content>
      </model-response>
    `;
    const all = turns();
    const userMsg = message(all[0]);
    const assistantMsg = message(all[1]);

    expect(userMsg.attachments).toHaveLength(1);
    expect(userMsg.attachments![0]).toMatchObject({
      kind: 'image',
      alt: 'Console error',
      src: 'https://contribution.usercontent.google.com/shot.png',
    });
    expect(userMsg.zipMarkdown).toBe('![Console error](dag-attachment:0)\n\nWhy is this failing?');
    expect(assistantMsg.attachments).toHaveLength(1);
    expect(assistantMsg.zipMarkdown).toContain('![Flowchart](dag-attachment:0)');
  });

  it('captures ChatGPT user-uploaded images outside .user-message-bubble and image-only prompts', async () => {
    history.replaceState(null, '', '/c/img-test');
    document.title = 'Debug UI - ChatGPT';
    document.body.innerHTML = `
      <main>
        <article data-testid="conversation-turn-1" data-turn="user">
          <div data-message-author-role="user" data-message-id="u1">
            <button type="button"><img src="https://chatgpt.com/backend-api/estuary/content?id=file_1" alt="Uploaded screenshot"></button>
            <div class="user-message-bubble">Check this bug</div>
          </div>
        </article>
        <article data-testid="conversation-turn-2" data-turn="user">
          <div data-message-author-role="user" data-message-id="u2">
            <button type="button"><img src="blob:https://chatgpt.com/local-shot" alt="Second shot"></button>
          </div>
        </article>
      </main>
    `;
    const { messages } = await chatgptConversation();
    expect(messages).toHaveLength(2);
    expect(messages[0].attachments).toHaveLength(1);
    expect(messages[0].zipMarkdown).toBe(
      '![Uploaded screenshot](dag-attachment:0)\n\nCheck this bug',
    );
    expect(messages[1].attachments).toHaveLength(1);
    expect(messages[1].markdown).toBe('[图片: Second shot]');
    expect(messages[1].zipMarkdown).toBe('![Second shot](dag-attachment:0)');
  });

  it('captures Claude user-uploaded thumbnails in the turn row without stealing neighbor turns', async () => {
    history.replaceState(null, '', '/chat/img-test');
    document.title = 'Review - Claude';
    document.body.innerHTML = `
      <main>
        <div data-testid="transcript-row" data-index="0" aria-setsize="2">
          <button data-testid="file-thumbnail"><img src="https://claude.ai/api/org/files/f1/preview" alt="Mockup"></button>
          <div data-testid="user-message"><div class="cds-user-message-body">Implement this layout</div></div>
        </div>
        <div data-testid="transcript-row" data-index="1" aria-setsize="2">
          <div data-testid="assistant-message"><div class="standard-markdown"><p>Sure thing.</p></div></div>
        </div>
      </main>
    `;
    const { messages } = await claudeConversation();
    expect(messages).toHaveLength(2);
    expect(messages[0].attachments).toHaveLength(1);
    expect(messages[0].attachments![0].src).toBe('https://claude.ai/api/org/files/f1/preview');
    expect(messages[0].zipMarkdown).toBe('![Mockup](dag-attachment:0)\n\nImplement this layout');
    expect(messages[1].attachments).toBeUndefined();
  });
});

describe('Agent-friendly ZIP archive builder', () => {
  it('bundles conversation.md with YAML frontmatter and relative image paths, sniffing extensions and retrying CORS', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === 'https://chatgpt.com/backend-api/estuary/content?id=1') {
        expect(init?.credentials).toBe('include');
        return new Response(PNG_BYTES, {
          status: 200,
          headers: { 'content-type': 'application/octet-stream' },
        });
      }
      if (url === 'https://cdn.example/photo') {
        if (init?.credentials === 'include')
          throw new TypeError('CORS wildcard rejects credentials');
        return new Response(JPG_BYTES, {
          status: 200,
          headers: { 'content-type': 'application/octet-stream' },
        });
      }
      if (url === 'https://blocked.example/private.png') {
        // Simulates an auth redirect returning HTML with HTTP 200.
        return new Response('<html>login</html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      }
      return new Response(null, { status: 404 });
    });

    const result = await buildConversationZip({
      title: 'Auth: Debug / Flow',
      assistant: 'ChatGPT',
      sourceUrl: 'https://chatgpt.com/c/abc',
      exportedAt: '2026-12-13T16:00:00.000Z',
      fetcher: fetcher as unknown as typeof fetch,
      messages: [
        {
          id: 'u1',
          role: 'user',
          time: null,
          html: '',
          markdown: 'Look at this',
          zipMarkdown:
            '![Error screenshot](dag-attachment:0)\n\n![Cached shot](dag-attachment:1)\n\nLook at this',
          attachments: [
            {
              kind: 'image',
              alt: 'Error screenshot',
              src: 'https://chatgpt.com/backend-api/estuary/content?id=1',
            },
            {
              kind: 'image',
              alt: 'Cached shot',
              src: 'https://blocked.example/private.png',
              dataUrl: PNG_DATA_URL,
            },
          ],
        },
        {
          id: 'a1',
          role: 'assistant',
          time: null,
          html: '',
          markdown: 'Fixed diagram',
          zipMarkdown:
            'Fixed diagram\n\n![Output](dag-attachment:0)\n\n![Broken](dag-attachment:1)',
          attachments: [
            { kind: 'image', alt: 'Output', src: 'https://cdn.example/photo' },
            { kind: 'image', alt: 'Broken', src: 'https://missing.example/404.png' },
          ],
        },
      ],
    });

    expect(result.filename).toBe('Auth: Debug / Flow.zip');
    expect(result.totalImages).toBe(4);
    expect(result.savedImages).toBe(3);
    expect(result.failedImages).toBe(1);

    const files = unzipSync(await blobToBytes(result.blob));
    const paths = Object.keys(files).sort();
    expect(paths).toEqual([
      'Auth_ Debug _ Flow/attachments/01-user-1.png',
      'Auth_ Debug _ Flow/attachments/01-user-2.png',
      'Auth_ Debug _ Flow/attachments/02-assistant-1.jpg',
      'Auth_ Debug _ Flow/conversation.md',
    ]);
    expect(files['Auth_ Debug _ Flow/attachments/01-user-1.png']).toEqual(PNG_BYTES);
    expect(files['Auth_ Debug _ Flow/attachments/02-assistant-1.jpg']).toEqual(JPG_BYTES);

    const md = strFromU8(files['Auth_ Debug _ Flow/conversation.md']);
    expect(md).toContain('title: "Auth: Debug / Flow"');
    expect(md).toContain('assistant: ChatGPT');
    expect(md).toContain('source: "https://chatgpt.com/c/abc"');
    expect(md).toContain('path: "attachments/01-user-1.png"');
    expect(md).toContain('path: "attachments/02-assistant-1.jpg"');
    expect(md).toContain('![Error screenshot](./attachments/01-user-1.png)');
    expect(md).toContain('![Cached shot](./attachments/01-user-2.png)');
    expect(md).toContain('![Output](./attachments/02-assistant-1.jpg)');
    expect(md).toContain('![Broken](https://missing.example/404.png)');
  });

  it('copies foreign byte arrays into a local Uint8Array so fflate never explodes bytes into directories', () => {
    const foreign = Object.assign(Object.create(null), {
      0: 0x89,
      1: 0x50,
      2: 0x4e,
      3: 0x47,
      length: 4,
    }) as ArrayLike<number>;
    expect(foreign instanceof Uint8Array).toBe(false);

    const local = ownBytes(foreign);
    expect(local instanceof Uint8Array).toBe(true);
    const files = unzipSync(
      zipSync({ 'Cross Realm/attachments/01-user-1.png': [local, { level: 0 }] }),
    );
    expect(Object.keys(files)).toEqual(['Cross Realm/attachments/01-user-1.png']);
    expect(files['Cross Realm/attachments/01-user-1.png']).toEqual(
      new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
    );
  });
});
