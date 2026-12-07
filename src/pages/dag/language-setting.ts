import { setLanguagePreference } from './locale';

export const languageKey = 'dagLanguage';

export function watchLanguage(onChange?: () => void, signal?: AbortSignal) {
  let changed = false;
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area !== 'local' || !changes[languageKey]) return;
    changed = true;
    setLanguagePreference(changes[languageKey].newValue);
    onChange?.();
  };
  chrome.storage.onChanged.addListener(listener);
  signal?.addEventListener(
    'abort',
    () => {
      if (chrome.runtime?.id) chrome.storage.onChanged.removeListener(listener);
    },
    { once: true },
  );
  return chrome.storage.local.get(languageKey).then((stored) => {
    if (!changed && !signal?.aborted) setLanguagePreference(stored[languageKey]);
  });
}
