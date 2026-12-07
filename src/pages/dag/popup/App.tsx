import {
  AlertCircle,
  Bell,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  FolderPlus,
  Gauge,
  GitBranch,
  Globe,
  ListTree,
  RefreshCw,
  Sigma,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { ComponentType } from 'react';
import type { FeatureKey } from '../feature-flags';
import { DaGWordmark } from './BrandIcon';
import { formatNotice, getCopy, type LangPref } from './i18n';
import { ReadingCard } from './ReadingCard';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  Switch,
  cn,
} from './ui';
import { usePopupState } from './usePopupState';

const FEATURE_ROWS: { key: FeatureKey; icon: ComponentType<{ className?: string }> }[] = [
  { key: 'dagUsage', icon: Gauge },
  { key: 'dagOutline', icon: ListTree },
  { key: 'dagTime', icon: Clock },
  { key: 'dagFormula', icon: Sigma },
  { key: 'dagMermaid', icon: GitBranch },
  { key: 'dagNotify', icon: Bell },
];

function getVersionLabel(): string {
  const version = globalThis.chrome?.runtime?.getManifest?.()?.version;
  if (!version) return '';
  return import.meta.env.DEV ? `v${version} dev` : `v${version}`;
}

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
  const versionLabel = getVersionLabel();

  const langButtonText = langPref === 'zh-CN' ? '中文' : langPref === 'en' ? 'EN' : 'Auto';

  return (
    <div className="flex w-[360px] flex-col gap-2.5 bg-background p-3.5 text-foreground">
      {/* Header */}
      <header className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="sr-only">DaG</h1>
          <DaGWordmark className="h-[30px] w-auto shrink-0 rounded-[7px] ring-1 ring-black/10 dark:ring-white/10" />
          {versionLabel && (
            <span className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-[10px] font-medium leading-none text-muted-foreground">
              {versionLabel}
            </span>
          )}
        </div>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={copy.language}
              title={copy.language}
              className={cn(
                'inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border bg-card px-2 text-[11px] font-medium text-foreground/90 transition-colors',
                'hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              )}
            >
              <Globe className="h-3.5 w-3.5 text-muted-foreground" />
              <span>{langButtonText}</span>
              <ChevronDown className="h-3 w-3 text-muted-foreground" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuRadioGroup
              value={langPref}
              onValueChange={(value) => void setLanguage(value as LangPref)}
            >
              <DropdownMenuRadioItem value="auto">Auto</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="en">English</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="zh-CN">简体中文</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      {/* Context-aware Action Area */}
      {connection.kind === 'connected' && (
        <section
          aria-label={copy.quickActionsAria}
          className="rounded-xl border bg-card p-2.5 shadow-[0_1px_2px_rgb(16_24_33/0.04)]"
        >
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void runAction('move')}
              className={cn(
                'inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-lg border bg-secondary/60 px-2.5 text-[12px] font-medium text-secondary-foreground transition-colors',
                'hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50',
              )}
            >
              <FolderPlus className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate">{copy.addToFolder}</span>
            </button>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void runAction('export')}
              className={cn(
                'inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-lg border bg-secondary/60 px-2.5 text-[12px] font-medium text-secondary-foreground transition-colors',
                'hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50',
              )}
            >
              <Download className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate">{copy.exportContent}</span>
            </button>
          </div>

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
        </section>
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

      {/* Features & Alerts */}
      <section
        aria-labelledby="features-heading"
        className="rounded-xl border bg-card px-3 py-2.5 shadow-[0_1px_2px_rgb(16_24_33/0.04)]"
      >
        <h2 id="features-heading" className="mb-1 text-[12px] font-semibold tracking-tight">
          {copy.featuresHeading}
        </h2>
        <div className="divide-y divide-border/70">
          {FEATURE_ROWS.map(({ key, icon: Icon }) => {
            const item = copy.features[key];
            const switchId = `feature-${key}`;
            return (
              <div
                key={key}
                title={item.hint}
                className="flex h-[34px] items-center justify-between gap-3"
              >
                <label
                  htmlFor={switchId}
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-[12.5px] text-foreground/95 select-none"
                >
                  <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate">{item.label}</span>
                </label>
                <Switch
                  id={switchId}
                  checked={features[key]}
                  onCheckedChange={(checked) => void setFeature(key, checked)}
                />
              </div>
            );
          })}
        </div>
      </section>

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
    </div>
  );
}
