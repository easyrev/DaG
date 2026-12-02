export async function request<T>(kind: string, args: Record<string, unknown> = {}): Promise<T> {
  const response = await chrome.runtime.sendMessage({ kind, ...args });
  if (!response?.ok) throw new Error(response?.error || 'DaG 扩展没有响应');
  return response.value as T;
}

export async function activeGeminiTab(): Promise<number> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined || !tab.url?.startsWith('https://gemini.google.com/'))
    throw new Error('请在 Gemini 标签页打开 DaG，并允许扩展访问此网站');
  await request('connect', { tabId: tab.id });
  return tab.id;
}
