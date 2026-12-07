import { uiLanguage } from './locale';

export function localizePage() {
  const lang = uiLanguage();
  document.documentElement.lang = lang;
  for (const el of document.querySelectorAll<HTMLElement>('[data-zh]')) {
    el.dataset.en ??= el.textContent ?? '';
    el.textContent = lang === 'en' ? el.dataset.en : el.dataset.zh!;
  }
  for (const el of document.querySelectorAll<HTMLElement>('[data-zh-title]')) {
    el.dataset.enTitle ??= el.title;
    el.title = lang === 'en' ? el.dataset.enTitle : el.dataset.zhTitle!;
  }
  for (const el of document.querySelectorAll<HTMLElement>('[data-zh-aria-label]')) {
    el.dataset.enAriaLabel ??= el.getAttribute('aria-label') ?? '';
    el.setAttribute('aria-label', lang === 'en' ? el.dataset.enAriaLabel : el.dataset.zhAriaLabel!);
  }
}
