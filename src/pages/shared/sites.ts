declare const browser: typeof chrome;

export const extensionApi = () => (typeof browser === 'undefined' ? chrome : browser);

export const sites = {
  claude: { name: 'Claude', host: 'claude.ai', path: /^\/chat\/[^/]+\/?$/, prefix: '' },
  chatgpt: {
    name: 'ChatGPT',
    host: 'chatgpt.com',
    path: /^\/(?:g\/[^/]+\/)?c\/[^/]+\/?$/,
    prefix: 'dag:chatgpt:',
  },
} as const;
export type ChatId = keyof typeof sites;

export function chatSite(url?: string) {
  if (!url) return;
  const { origin, pathname } = new URL(url);
  return (Object.keys(sites) as ChatId[]).find(
    (id) => origin === 'https://' + sites[id].host && sites[id].path.test(pathname),
  );
}
