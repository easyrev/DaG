import { ChevronDown, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { readingControls, readingSettings, type ReadingSetting } from '../reading';
import { getCopy, type ReadingPresetId, type UiLang } from './i18n';
import { Collapsible, CollapsibleContent, CollapsibleTrigger, Slider, cn } from './ui';
import { formatReadingValue, matchReadingPreset, type ReadingValues } from './reading-presets';

interface ReadingCardProps {
  lang: UiLang;
  values: ReadingValues;
  onChange: (setting: ReadingSetting, value: number) => void;
  onPreset: (preset: ReadingPresetId) => void;
  onReset: () => void;
}

const PRESET_ORDER: ReadingPresetId[] = ['compact', 'standard', 'wide'];

export function ReadingCard({ lang, values, onChange, onPreset, onReset }: ReadingCardProps) {
  const [expanded, setExpanded] = useState(false);
  const copy = getCopy(lang);
  const activePreset = matchReadingPreset(values);
  const isDefault = activePreset === 'standard';

  const summary = `${formatReadingValue('width', values.width)} · ${formatReadingValue('body', values.body)} · ${formatReadingValue('line', values.line)}`;

  return (
    <section
      aria-labelledby="reading-heading"
      className="rounded-xl border bg-card px-3 py-2.5 shadow-[0_1px_2px_rgb(16_24_33/0.04)]"
    >
      <Collapsible open={expanded} onOpenChange={setExpanded}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-baseline gap-2">
            <h2 id="reading-heading" className="text-[12px] font-semibold tracking-tight">
              {copy.readingHeading}
            </h2>
            <span className="truncate text-[11px] tabular-nums text-muted-foreground">
              {summary}
            </span>
          </div>
          <CollapsibleTrigger asChild>
            <button
              type="button"
              className={cn(
                'inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[11px] font-medium text-muted-foreground transition-colors',
                'hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              )}
            >
              <span>{expanded ? copy.hideFineTune : copy.fineTune}</span>
              <ChevronDown
                className={cn(
                  'h-3.5 w-3.5 transition-transform duration-150',
                  expanded && 'rotate-180',
                )}
              />
            </button>
          </CollapsibleTrigger>
        </div>

        <div
          className={cn(
            'mt-2 grid gap-1 rounded-lg bg-muted/70 p-0.5 dark:bg-[#14181f]',
            activePreset === null ? 'grid-cols-4' : 'grid-cols-3',
          )}
        >
          {PRESET_ORDER.map((presetId) => {
            const active = activePreset === presetId;
            return (
              <button
                key={presetId}
                type="button"
                aria-pressed={active}
                onClick={() => onPreset(presetId)}
                className={cn(
                  'h-7 cursor-pointer rounded-md text-[12px] font-medium transition-all',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  active
                    ? 'bg-card text-foreground shadow-[0_1px_2px_rgb(16_24_33/0.08)] dark:bg-[#2a313c] dark:ring-1 dark:ring-white/10'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {copy.presets[presetId]}
              </button>
            );
          })}
          {activePreset === null && (
            <button
              type="button"
              aria-pressed={true}
              onClick={() => setExpanded((prev) => !prev)}
              className={cn(
                'h-7 cursor-pointer rounded-md text-[12px] font-medium transition-all',
                'bg-card text-foreground shadow-[0_1px_2px_rgb(16_24_33/0.08)] dark:bg-[#2a313c] dark:ring-1 dark:ring-white/10',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              )}
            >
              {copy.customPreset}
            </button>
          )}
        </div>

        <CollapsibleContent className="pt-3">
          <div className="space-y-2.5 border-t pt-2.5">
            {readingSettings.map((setting) => {
              const rule = readingControls[setting];
              const value = values[setting];
              const formatted = formatReadingValue(setting, value);
              return (
                <div key={setting} className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor={`slider-${setting}`} className="text-[12px] text-foreground/90">
                      {copy.readingLabels[setting]}
                    </label>
                    <output
                      htmlFor={`slider-${setting}`}
                      className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-foreground"
                    >
                      {formatted}
                    </output>
                  </div>
                  <Slider
                    id={`slider-${setting}`}
                    aria-label={copy.readingLabels[setting]}
                    aria-valuetext={formatted}
                    min={rule.min}
                    max={rule.max}
                    step={rule.step}
                    value={[value]}
                    onValueChange={([next]) => {
                      if (typeof next === 'number') onChange(setting, next);
                    }}
                  />
                </div>
              );
            })}

            <div className="flex justify-end pt-0.5">
              <button
                type="button"
                disabled={isDefault}
                onClick={onReset}
                className={cn(
                  'inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-md px-2 text-[11px] font-medium text-muted-foreground transition-colors',
                  'hover:bg-accent hover:text-foreground disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-muted-foreground',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                )}
              >
                <RotateCcw className="h-3 w-3" />
                <span>{copy.resetReading}</span>
              </button>
            </div>
          </div>
        </CollapsibleContent>
      </Collapsible>
    </section>
  );
}
