export const readingControls = {
  width: { key: 'dagReadingWidth', min: 480, max: 1360, initial: 830, step: 10, unit: 'px' },
  body: { key: 'dagBodySize', min: 12, max: 24, initial: 16, step: 1, unit: 'px' },
  line: { key: 'dagLineHeight', min: 120, max: 220, initial: 160, step: 5, unit: '%' },
  heading: { key: 'dagHeadingScale', min: 100, max: 175, initial: 125, step: 5, unit: '%' },
} as const;

export type ReadingSetting = keyof typeof readingControls;
export const readingSettings: ReadingSetting[] = ['width', 'body', 'heading', 'line'];

export function readingValue(setting: ReadingSetting, stored: unknown): number {
  const { min, max, initial, step } = readingControls[setting];
  if (typeof stored !== 'number' || !Number.isFinite(stored)) return initial;
  return Math.max(min, Math.min(max, min + Math.round((stored - min) / step) * step));
}

// Subscribe before the initial read. A newer change to one setting must not
// be undone by the snapshot (or suppress loading the other settings).
export function watchReading(
  apply: (setting: ReadingSetting, value: number) => void,
  settings: readonly ReadingSetting[] = readingSettings,
  storage = chrome.storage,
  prefix = '',
): () => void {
  const changed = new Set<ReadingSetting>();
  let active = true;
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area !== 'local') return;
    for (const setting of settings) {
      const change = changes[prefix + readingControls[setting].key];
      if (change) {
        changed.add(setting);
        apply(setting, readingValue(setting, change.newValue));
      }
    }
  };
  storage.onChanged.addListener(listener);
  void storage.local.get(settings.map((s) => prefix + readingControls[s].key)).then((stored) => {
    if (!active) return;
    for (const setting of settings) {
      if (!changed.has(setting))
        apply(setting, readingValue(setting, stored[prefix + readingControls[setting].key]));
    }
  });
  return () => {
    active = false;
    try {
      storage.onChanged.removeListener(listener);
    } catch {
      /* Extension context invalidated after reload. */
    }
  };
}
