import {
  AlertCircle,
  ChevronRight,
  ExternalLink,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { featureKeys } from '../feature-flags';
import { formatNotice, getCopy } from './i18n';
import { FeatureCard, PopupFrame, QuickActions } from './PopupFrame';
import { ReadingCard } from './ReadingCard';
import { cn } from './ui';
import { usePopupState } from './usePopupState';

export function App() {
  const {
    langPref,
    lang,
    reading,
    features,
    connection,
    busyAction,
    notice,
    setLanguage,
    setReadingSetting,
    applyReadingPreset,
    resetReading,
    setFeature,
    runAction,
    openGemini,
    retryConnect,
  } = usePopupState();

  const copy = getCopy(lang);

  return (
    <PopupFrame lang={lang} langPref={langPref} setLanguage={setLanguage}>
      {connection.kind === 'connected' && (
        <QuickActions
          lang={lang}
          disabled={busyAction !== null}
          onMove={() => void runAction('move')}
          onExport={() => void runAction('export')}
        >
          {/* Default model status bar */}
          <div className="mt-2 flex items-center justify-between gap-2 rounded-lg bg-muted/60 px-2.5 py-1.5">
            <div className="flex min-w-0 items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-500" />
              <div className="flex min-w-0 items-baseline gap-1 text-[12px]">
                <span className="shrink-0 text-muted-foreground">{copy.defaultModel}</span>
                <span className="shrink-0 text-muted-foreground/50" aria-hidden="true">
                  ·
                </span>
                <span
                  title={connection.page.preferredModel ?? copy.modelNotSet}
                  className={cn(
                    'truncate font-medium',
                    !connection.page.preferredModel && 'font-normal text-muted-foreground/80',
                  )}
                >
                  {connection.page.preferredModel ?? copy.modelNotSet}
                </span>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void runAction('remember')}
                className={cn(
                  'h-6 cursor-pointer rounded-md border bg-card px-2 text-[11px] font-medium text-foreground transition-colors',
                  'hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50',
                )}
              >
                {copy.useCurrentModel}
              </button>
              {connection.page.preferredModel && (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  title={copy.clearModelTitle}
                  aria-label={copy.clearModelTitle}
                  onClick={() => void runAction('forget')}
                  className={cn(
                    'inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors',
                    'hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50',
                  )}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        </QuickActions>
      )}

      {connection.kind === 'not-gemini' && (
        <section className="flex items-center justify-between gap-3 rounded-xl border bg-card px-3 py-2.5 shadow-[0_1px_2px_rgb(16_24_33/0.04)]">
          <div className="min-w-0">
            <p className="text-[12px] font-semibold leading-snug text-foreground">
              {copy.notGeminiTitle}
            </p>
            <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
              {copy.notGeminiDesc}
            </p>
          </div>
          <button
            type="button"
            onClick={openGemini}
            className={cn(
              'inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-primary px-2.5 text-[12px] font-medium text-primary-foreground transition-opacity',
              'hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            )}
          >
            <span>{copy.openGemini}</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </button>
        </section>
      )}

      {connection.kind === 'error' && (
        <section className="flex items-start justify-between gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5">
          <div className="flex min-w-0 items-start gap-2">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <div className="min-w-0">
              <p className="text-[12px] font-medium leading-snug">{copy.connectionErrorTitle}</p>
              <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                {connection.error}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void retryConnect()}
            className={cn(
              'inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md border bg-card px-2 text-[11px] font-medium transition-colors',
              'hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            )}
          >
            <RefreshCw className="h-3 w-3" />
            <span>{copy.retry}</span>
          </button>
        </section>
      )}

      {/* Reading Typography */}
      <ReadingCard
        lang={lang}
        values={reading}
        onChange={setReadingSetting}
        onPreset={applyReadingPreset}
        onReset={resetReading}
      />

      <FeatureCard
        lang={lang}
        rows={featureKeys}
        idPrefix="feature-"
        checked={(key) => features[key]}
        onChange={setFeature}
      />

      {/* Low-frequency Danger Action (Gemini tab only) */}
      {connection.kind === 'connected' && (
        <button
          type="button"
          disabled={busyAction !== null}
          onClick={() => void runAction('batch')}
          className={cn(
            'group flex h-8 w-full cursor-pointer items-center justify-between rounded-lg px-2.5 text-[12px] text-muted-foreground transition-colors',
            'hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50',
          )}
        >
          <span className="flex items-center gap-2">
            <Trash2 className="h-3.5 w-3.5 transition-colors group-hover:text-destructive" />
            <span>{copy.batchDelete}</span>
          </span>
          <ChevronRight className="h-3.5 w-3.5 opacity-60 transition-transform group-hover:translate-x-0.5" />
        </button>
      )}

      {/* Reactive Transient Status Notice */}
      {notice && (
        <output
          role="status"
          className={cn(
            'rounded-lg px-3 py-2 text-[12px] leading-snug',
            notice.tone === 'error'
              ? 'border border-destructive/25 bg-destructive/10 text-destructive'
              : 'border bg-card text-foreground/90',
          )}
        >
          {formatNotice(notice, lang)}
        </output>
      )}
    </PopupFrame>
  );
}
