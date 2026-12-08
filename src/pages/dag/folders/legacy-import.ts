import { emptyFolders, exchange, type FolderChange } from '../folders';
import type { FolderData } from '../folder-types';
import { uiText } from '../locale';
import { notice } from '../ui';

const LEGACY_IMPORTED_FLAG = 'dagVoyagerFoldersImported';

export function readLegacyPageFolders(): FolderData[] {
  const found: FolderData[] = [];
  const seenKeys = new Set<string>();
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || seenKeys.has(k)) continue;
      if (!/^gvFolderData(?::acct:[a-z0-9]+)?$/.test(k)) continue;
      seenKeys.add(k);
      const raw = localStorage.getItem(k);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.folders) && parsed.folders.length) found.push(parsed);
    }
    if (!found.length) {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || !/^gvBackup_folders/.test(k)) continue;
        const raw = localStorage.getItem(k);
        if (!raw) continue;
        const env = JSON.parse(raw);
        const data = env?.data;
        if (data && Array.isArray(data.folders) && data.folders.length) found.push(data);
      }
    }
  } catch {
    /* Ignore unreadable localStorage entries. */
  }
  return found.length ? found : ([] as ReturnType<typeof emptyFolders>[]);
}

export async function importLegacyFoldersFromPage(
  sources: FolderData[],
  scopeContextId: string,
  mutate: (change: FolderChange, id: string) => Promise<void>,
): Promise<void> {
  for (const data of sources) {
    await mutate({ type: 'merge', payload: exchange(data) }, scopeContextId);
  }
  await chrome.storage.local.set({ [LEGACY_IMPORTED_FLAG]: true });
}

export function createAutoLegacyImporter(opts: {
  getState: () => FolderData;
  isCurrent: (id: string) => boolean;
  mutate: (change: FolderChange, id: string) => Promise<void>;
}) {
  let checked = false;
  return async function tryAutoImport(id: string) {
    if (checked || opts.getState().folders.length > 0) return;
    checked = true;
    const stored = await chrome.storage.local.get(LEGACY_IMPORTED_FLAG);
    if (stored[LEGACY_IMPORTED_FLAG] || !opts.isCurrent(id)) return;
    const sources = readLegacyPageFolders();
    if (!sources.length) return;
    await importLegacyFoldersFromPage(sources, id, opts.mutate);
    const total = opts.getState().folders.length;
    if (total) {
      notice(uiText(`Imported existing folders: ${total}`, `已导入本地旧文件夹 ${total} 个`));
    }
  };
}
