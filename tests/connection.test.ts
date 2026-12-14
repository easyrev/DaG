import { afterEach, expect, it, vi } from 'vitest';
import { connectOpenTabs, connectTab } from '../src/pages/dag/connect';

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

it('repairs a missed Gemini tab once when installation and the toolbar both reach it', async () => {
  const ready = new Set([1]);
  const executeScript = vi.fn(async (injection) => {
    if (injection.world === 'ISOLATED') ready.add(injection.target.tabId);
  });
  const insertCSS = vi.fn();
  vi.stubGlobal('chrome', {
    tabs: {
      query: async () => [{ id: 1 }, { id: 2 }],
      get: async () => ({ url: 'https://gemini.google.com/u/1/app/id' }),
      sendMessage: async (id: number) => {
        if (!ready.has(id)) throw Error('Receiving end does not exist');
        return { ok: true };
      },
    },
    runtime: {
      getManifest: () => ({
        manifest_version: 3,
        content_scripts: [
          { matches: ['https://chatgpt.com/*'], js: ['chatgpt.js'], css: ['chatgpt.css'] },
          {
            matches: ['https://gemini.google.com/*'],
            js: ['reading-current.js'],
            css: ['reading-current.css'],
          },
          { matches: ['https://gemini.google.com/*'], js: ['history.js'], world: 'MAIN' },
        ],
      }),
    },
    scripting: { executeScript, insertCSS },
  });
  await Promise.all([connectOpenTabs(), connectTab(2)]);
  await connectTab(2);
  const target = { tabId: 2, frameIds: [0] };
  expect(executeScript.mock.calls.map(([injection]) => injection)).toEqual([
    { target, world: 'MAIN', files: ['history.js'] },
    { target, world: 'ISOLATED', files: ['reading-current.js'] },
  ]);
  expect(insertCSS.mock.calls).toEqual([[{ target, files: ['reading-current.css'] }]]);
});

it('repairs a missed ChatGPT tab when installation or the toolbar reaches it', async () => {
  const ready = new Set<number>();
  const executeScript = vi.fn(async (injection) => {
    if (injection.world === 'ISOLATED') ready.add(injection.target.tabId);
  });
  const insertCSS = vi.fn();
  const sendMessage = vi.fn(async (id: number, message: { type?: string }) => {
    if (!ready.has(id)) throw Error('Receiving end does not exist');
    expect(message).toEqual({ type: 'dag:chatgpt:status' });
    return { conversation: true, hasMessages: true };
  });
  vi.stubGlobal('chrome', {
    tabs: {
      query: async () => [{ id: 5 }],
      get: async () => ({ url: 'https://chatgpt.com/c/test-thread' }),
      sendMessage,
    },
    runtime: {
      getManifest: () => ({
        manifest_version: 3,
        content_scripts: [
          {
            matches: ['https://gemini.google.com/*'],
            js: ['reading-current.js'],
            css: ['reading-current.css'],
          },
          { matches: ['https://gemini.google.com/*'], js: ['history.js'], world: 'MAIN' },
          { matches: ['https://chatgpt.com/*'], js: ['chatgpt.js'], css: ['chatgpt.css'] },
        ],
      }),
    },
    scripting: { executeScript, insertCSS },
  });
  await Promise.all([connectOpenTabs(), connectTab(5)]);
  const target = { tabId: 5, frameIds: [0] };
  expect(executeScript.mock.calls.map(([injection]) => injection)).toEqual([
    { target, world: 'ISOLATED', files: ['chatgpt.js'] },
  ]);
  expect(insertCSS.mock.calls).toEqual([[{ target, files: ['chatgpt.css'] }]]);
});
