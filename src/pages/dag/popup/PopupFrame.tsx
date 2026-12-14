import {
  Bell,
  ChevronDown,
  Clock,
  Download,
  FolderPlus,
  Gauge,
  GitBranch,
  Globe,
  ListTree,
  Sigma,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { extensionApi } from '../../shared/sites';
import type { FeatureKey } from '../feature-flags';
import { DaGWordmark } from './BrandIcon';
import { getCopy, type LangPref, type UiLang } from './i18n';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  Switch,
  cn,
} from './ui';

function getVersionLabel(): string {
  const version = extensionApi().runtime?.getManifest?.()?.version;
  if (!version) return '';
  return import.meta.env.DEV ? `v${version} dev` : `v${version}`;
}

export function PopupFrame({
  lang,
  langPref,
  setLanguage,
  site,
  children,
}: {
  lang: UiLang;
  langPref: LangPref;
  setLanguage: (value: LangPref) => void;
  site?: string;
  children: ReactNode;
}) {
  const copy = getCopy(lang);
  const versionLabel = getVersionLabel();

  const langButtonText = langPref === 'zh-CN' ? '中文' : langPref === 'en' ? 'EN' : 'Auto';

  return (
    <main className="flex w-[360px] flex-col gap-2.5 bg-background p-3.5 text-foreground">
      <header className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <DaGWordmark className="h-[30px] w-auto shrink-0 rounded-[7px] ring-1 ring-black/10 dark:ring-white/10" />
          <h1 className={site ? 'text-xs font-medium text-muted-foreground' : 'sr-only'}>
            <span className="sr-only">DaG</span>
            {site && <span>· {site}</span>}
          </h1>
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

      {children}
    </main>
  );
}

export function QuickActions({
  lang,
  onMove,
  onExport,
  exportLabel,
  disabled,
  children,
}: {
  lang: UiLang;
  onMove?: () => void;
  onExport: () => void;
  exportLabel?: string;
  disabled: boolean;
  children?: ReactNode;
}) {
  const copy = getCopy(lang);
  return (
    <section
      aria-label={copy.quickActionsAria}
      className="rounded-xl border bg-card p-2.5 shadow-[0_1px_2px_rgb(16_24_33/0.04)]"
    >
      <div className={cn('grid gap-2', onMove && 'grid-cols-2')}>
        {onMove && (
          <button
            type="button"
            disabled={disabled}
            onClick={onMove}
            className={cn(
              'inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-lg border bg-secondary/60 px-2.5 text-[12px] font-medium text-secondary-foreground transition-colors',
              'hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-50',
            )}
          >
            <FolderPlus className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate">{copy.addToFolder}</span>
          </button>
        )}
        <button
          id="export"
          type="button"
          disabled={disabled}
          onClick={onExport}
          className={cn(
            'inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-lg border bg-secondary/60 px-2.5 text-[12px] font-medium text-secondary-foreground transition-colors',
            'hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-50',
          )}
        >
          <Download className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate">{exportLabel ?? copy.exportContent}</span>
        </button>
      </div>

      {children}
    </section>
  );
}

const icons = {
  dagUsage: Gauge,
  dagOutline: ListTree,
  dagTime: Clock,
  dagFormula: Sigma,
  dagMermaid: GitBranch,
  dagNotify: Bell,
};

export function FeatureCard({
  lang,
  rows,
  checked,
  onChange,
  idPrefix = '',
}: {
  lang: UiLang;
  rows: readonly FeatureKey[];
  checked: (key: FeatureKey) => boolean;
  onChange: (key: FeatureKey, checked: boolean) => void;
  idPrefix?: string;
}) {
  const copy = getCopy(lang);
  return (
    <section
      aria-labelledby="features-heading"
      className="rounded-xl border bg-card px-3 py-2.5 shadow-[0_1px_2px_rgb(16_24_33/0.04)]"
    >
      <h2 id="features-heading" className="mb-1 text-[12px] font-semibold tracking-tight">
        {copy.featuresHeading}
      </h2>
      <div className="divide-y divide-border/70">
        {rows.map((key) => {
          const Icon = icons[key];
          const item = copy.features[key];
          const switchId = idPrefix + key;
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
                checked={checked(key)}
                onCheckedChange={(checked) => onChange(key, checked)}
              />
            </div>
          );
        })}
      </div>
    </section>
  );
}
