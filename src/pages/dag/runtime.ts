import { uiText } from './locale';
export async function request<T>(kind: string, args: Record<string, unknown> = {}): Promise<T> {
  const response = await chrome.runtime.sendMessage({ kind, ...args });
  if (!response?.ok)
    throw new Error(response?.error || uiText('DaG did not respond', 'DaG 扩展没有响应'));
  return response.value as T;
}

export type ActiveTabInspection =
  | { kind: 'connected'; tabId: number }
  | { kind: 'not-gemini' }
  | { kind: 'error'; error: string };

export async function inspectActiveTab(): Promise<ActiveTabInspection> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined || !tab.url?.startsWith('https://gemini.google.com/')) {
    return { kind: 'not-gemini' };
  }
  try {
    await request('connect', { tabId: tab.id });
    return { kind: 'connected', tabId: tab.id };
  } catch (error) {
    return {
      kind: 'error',
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function activeGeminiTab(): Promise<number> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined || !tab.url?.startsWith('https://gemini.google.com/'))
    throw new Error(
      uiText(
        'Open DaG in a Gemini tab and allow the extension to access this site',
        '请在 Gemini 标签页打开 DaG，并允许扩展访问此网站',
      ),
    );
  await request('connect', { tabId: tab.id });
  return tab.id;
}
