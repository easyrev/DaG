import { afterEach, expect, it, vi } from 'vitest';
import { uiText } from '../src/pages/dag/locale';
import { localizePage } from '../src/pages/dag/localize-page';
import popup from '../src/pages/dag/index.html?raw';

afterEach(() => vi.unstubAllGlobals());

it.each([
  ['en-US', 'en', 'Reading settings', 'Quick actions', 'Copy'],
  ['zh-TW', 'zh-CN', '阅读排版', '快捷操作', '复制'],
  ['fr', 'en', 'Reading settings', 'Quick actions', 'Copy'],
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
    expect(document.querySelector('#reading-heading')?.textContent).toBe(heading);
    expect(document.querySelector('.commands')?.getAttribute('aria-label')).toBe(actions);
    expect(uiText('Copy', '复制')).toBe(copy);
  },
);
