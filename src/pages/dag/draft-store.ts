import { uiText } from './locale';
export interface Draft {
  text: string;
  at: number;
  writer: string;
  selection?: [number, number];
}
const MAX_NEW_DRAFTS = 24;
const TOMBSTONE_TTL_MS = 24 * 60 * 60 * 1000;
async function pruneNewDrafts(activeKey: string, now: number) {
  if (typeof chrome.storage.local.remove !== 'function') return;
  const marker = activeKey.indexOf(':draft:new-');
  if (marker < 0) return;
  const prefix = activeKey.slice(0, marker + ':draft:new-'.length);
  const all = (await chrome.storage.local.get(null)) as Record<string, Draft | undefined>;
  if (!all || typeof all !== 'object') return;
  const stale: string[] = [];
  const active: [string, number][] = [];
  for (const [k, v] of Object.entries(all)) {
    if (k === activeKey || !k.startsWith(prefix) || !v || typeof v !== 'object') continue;
    if (!v.text) {
      if (now - v.at > TOMBSTONE_TTL_MS) stale.push(k);
    } else {
      active.push([k, v.at]);
    }
  }
  active.sort((a, b) => b[1] - a[1]);
  for (const [k] of active.slice(MAX_NEW_DRAFTS - 1)) stale.push(k);
  if (stale.length) await chrome.storage.local.remove(stale);
}
export async function storeDraft(key: string, next: Draft, expected?: Draft) {
  if (!/^dag:acct:[a-z0-9]+:draft:[\w-]+$/.test(key))
    throw new Error(uiText('Could not identify the draft location', '无法识别草稿位置'));
  return navigator.locks.request(key.split(':draft:')[0] + ':draft', () =>
    saveDraft(key, next, expected),
  );
}
export async function saveDraft(key: string, next: Draft, expected?: Draft) {
  const old = (await chrome.storage.local.get(key))[key] as Draft | undefined;
  if (expected && (old?.at !== expected.at || old?.writer !== expected.writer)) return false;
  if (old && old.at > next.at) return false;
  // Keep the revision of a cleared draft so an older tab cannot resurrect it.
  await chrome.storage.local.set({ [key]: next });
  if (key.includes(':draft:new-') && next.text && !old?.text)
    await pruneNewDrafts(key, next.at).catch(() => {});
  return true;
}

export const recoveryKey = (account: string) => account + ':unconfirmed-drafts';
