import { uiText } from './locale';
import type { FolderData, ConversationReference, Folder } from './folder-types';
import { conversationKeys, isSameConversation } from './identity';
import { cutFolderCycles, findCycleRoots } from './tree';

export type FolderDropPosition = 'before' | 'after' | 'inside';

export type FolderChange =
  | { type: 'create'; id: string; name: string; parent: string | null }
  | { type: 'rename'; id: string; name: string }
  | { type: 'reorder'; id: string; target: string; position: FolderDropPosition }
  | { type: 'expand'; id: string; value: boolean }
  | { type: 'delete'; id: string }
  | { type: 'place'; folder: string | null; ref: ConversationReference }
  | { type: 'titles'; titles: Record<string, string> }
  | { type: 'merge'; payload: unknown };

export const FOLDER_EXPORT_FORMAT = 'dag.folders.v1';
const ACCEPTED_IMPORT_FORMATS = new Set([FOLDER_EXPORT_FORMAT, 'gemini-voyager.folders.v1']);

export const emptyFolders = (): FolderData => ({ folders: [], folderContents: {} });

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function ownId(value: unknown): value is string {
  return typeof value === 'string' && !!value && !(value in Object.prototype);
}

export function decodeFolders(input: unknown): FolderData {
  const data = typeof input === 'string' ? JSON.parse(input) : input;
  if (!record(data) || !Array.isArray(data.folders) || !record(data.folderContents))
    throw new Error(uiText('Invalid folder data format', '文件夹数据格式错误'));
  const ids = new Set<string>();
  for (const f of data.folders) {
    if (!record(f) || !ownId(f.id) || typeof f.name !== 'string' || ids.has(f.id))
      throw new Error(uiText('Invalid folder name or ID', '文件夹名称或标识无效'));
    ids.add(f.id);
  }
  const buckets: Record<string, ConversationReference[]> = {};
  for (const [id, value] of Object.entries(data.folderContents)) {
    if (!ownId(id)) throw new Error(uiText('Invalid folder ID', '无效的文件夹标识'));
    if (!value && ids.has(id)) {
      buckets[id] = [];
      continue;
    }
    if (
      !Array.isArray(value) ||
      !value.every((c) => record(c) && typeof c.conversationId === 'string' && !!c.conversationId)
    )
      throw new Error(uiText('Invalid chat data format', '对话数据格式错误'));
    buckets[id] = value;
  }
  return { ...data, folders: data.folders, folderContents: buckets };
}

export function exchange(data: FolderData) {
  return {
    format: FOLDER_EXPORT_FORMAT,
    version: '1.0.0',
    exportedAt: new Date().toISOString(),
    data,
  };
}

export function importFolders(input: unknown): FolderData {
  if (
    !record(input) ||
    typeof input.format !== 'string' ||
    !ACCEPTED_IMPORT_FORMATS.has(input.format) ||
    (input.platform && input.platform !== 'gemini')
  )
    throw new Error(uiText('Select a Gemini folder backup', '请选择 Gemini 文件夹备份'));
  if (input.version !== undefined) {
    const match =
      typeof input.version === 'string' && /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(input.version);
    const minMinor = input.format === FOLDER_EXPORT_FORMAT ? 0 : 7;
    if (!match || (+match[1] === 0 && +match[2] < minMinor))
      throw new Error(uiText('Unsupported folder format version', '不支持这个文件夹格式版本'));
  }
  const data = decodeFolders(input.data);
  return { ...data, folders: cutFolderCycles(data.folders) };
}

export function sameSortGroup(a: Folder, b: Folder) {
  return (a.parentId ?? null) === (b.parentId ?? null) && !!a.pinned === !!b.pinned;
}

/**
 * Checks whether `sourceId` can be moved relative to `targetId` (`before`, `after`, or `inside`)
 * without introducing a parent cycle or crossing incompatible sibling pin groups.
 */
export function canMoveFolder(
  folders: readonly Folder[],
  sourceId: string,
  targetId: string,
  position: FolderDropPosition,
): boolean {
  if (sourceId === targetId) return false;
  const byId = new Map(folders.map((f) => [f.id, f]));
  const source = byId.get(sourceId);
  const target = byId.get(targetId);
  if (!source || !target) return false;

  const nextParentId = position === 'inside' ? target.id : (target.parentId ?? null);
  const visited = new Set<string>();
  let cursor: string | null = nextParentId;
  while (cursor) {
    if (cursor === source.id) return false;
    if (visited.has(cursor)) break;
    visited.add(cursor);
    cursor = byId.get(cursor)?.parentId ?? null;
  }

  if (
    position !== 'inside' &&
    (source.parentId ?? null) === nextParentId &&
    !!source.pinned !== !!target.pinned
  ) {
    return false;
  }
  return true;
}

function compareFolders(a: Folder, b: Folder) {
  return (
    Number(!!b.pinned) - Number(!!a.pinned) ||
    (a.sortIndex ?? Infinity) - (b.sortIndex ?? Infinity) ||
    a.name.localeCompare(b.name)
  );
}

function recordSupersededTitle(
  existing: unknown,
  oldTitle: string | undefined,
  newTitle: string,
): string[] | undefined {
  const next = (Array.isArray(existing) ? existing : []).filter(
    (t): t is string => typeof t === 'string' && !!t && t !== newTitle && t !== oldTitle,
  );
  if (oldTitle && oldTitle !== newTitle) next.push(oldTitle);
  return next.length ? next.slice(-4) : undefined;
}

export function applyFolderChange(
  previous: FolderData,
  change: FolderChange,
  now = Date.now(),
): FolderData {
  const data = structuredClone(previous);
  const find = (id: string) => {
    const f = data.folders.find((f) => f.id === id);
    if (!f)
      throw new Error(
        uiText(
          'This folder was moved or deleted. Select a folder again.',
          '文件夹已移动或删除，请重新选择',
        ),
      );
    return f;
  };
  const name = (value: string) => {
    if (!value.trim()) throw new Error(uiText('Enter a folder name', '请输入文件夹名称'));
    return value.trim();
  };
  switch (change.type) {
    case 'create':
      if (change.parent) find(change.parent);
      if (!ownId(change.id)) throw new Error(uiText('Invalid folder ID', '无效的文件夹标识'));
      if (!data.folders.some((f) => f.id === change.id)) {
        data.folders.push({
          id: change.id,
          name: name(change.name),
          parentId: change.parent,
          isExpanded: true,
          createdAt: now,
          updatedAt: now,
        });
        data.folderContents[change.id] = [];
      }
      break;
    case 'rename': {
      const f = find(change.id);
      f.name = name(change.name);
      f.updatedAt = now;
      break;
    }
    case 'reorder': {
      const source = find(change.id);
      const target = find(change.target);
      if (source === target) break;
      if (!canMoveFolder(data.folders, source.id, target.id, change.position))
        throw new Error(
          uiText(
            'Cannot move a folder into itself or an incompatible group',
            '不能将文件夹移入自身子级或不兼容分组',
          ),
        );
      if (change.position === 'inside') {
        if (source.parentId !== target.id) {
          source.parentId = target.id;
          source.updatedAt = now;
        }
        if (source.pinned) {
          source.pinned = false;
          source.updatedAt = now;
        }
        if (target.isExpanded === false) {
          target.isExpanded = true;
          target.updatedAt = now;
        }
        const children = data.folders
          .filter((f) => f !== source && (f.parentId ?? null) === target.id && !f.pinned)
          .sort(compareFolders);
        children.push(source);
        children.forEach((folder, index) => {
          if (folder.sortIndex !== index) {
            folder.sortIndex = index;
            folder.updatedAt = now;
          }
        });
        break;
      }
      const nextParent = target.parentId ?? null;
      if ((source.parentId ?? null) !== nextParent || !!source.pinned !== !!target.pinned) {
        source.parentId = nextParent;
        if (target.pinned) source.pinned = true;
        else delete source.pinned;
        source.updatedAt = now;
      }
      const siblings = data.folders
        .filter((f) => f !== source && sameSortGroup(f, target))
        .sort(compareFolders);
      siblings.splice(siblings.indexOf(target) + Number(change.position === 'after'), 0, source);
      siblings.forEach((folder, index) => {
        if (folder.sortIndex !== index) {
          folder.sortIndex = index;
          folder.updatedAt = now;
        }
      });
      break;
    }
    case 'expand':
      find(change.id).isExpanded = change.value;
      break;
    case 'delete': {
      const f = find(change.id);
      data.folders = data.folders.filter((item) => item !== f);
      for (const child of data.folders)
        if (child.parentId === f.id) child.parentId = f.parentId === f.id ? null : f.parentId;
      delete data.folderContents[f.id];
      break;
    }
    case 'place': {
      if (change.folder) find(change.folder);
      const keys = conversationKeys(change.ref);
      const matches = (ref: ConversationReference) =>
        keys.some((key) => isSameConversation(key, ref));
      let prior: ConversationReference | undefined;
      for (const [id, refs] of Object.entries(data.folderContents)) {
        prior ??= refs.find(matches);
        data.folderContents[id] = refs.filter((c) => !matches(c));
      }
      if (change.folder) {
        const nextTitle = prior?.customTitle
          ? prior.title
          : change.ref.title || prior?.title || uiText('Chat', '对话');
        const placed: ConversationReference = {
          ...change.ref,
          ...prior,
          url: change.ref.url || prior?.url || '',
          title: nextTitle,
        };
        if (prior?.customTitle) {
          delete placed.provisionalTitle;
        } else {
          if (change.ref.title) {
            if (change.ref.provisionalTitle) placed.provisionalTitle = true;
            else delete placed.provisionalTitle;
          }
          const superseded = recordSupersededTitle(
            prior?.supersededTitles ?? change.ref.supersededTitles,
            prior?.title,
            nextTitle,
          );
          if (superseded) placed.supersededTitles = superseded;
          else delete placed.supersededTitles;
        }
        (data.folderContents[change.folder] ??= []).unshift(placed);
      }
      break;
    }
    case 'titles': {
      for (const refs of Object.values(data.folderContents)) {
        for (const ref of refs) {
          if (ref.customTitle) continue;
          let nextTitle = '';
          for (const key of conversationKeys(ref)) {
            const candidate = Object.hasOwn(change.titles, key) ? change.titles[key]?.trim() : '';
            if (candidate) {
              nextTitle = candidate;
              break;
            }
          }
          if (nextTitle && (nextTitle !== ref.title || ref.provisionalTitle)) {
            const superseded = recordSupersededTitle(ref.supersededTitles, ref.title, nextTitle);
            if (superseded) ref.supersededTitles = superseded;
            else delete ref.supersededTitles;
            ref.title = nextTitle;
            delete ref.provisionalTitle;
            ref.updatedAt = now;
          }
        }
      }
      break;
    }
    case 'merge': {
      const incoming = importFolders(change.payload),
        ids = new Set(data.folders.map((f) => f.id));
      for (const f of incoming.folders) if (!ids.has(f.id)) data.folders.push(f);
      const seen = new Set(Object.values(data.folderContents).flat().flatMap(conversationKeys));
      for (const [id, refs] of Object.entries(incoming.folderContents)) {
        const bucket = (data.folderContents[id] ??= []);
        for (const ref of refs) {
          const keys = conversationKeys(ref);
          if (keys.some((key) => seen.has(key))) continue;
          bucket.push(ref);
          keys.forEach((key) => seen.add(key));
        }
      }
      data.folders = cutFolderCycles(data.folders);
      break;
    }
  }
  return data;
}

export function folderTree(data: FolderData): { folder: Folder; depth: number }[] {
  const ids = new Set(data.folders.map((f) => f.id)),
    cycles = findCycleRoots(data.folders);
  const children = new Map<string | null, Folder[]>();
  for (const f of data.folders) {
    const p = f.parentId && ids.has(f.parentId) && !cycles.has(f.id) ? f.parentId : null;
    if (!children.has(p)) children.set(p, []);
    children.get(p)!.push(f);
  }
  const sorted = (parent: string | null) => (children.get(parent) ?? []).sort(compareFolders);
  const pending = sorted(null)
      .reverse()
      .map((folder) => ({ folder, depth: 0 })),
    out = [];
  while (pending.length) {
    const row = pending.pop()!;
    out.push(row);
    if (row.folder.isExpanded !== false)
      pending.push(
        ...sorted(row.folder.id)
          .reverse()
          .map((folder) => ({ folder, depth: row.depth + 1 })),
      );
  }
  return out;
}
