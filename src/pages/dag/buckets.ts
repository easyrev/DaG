import { uiText } from './locale';
import {
  applyFolderChange,
  decodeFolders,
  emptyFolders,
  exchange,
  type FolderChange,
} from './folders';
import type { FolderData } from './folder-types';

let migratedAccountBuckets = false;

export async function migrateAccountFolders() {
  if (migratedAccountBuckets) return;
  const local = chrome.storage.local;
  const existing = (await local.get('dagFolderData')).dagFolderData;
  try {
    const decoded = decodeFolders(existing);
    if (decoded.folders.length > 0) {
      migratedAccountBuckets = true;
      return;
    }
  } catch {
    /* Primary bucket is absent or unreadable; check legacy per-account buckets. */
  }
  const all = await local.get(null);
  let merged = emptyFolders();
  let imported = false;
  for (const [k, raw] of Object.entries(all)) {
    if (!/^dagFolderData:acct:[a-z0-9]+$/.test(k)) continue;
    try {
      const data = decodeFolders(raw);
      if (!data.folders.length) continue;
      merged = applyFolderChange(merged, { type: 'merge', payload: exchange(data) });
      imported = true;
    } catch {
      /* Ignore unreadable legacy account entries. */
    }
  }
  if (imported) await local.set({ dagFolderData: merged });
  migratedAccountBuckets = true;
}

export function resetMigrationStateForTest() {
  migratedAccountBuckets = false;
}

const SLOTS = ['primary', 'emergency', 'beforeUnload'] as const;

export function bucketKeys(key: string) {
  if (!/^dagFolderData(?::acct:[a-z0-9]+)?$/.test(key))
    throw new Error(uiText('Invalid folder storage location', '无效的文件夹存储位置'));
  const namespace = 'dag-folders' + key.slice('dagFolderData'.length);
  return [key, ...SLOTS.map((slot) => 'dagBackup_' + namespace + '_' + slot)];
}

export function legacyBackupKeys(key: string) {
  if (!/^dagFolderData(?::acct:[a-z0-9]+)?$/.test(key))
    throw new Error(uiText('Invalid folder storage location', '无效的文件夹存储位置'));
  const namespace = 'dag-folders' + key.slice('dagFolderData'.length);
  return SLOTS.map((slot) => 'gvBackup_' + namespace + '_' + slot);
}

export function mirrorBucketKeys(key: string) {
  return [...bucketKeys(key), ...legacyBackupKeys(key)];
}

export function recoverBucket(
  key: string,
  stored: Record<string, unknown>,
  mirror: Record<string, unknown>,
) {
  const keys = bucketKeys(key);
  const recoverySlots = [...keys.slice(1), ...legacyBackupKeys(key)];
  let found = false;
  for (const bag of [stored, mirror]) {
    if (bag[key] == null) continue;
    found = true;
    try {
      return decodeFolders(bag[key]);
    } catch {
      /* Try the same account's recovery slots. */
    }
  }
  const candidates: { time: number; data: FolderData }[] = [];
  for (const slot of recoverySlots)
    for (const bag of [stored, mirror]) {
      if (bag[slot] == null) continue;
      found = true;
      try {
        const envelope = typeof bag[slot] === 'string' ? JSON.parse(bag[slot]) : bag[slot];
        candidates.push({
          time: Number(envelope.metadata?.timestamp) || 0,
          data: decodeFolders(envelope.data),
        });
      } catch {
        /* A different slot can still be valid. */
      }
    }
  if (candidates.length) return candidates.sort((a, b) => b.time - a.time)[0].data;
  if (found)
    throw new Error(
      uiText(
        'Could not read the folders. The original data is still saved.',
        '文件夹数据无法读取，已保留原始数据',
      ),
    );
  return emptyFolders();
}

export type BucketRead = FolderData | { needsMirror: true };

function hasTitleDiff(a: FolderData, b: FolderData): boolean {
  for (const [id, refsA] of Object.entries(a.folderContents)) {
    const refsB = b.folderContents[id] ?? [];
    if (refsA.length !== refsB.length) return true;
    for (let i = 0; i < refsA.length; i++) {
      if (
        refsA[i]?.title !== refsB[i]?.title ||
        Boolean(refsA[i]?.provisionalTitle) !== Boolean(refsB[i]?.provisionalTitle)
      ) {
        return true;
      }
    }
  }
  return false;
}

export async function transactBucket(
  key: string,
  mirror: Record<string, unknown> | undefined,
  change?: FolderChange,
): Promise<BucketRead> {
  const keys = bucketKeys(key),
    allBackups = [...keys.slice(1), ...legacyBackupKeys(key)],
    local = chrome.storage.local,
    stored = await local.get(key);
  let current: FolderData,
    recovered = false;
  try {
    current = decodeFolders(stored[key]);
  } catch {
    if (!mirror) return { needsMirror: true };
    const backups = await local.get(allBackups);
    current = recoverBucket(key, { ...backups, ...stored }, mirror);
    recovered = [key, ...allBackups].some(
      (k) => stored[k] != null || backups[k] != null || mirror[k] != null,
    );
  }
  const next = change ? applyFolderChange(current, change) : current;
  const effectiveChange =
    Boolean(change) && (change?.type !== 'titles' || hasTitleDiff(current, next));
  if (effectiveChange || recovered) {
    const updates: Record<string, unknown> = { [key]: next };
    if (recovered && stored[key] != null) updates[key + ':original:' + Date.now()] = stored[key];
    if (effectiveChange)
      updates[keys[1]] = JSON.stringify({ data: current, metadata: { timestamp: Date.now() } });
    await local.set(updates);
  }
  return next;
}
