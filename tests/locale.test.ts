import { afterEach, expect, it, vi } from 'vitest';
import { uiText } from '../src/pages/dag/locale';
import { localizePage } from '../src/pages/dag/localize-page';
import popup from '../src/pages/dag/index.html?raw';

afterEach(() => vi.unstubAllGlobals());

it.each([
  ['en-US', 'en', 'Move current chat', 'Export content', 'Copy'],
  ['zh-TW', 'zh-CN', '归档当前对话', '导出内容', '复制'],
  ['fr', 'en', 'Move current chat', 'Export content', 'Copy'],
])(
  'uses the Chrome UI language %s for popup labels and actions',
  (browser, lang, heading, actions, copy) => {
    vi.stubGlobal('chrome', { i18n: { getUILanguage: () => browser } });
    document.documentElement.innerHTML = new DOMParser().parseFromString(
      popup,
      'text/html',
    ).documentElement.innerHTML;
    localizePage();
    expect(document.documentElement.lang).toBe(lang);
    expect(document.querySelector('[data-action="move"]')?.textContent).toBe(heading);
    expect(document.querySelector('[data-action="export"]')?.textContent).toBe(actions);
    expect(uiText('Copy', '复制')).toBe(copy);
  },
);
