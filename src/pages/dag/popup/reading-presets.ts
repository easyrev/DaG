import { readingControls, readingSettings, type ReadingSetting } from '../reading';
import type { ReadingPresetId } from './i18n';

export type ReadingValues = Record<ReadingSetting, number>;

export const READING_PRESETS: Record<ReadingPresetId, ReadingValues> = {
  compact: { width: 680, body: 15, heading: 120, line: 150 },
  standard: {
    width: readingControls.width.initial,
    body: readingControls.body.initial,
    heading: readingControls.heading.initial,
    line: readingControls.line.initial,
  },
  wide: { width: 1080, body: 16, heading: 125, line: 165 },
};

export function readingPresetPatch(id: ReadingPresetId): Record<string, number> {
  const patch: Record<string, number> = {};
  for (const setting of readingSettings)
    patch[readingControls[setting].key] = READING_PRESETS[id][setting];
  return patch;
}

export function matchReadingPreset(values: ReadingValues): ReadingPresetId | null {
  for (const id of ['compact', 'standard', 'wide'] as const) {
    const preset = READING_PRESETS[id];
    if (readingSettings.every((key) => values[key] === preset[key])) return id;
  }
  return null;
}

export function formatReadingValue(setting: ReadingSetting, value: number): string {
  if (setting === 'line') {
    return (value / 100).toFixed(2).replace(/\.?0+$/, '') + '×';
  }
  return value + readingControls[setting].unit;
}
