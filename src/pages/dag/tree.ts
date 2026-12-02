import type { Folder } from './folder-types';
export function isRootFolder(folder: Folder, folderIds: { has: (id: string) => boolean }): boolean {
  return !folder.parentId || !folderIds.has(folder.parentId);
}

/**
 * The folders that stand in as roots because a cycle of stored parents keeps
 * every real root from reaching them: the first of each such group in stored
 * order. A repeated id counts by its first record. The tree shows each one at
 * the root with the rest of its group under it as stored, and removal cuts the
 * cycle at the same folder. Imports cut cycles without losing buckets; stored
 * parents stay untouched, including cycles from Drive merges or older data.
 */
export function findCycleRoots(folders: readonly Folder[]): Set<string> {
  const unique = new Map<string, Folder>();
  for (const folder of folders) if (!unique.has(folder.id)) unique.set(folder.id, folder);
  const kidsOf = new Map<string, string[]>();
  const reached = new Set<string>();
  const pending: string[] = [];
  for (const folder of unique.values()) {
    if (isRootFolder(folder, unique)) {
      reached.add(folder.id);
      pending.push(folder.id);
      continue;
    }
    const kids = kidsOf.get(folder.parentId as string) ?? [];
    kids.push(folder.id);
    kidsOf.set(folder.parentId as string, kids);
  }
  const reachFromPending = () => {
    while (pending.length > 0) {
      for (const kid of kidsOf.get(pending.pop()!) ?? []) {
        if (reached.has(kid)) continue;
        reached.add(kid);
        pending.push(kid);
      }
    }
  };
  reachFromPending();
  const cycleRoots = new Set<string>();
  for (const id of unique.keys()) {
    if (reached.has(id)) continue;
    cycleRoots.add(id);
    reached.add(id);
    pending.push(id);
    reachFromPending();
  }
  return cycleRoots;
}

/**
 * Moves the folder `findCycleRoots` picks to cut each parent cycle to the root,
 * where the tree already shows it, so an imported file keeps every folder and
 * bucket and stores no cycle. Returns `folders` itself when there is none.
 */
export function cutFolderCycles(folders: Folder[]): Folder[] {
  const cycleRoots = findCycleRoots(folders);
  if (cycleRoots.size === 0) return folders;
  return folders.map((folder) =>
    cycleRoots.has(folder.id) ? { ...folder, parentId: null } : folder,
  );
}
