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
          { js: ['reading-current.js'], css: ['reading-current.css'] },
          { js: ['history.js'], world: 'MAIN' },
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
