import { uiText } from './locale';

export type ThinkingLevel = 'low' | 'medium' | 'high';

export interface Model {
  id: string;
  label: string;
  thinkingLevel?: ThinkingLevel;
  thinkingLabel?: string;
  triggerPrimary?: string;
  triggerBadge?: string;
}

export const THINKING_LEVELS: readonly ThinkingLevel[] = ['low', 'medium', 'high'];

export function defaultTierLabel(level: ThinkingLevel): string {
  if (level === 'low') return uiText('Low', '低');
  if (level === 'medium') return uiText('Medium', '中');
  return uiText('High', '高');
}

export function formatModelSummary(value: unknown): string | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Partial<Model>;
  const label = typeof candidate.label === 'string' ? candidate.label.trim() : '';
  if (!label) return null;
  const explicitTier =
    typeof candidate.thinkingLabel === 'string' ? candidate.thinkingLabel.trim() : '';
  const level =
    candidate.thinkingLevel && THINKING_LEVELS.includes(candidate.thinkingLevel)
      ? candidate.thinkingLevel
      : undefined;
  const tierText = explicitTier || (level ? defaultTierLabel(level) : '');
  return tierText ? `${label} · ${tierText}` : label;
}
