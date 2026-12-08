import type { Folder } from './folder-types';

export function isRootFolder(
  folder: Folder,
  knownIds: ReadonlySet<string> | ReadonlyMap<string, unknown>,
): boolean {
  return folder.parentId === null || !folder.parentId || !knownIds.has(folder.parentId);
}

export function findCycleRoots(list: readonly Folder[]): Set<string> {
  const byId = new Map<string, Folder>();
  for (const item of list) {
    if (!byId.has(item.id)) byId.set(item.id, item);
  }

  const childrenByParent = new Map<string, string[]>();
  const visited = new Set<string>();
  const queue: string[] = [];

  for (const item of byId.values()) {
    if (isRootFolder(item, byId)) {
      visited.add(item.id);
      queue.push(item.id);
    } else {
      const parent = item.parentId!;
      const group = childrenByParent.get(parent);
      if (group) group.push(item.id);
      else childrenByParent.set(parent, [item.id]);
    }
  }

  const drainQueue = () => {
    for (let idx = 0; idx < queue.length; idx++) {
      const subIds = childrenByParent.get(queue[idx]);
      if (!subIds) continue;
      for (const subId of subIds) {
        if (!visited.has(subId)) {
          visited.add(subId);
          queue.push(subId);
        }
      }
    }
    queue.length = 0;
  };

  drainQueue();

  const anchors = new Set<string>();
  for (const id of byId.keys()) {
    if (visited.has(id)) continue;
    anchors.add(id);
    visited.add(id);
    queue.push(id);
    drainQueue();
  }
  return anchors;
}

export function cutFolderCycles(list: Folder[]): Folder[] {
  const anchors = findCycleRoots(list);
  if (!anchors.size) return list;
  return list.map((item) => (anchors.has(item.id) ? { ...item, parentId: null } : item));
}
