import { uiLanguage } from './locale';

export function localizePage() {
  const lang = uiLanguage();
  document.documentElement.lang = lang;
  if (lang === 'en') return;
  for (const el of document.querySelectorAll<HTMLElement>('[data-zh]'))
    el.textContent = el.dataset.zh!;
  for (const el of document.querySelectorAll<HTMLElement>('[data-zh-title]'))
    el.title = el.dataset.zhTitle!;
  for (const el of document.querySelectorAll<HTMLElement>('[data-zh-aria-label]'))
    el.setAttribute('aria-label', el.dataset.zhAriaLabel!);
}
