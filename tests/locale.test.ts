import { afterEach, expect, it, vi } from 'vitest';
import { uiText } from '../src/pages/dag/locale';
import { localizePage } from '../src/pages/dag/localize-page';
import outputHtml from '../src/pages/dag/output.html?raw';

afterEach(() => vi.unstubAllGlobals());

it.each([
  ['en-US', 'en', 'DaG · Export', 'Preparing export', 'Copy'],
  ['zh-TW', 'zh-CN', 'DaG · 导出', '准备导出', '复制'],
  ['fr', 'en', 'DaG · Export', 'Preparing export', 'Copy'],
])(
  'uses the Chrome UI language %s for localized pages and labels',
  (browser, lang, title, buttonText, copy) => {
    vi.stubGlobal('chrome', { i18n: { getUILanguage: () => browser } });
    document.documentElement.innerHTML = new DOMParser().parseFromString(
      outputHtml,
      'text/html',
    ).documentElement.innerHTML;
    localizePage();
    expect(document.documentElement.lang).toBe(lang);
    expect(document.title).toBe(title);
    expect(document.querySelector('button')?.textContent).toBe(buttonText);
    expect(uiText('Copy', '复制')).toBe(copy);
  },
);
