export const featureDefaults = {
  dagUsage: true,
  dagOutline: true,
  dagTime: false,
  dagFormula: true,
  dagMermaid: true,
  dagNotify: false,
} as const;

export type FeatureKey = keyof typeof featureDefaults;

export const featureKeys = Object.keys(featureDefaults) as FeatureKey[];

export function resolveFeatureFlag(key: FeatureKey, stored: unknown): boolean {
  return typeof stored === 'boolean' ? stored : featureDefaults[key];
}
