let preference: 'auto' | 'en' | 'zh-CN' = 'auto';

export function languagePreference() {
  return preference;
}

export function setLanguagePreference(value: unknown) {
  preference = value === 'zh-CN' || value === 'en' ? value : 'auto';
}

export function uiLanguage() {
  if (preference !== 'auto') return preference;
  const locale =
    globalThis.chrome?.i18n?.getUILanguage?.() || globalThis.navigator?.language || 'en';
  return /^zh(?:-|_|$)/i.test(locale) ? 'zh-CN' : 'en';
}

export function uiText(english: string, chinese: string) {
  return uiLanguage() === 'zh-CN' ? chinese : english;
}
