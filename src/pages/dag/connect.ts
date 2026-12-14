import { uiText } from './locale';

interface SiteTarget {
  name: string;
  match: string;
  awake(tabId: number): Promise<boolean>;
}

const gemini: SiteTarget = {
  name: 'Gemini',
  match: 'https://gemini.google.com/*',
  awake: (tabId) =>
    chrome.tabs.sendMessage(tabId, { dagAction: 'ping' }, { frameId: 0 }).then(
      (reply) => reply?.ok === true,
      () => false,
    ),
};

const chatgpt: SiteTarget = {
  name: 'ChatGPT',
  match: 'https://chatgpt.com/*',
  awake: (tabId) =>
    chrome.tabs.sendMessage(tabId, { type: 'dag:chatgpt:status' }, { frameId: 0 }).then(
      (reply) => typeof reply?.conversation === 'boolean',
      () => false,
    ),
};

const targets = [gemini, chatgpt];
const connecting = new Map<number, Promise<void>>();

function targetFor(url?: string) {
  if (url?.startsWith('https://gemini.google.com/')) return gemini;
  if (url?.startsWith('https://chatgpt.com/')) return chatgpt;
  return null;
}

async function attach(tabId: number) {
  const tab = await chrome.tabs.get(tabId);
  const site = targetFor(tab.url);
  if (!site)
    throw new Error(
      uiText(
        'Open DaG in a Gemini or ChatGPT tab and allow the extension to access this site',
        '请在 Gemini 或 ChatGPT 标签页打开 DaG，并允许扩展访问此网站',
      ),
    );
  if (await site.awake(tabId)) return;
  // A tab opened before installation or extension reload missed the manifest's scripts.
  const target = { tabId, frameIds: [0] };
  const manifest = chrome.runtime.getManifest();
  const scripts =
    manifest.manifest_version === 3
      ? (manifest.content_scripts?.filter((script) => script.matches?.includes(site.match)) ?? [])
      : [];
  const page = scripts.find((script) => script.world === 'MAIN');
  const app = scripts.find((script) => script.world !== 'MAIN');
  if (!app?.js?.length)
    throw new Error(
      uiText(
        `The extension package is missing the ${site.name} content script`,
        `安装包缺少 ${site.name} 页面脚本`,
      ),
    );
  try {
    if (page?.js?.length)
      await chrome.scripting.executeScript({ target, world: 'MAIN', files: page.js });
    if (app.css?.length) await chrome.scripting.insertCSS({ target, files: app.css });
    await chrome.scripting.executeScript({ target, world: 'ISOLATED', files: app.js });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/Could not load file/i.test(message))
      throw new Error(
        uiText(
          'The local build has changed. Reload DaG at chrome://extensions.',
          '本地构建已更新，请在 chrome://extensions 重新加载 DaG',
        ),
      );
    throw error;
  }
  // CRXJS's loader returns before its ES module has registered the message listener.
  for (const wait of [0, 25, 60, 120, 240, 480, 800, 1200]) {
    if (wait) await new Promise((done) => setTimeout(done, wait));
    if (await site.awake(tabId)) return;
  }
  throw new Error(
    uiText(
      'The page script did not start. Reload DaG at chrome://extensions.',
      'DaG 页面脚本没有启动，请在扩展管理页重载 DaG',
    ),
  );
}

export function connectTab(tabId: number) {
  let pending = connecting.get(tabId);
  if (!pending) {
    pending = attach(tabId).finally(() => connecting.delete(tabId));
    connecting.set(tabId, pending);
  }
  return pending;
}

export async function connectOpenTabs() {
  const tabs = await chrome.tabs.query({
    url: targets.map((site) => site.match),
    discarded: false,
  });
  await Promise.allSettled(tabs.flatMap((t) => (t.id === undefined ? [] : [connectTab(t.id)])));
}
