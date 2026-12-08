import { describe, it, expect, vi, afterEach } from 'vitest';
import { accountEmail, scopes, hashString } from '../src/pages/dag/account';
import {
  FOLDER_EXPORT_FORMAT,
  applyFolderChange,
  decodeFolders,
  emptyFolders,
  exchange,
  folderTree,
  importFolders,
} from '../src/pages/dag/folders';
import {
  recoverBucket,
  bucketKeys,
  transactBucket,
  migrateAccountFolders,
  resetMigrationStateForTest,
} from '../src/pages/dag/buckets';
import type { FolderData } from '../src/pages/dag/folder-types';

const ref = {
  conversationId: 'c_synthetic',
  url: '/u/2/app/abcdef',
  title: '自定标题',
  customTitle: true,
  addedAt: 100,
};

const prior: FolderData = {
  folders: [
    {
      id: 'p',
      parentId: null,
      name: '归档',
      createdAt: 1,
      updatedAt: 2,
      isExpanded: true,
    },
    { id: 'c', parentId: 'p', name: '资料', createdAt: 1, updatedAt: 2, isExpanded: true },
  ],
  folderContents: { p: [ref], c: [] },
};

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe('folder data and legacy compatibility', () => {
  it('round-trips nested folders in dag.folders.v1 format and accepts legacy backup JSON', () => {
    const data = {
      ...prior,
      folderContents: { ...prior.folderContents, p: [{ ...ref, future: '字段' }] },
    };
    const payload = exchange(decodeFolders(JSON.stringify(data)));
    expect(payload.format).toBe(FOLDER_EXPORT_FORMAT);
    expect(payload.version).toBe('1.0.0');
    const merged = applyFolderChange(emptyFolders(), { type: 'merge', payload });
    expect(merged).toEqual(data);
    expect(applyFolderChange(merged, { type: 'merge', payload })).toEqual(data);

    // One-way import compatibility with legacy external backups.
    const legacyPayload = {
      format: 'gemini-voyager.folders.v1',
      version: '2.3.7',
      exportedAt: '2026-12-01T00:00:00.000Z',
      data,
    };
    expect(importFolders(legacyPayload)).toEqual(data);
    expect(() => importFolders({ ...legacyPayload, version: '0.1.0' })).toThrow();
  });

  it('moves both route aliases into one folder and retains a custom title', () => {
    const placed = applyFolderChange(prior, {
      type: 'place',
      folder: 'c',
      ref: { ...ref, conversationId: 'abcdef', title: '网页标题' },
    });
    expect(placed.folderContents.p).toEqual([]);
    expect(placed.folderContents.c[0].title).toBe('自定标题');
    expect(prior.folderContents.p).toEqual([ref]);
    const removed = applyFolderChange(placed, { type: 'delete', id: 'p' });
    expect(removed.folders[0].parentId).toBeNull();
    expect(removed.folderContents.c).toHaveLength(1);
  });

  it('handles legacy cycles and rejects unsupported or unsafe imports', () => {
    const cycle = {
      ...prior,
      folders: prior.folders.map((f, i) => ({ ...f, parentId: i ? 'p' : 'c' })),
    };
    expect(folderTree(cycle)).toHaveLength(2);
    expect(importFolders(exchange(cycle)).folders.some((f) => f.parentId === null)).toBe(true);
    for (const data of [
      JSON.parse('{"folders":[],"folderContents":{"__proto__":[]}}'),
      { folders: [prior.folders[0], prior.folders[0]], folderContents: {} },
      { folders: [], folderContents: { p: [null] } },
    ])
      expect(() => importFolders({ ...exchange(prior), data })).toThrow();
    expect(() => importFolders({ ...exchange(prior), platform: 'chatgpt' })).toThrow();
    expect(() => importFolders({ ...exchange(prior), format: 'unknown.v1' })).toThrow();
  });

  it('recovers from dagBackup_ and legacy gvBackup_ slots while isolating accounts', async () => {
    const key = 'dagFolderData:acct:abc',
      [, slot, emergency] = bucketKeys(key),
      other = 'dagFolderData:acct:def';
    expect(slot.startsWith('dagBackup_')).toBe(true);
    const stored: Record<string, unknown> = {
      [key]: 'bad',
      [slot]: JSON.stringify({ data: emptyFolders(), metadata: { timestamp: 1 } }),
      [emergency]: JSON.stringify({ data: prior, metadata: { timestamp: 2 } }),
      [other]: emptyFolders(),
    };
    expect(recoverBucket(key, stored, {})).toEqual(prior);
    expect(
      recoverBucket(
        key,
        {
          [key]: 'bad',
          'gvBackup_dag-folders:acct:abc_primary': JSON.stringify({
            data: prior,
            metadata: { timestamp: 5 },
          }),
        },
        {},
      ),
    ).toEqual(prior);
    expect(recoverBucket('dagFolderData', stored, {})).toEqual(emptyFolders());
    const local = {
      get: async () => stored,
      set: vi.fn(async (v: object) => {
        Object.assign(stored, v);
      }),
    };
    vi.stubGlobal('chrome', { storage: { local } });
    const repaired = await transactBucket(key, {}, { type: 'rename', id: 'c', name: '更新' });
    expect('folders' in repaired && repaired.folders[1].name).toBe('更新');
    expect(
      Object.keys(stored).some((k) => k.startsWith(key + ':original:') && stored[k] === 'bad'),
    ).toBe(true);
    expect(() => recoverBucket(key, { [key]: 'bad' }, {})).toThrow();
    expect(stored[other]).toEqual(emptyFolders());
  });

  it('asks for page mirrors only after missing the primary and never drops a newer concurrent write', async () => {
    const key = 'dagFolderData';
    let stored: Record<string, unknown> = {};
    const local = {
      get: vi.fn(async () => stored),
      set: vi.fn(async (v: object) => {
        stored = { ...stored, ...v };
      }),
    };
    vi.stubGlobal('chrome', { storage: { local } });
    expect(await transactBucket(key, undefined)).toEqual({ needsMirror: true });
    expect(local.set).not.toHaveBeenCalled();
    stored = { [key]: prior };
    expect(await transactBucket(key, { [key]: JSON.stringify(emptyFolders()) })).toEqual(prior);
    expect(local.get).toHaveBeenLastCalledWith(key);
    stored = {};
    expect(await transactBucket(key, { [key]: JSON.stringify(prior) })).toEqual(prior);
    expect(stored[key]).toEqual(prior);
  });

  it('keeps an existing primary over stale mirrors, even when the primary is empty', () => {
    expect(
      recoverBucket(
        'dagFolderData',
        { dagFolderData: emptyFolders() },
        { dagFolderData: JSON.stringify(prior) },
      ),
    ).toEqual(emptyFolders());
  });

  it('keys scope by the account control, never an address in a reply, and fences a reused route', () => {
    document.body.innerHTML =
      '<model-response><button aria-label="reply stranger@example.org"></button></model-response><a href="https://accounts.google.com/x" aria-label="Google account (One@example.org)"></a>';
    expect(accountEmail(document)).toBe('one@example.org');
    const mail = 'one@example.org',
      hash = hashString(mail),
      map = { profiles: { 'route:2': { emailHash: hash } }, routeAliases: { '2': 'route:2' } };
    expect(scopes('/u/2/app', mail, map, true).folder).toBe(
      'dagFolderData:acct:' + hashString('route:2'),
    );
    expect(scopes('/u/2/app', 'other@example.org', map, true).folder).not.toBe(
      scopes('/u/2/app', mail, map, true).folder,
    );
    expect(scopes('/u/2/app', null, map, true).folder).toBeNull();
    expect(scopes('/app', mail, {}, false).folder).toBe('dagFolderData');
  });

  it('migrates legacy per-account folder buckets into dagFolderData when primary is empty', async () => {
    resetMigrationStateForTest();
    const stored: Record<string, unknown> = { 'dagFolderData:acct:abc': prior };
    const local = {
      get: async (k: string | null) => (k === null ? stored : { [k]: stored[k] }),
      set: async (v: object) => Object.assign(stored, v),
    };
    vi.stubGlobal('chrome', { storage: { local } });
    await migrateAccountFolders();
    expect(stored.dagFolderData).toEqual(prior);
  });
});
