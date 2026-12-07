export function uiLanguage() {
  const locale =
    globalThis.chrome?.i18n?.getUILanguage?.() || globalThis.navigator?.language || 'en';
  return /^zh(?:-|_|$)/i.test(locale) ? 'zh-CN' : 'en';
}

export function uiText(english: string, chinese: string) {
  return uiLanguage() === 'zh-CN' ? chinese : english;
}
