import { uiText } from './locale';

export interface Draft {
  text: string;
  at: number;
  writer: string;
  selection?: [number, number];
}

interface DraftIndexEntry {
  at: number;
  empty: boolean;
}

type DraftIndex = Record<string, DraftIndexEntry>;

const MAX_NEW_DRAFTS = 24;
const TOMBSTONE_TTL_MS = 24 * 60 * 60 * 1000;

const indexKeyOf = (prefix: string) => prefix.slice(0, -':draft:new-'.length) + ':new-draft-index';

async function loadOrHydrateIndex(prefix: string): Promise<DraftIndex> {
  const idxKey = indexKeyOf(prefix);
  const direct = (await chrome.storage.local.get(idxKey))[idxKey] as DraftIndex | undefined;
  if (direct && typeof direct === 'object' && !Array.isArray(direct)) return { ...direct };

  const all = (await chrome.storage.local.get(null)) as Record<string, Draft | undefined>;
  const hydrated: DraftIndex = {};
  if (all && typeof all === 'object') {
    for (const [k, v] of Object.entries(all)) {
      if (!k.startsWith(prefix) || !v || typeof v !== 'object' || typeof v.at !== 'number')
        continue;
      hydrated[k] = { at: v.at, empty: !v.text };
    }
  }
  return hydrated;
}

export async function syncNewDraftIndex(activeKey: string, next: Draft) {
  const marker = activeKey.indexOf(':draft:new-');
  if (marker < 0) return;
  const prefix = activeKey.slice(0, marker + ':draft:new-'.length);
  const idxKey = indexKeyOf(prefix);
  const index = await loadOrHydrateIndex(prefix);
  index[activeKey] = { at: next.at, empty: !next.text };

  const stale: string[] = [];
  const active: [string, number][] = [];

  for (const [k, meta] of Object.entries(index)) {
    if (k === activeKey || !meta || typeof meta !== 'object') continue;
    if (meta.empty) {
      if (next.at - meta.at > TOMBSTONE_TTL_MS) stale.push(k);
    } else {
      active.push([k, meta.at]);
    }
  }

  active.sort((a, b) => b[1] - a[1]);
  const keepAllowance = next.text ? MAX_NEW_DRAFTS - 1 : MAX_NEW_DRAFTS;
  for (const [k] of active.slice(keepAllowance)) stale.push(k);

  for (const k of stale) delete index[k];
  await chrome.storage.local.set({ [idxKey]: index });
  if (stale.length && typeof chrome.storage.local.remove === 'function') {
    await chrome.storage.local.remove(stale);
  }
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
  if (key.includes(':draft:new-')) {
    await syncNewDraftIndex(key, next).catch(() => {});
  }
  return true;
}

export const recoveryKey = (account: string) => account + ':unconfirmed-drafts';
