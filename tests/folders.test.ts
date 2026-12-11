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
      '<model-response><a href="https://accounts.google.com/" aria-label="reply stranger@example.org"></a></model-response><a href="https://accounts.google.com/x" aria-label="Google account (One@example.org)"></a>';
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

  it('restores a folder saved only in legacy page localStorage gvBackup_ via folderRequest', async () => {
    const { folderRequest, pageCopies } = await import('../src/pages/dag/bridge');
    localStorage.clear();
    localStorage.setItem(
      'gvBackup_dag-folders_primary',
      JSON.stringify({ data: prior, metadata: { timestamp: 42 } }),
    );
    expect(pageCopies('dagFolderData').gvBackup_dag_folders_primary).toBeUndefined();
    expect(pageCopies('dagFolderData')['gvBackup_dag-folders_primary']).toBeTruthy();

    const stored: Record<string, unknown> = {};
    const local = {
      get: async (keys: string | string[]) => {
        const list = Array.isArray(keys) ? keys : [keys];
        return Object.fromEntries(list.map((k) => [k, stored[k]]));
      },
      set: async (v: object) => Object.assign(stored, v),
    };
    vi.stubGlobal('chrome', {
      storage: { local },
      runtime: {
        sendMessage: async (msg: {
          type: string;
          key: string;
          mirror?: Record<string, unknown>;
        }) => {
          const result = await transactBucket(msg.key, msg.mirror);
          return { ok: true, value: result };
        },
      },
    });

    const restored = await folderRequest('dagFolderData');
    expect(restored.folders).toHaveLength(2);
    expect(restored).toEqual(prior);
    localStorage.clear();
  });

  it('keeps every reading-width CSS selector valid and matches React model-response child wrappers', async () => {
    const modName = 'node:fs';
    const fs = (await import(/* @vite-ignore */ modName)) as {
      readFileSync: (path: string, encoding: string) => string;
    };
    const css = fs.readFileSync('src/pages/dag/width.css', 'utf8');
    // Gemini caps this custom element itself; styling its children cannot widen the flow.
    document.body.innerHTML =
      '<model-response><div><div><div><spark-thinking-steps></spark-thinking-steps></div></div></div></model-response>';
    const spark = document.querySelector('spark-thinking-steps')!;
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, '').split('}');
    expect(
      rules.some((block) => {
        const [selector, declarations] = block.split('{');
        return (
          declarations?.includes('max-width: var(--dag-width, 830px) !important') &&
          spark.matches(selector.trim())
        );
      }),
    ).toBe(true);
    for (const block of rules) {
      const selector = block.split('{')[0]?.trim();
      if (!selector) continue;
      expect(() => document.querySelectorAll(selector)).not.toThrow();
    }
    // Forbid relative combinators inside :is(...) which browsers silently discard.
    expect(css).not.toMatch(/:is\(\s*>/);

    document.body.innerHTML = `
      <div data-chat-scrollport="true">
        <article>
          <div>
            <section data-test-id="model-response">
              <div class="react-reply-child"><div class="react-reply-grandchild">hi</div></div>
            </section>
          </div>
        </article>
      </div>
    `;
    const childSelector =
      ":is(user-query, model-response, response-container, section[data-test-id='user-query'], section[data-test-id='model-response']) > *";
    const grandchildSelector =
      ":is(user-query, model-response, response-container, section[data-test-id='user-query'], section[data-test-id='model-response']) > * > *";
    expect(css).toContain("section[data-test-id='model-response']");
    expect(document.querySelector(childSelector)?.className).toBe('react-reply-child');
    expect(document.querySelector(grandchildSelector)?.className).toBe('react-reply-grandchild');
  });

  it('matches Task/Remy/Thinking workflow containers in both Angular and React reading-width rules', async () => {
    const modName = 'node:fs';
    const fs = (await import(/* @vite-ignore */ modName)) as {
      readFileSync: (path: string, encoding: string) => string;
    };
    const css = fs.readFileSync('src/pages/dag/width.css', 'utf8');
    const maxWidthSelectors = css
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split('}')
      .filter((block) => block.split('{')[1]?.includes('max-width: var(--dag-width, 830px)'))
      .map((block) => block.split('{')[0]!.trim())
      .filter(Boolean);

    document.body.innerHTML = `
      <main>
        <div class="conversation-container">
          <user-query>Q</user-query>
          <remy-processing-state><div class="remy-inner">Step 1</div></remy-processing-state>
          <thinking-panel><div class="thought-inner">Thinking</div></thinking-panel>
          <model-response>A</model-response>
        </div>
      </main>
      <div data-chat-scrollport="true">
        <article>
          <div data-testid="latest-turn-exchange">
            <div class="react-leading-task">Leading step</div>
            <section data-test-id="user-query"><div>Prompt</div></section>
            <div class="react-task-sibling"><div class="react-task-step">Pushed four bug fixes</div></div>
            <section data-test-id="model-response">
              <div><div><div><div class="depth-4-task-trace">Complete</div></div></div></div>
            </section>
          </div>
        </article>
      </div>
    `;
    const matchesMaxWidth = (selector: string) => {
      const target = document.querySelector(selector)!;
      return maxWidthSelectors.some((ruleSel) => target.matches(ruleSel));
    };
    expect(matchesMaxWidth('remy-processing-state')).toBe(true);
    expect(matchesMaxWidth('thinking-panel')).toBe(true);
    expect(matchesMaxWidth('.react-leading-task')).toBe(true);
    expect(matchesMaxWidth('.react-task-sibling')).toBe(true);
    expect(matchesMaxWidth('.react-task-step')).toBe(true);
    expect(matchesMaxWidth('.depth-4-task-trace')).toBe(true);
    expect(matchesMaxWidth('[data-testid="latest-turn-exchange"]')).toBe(false);
  });

  it('nests a folder inside another folder, auto-expands target, un-nests to root, and blocks cycles', () => {
    let state = ['A', 'B', 'C'].reduce(
      (acc, id) => applyFolderChange(acc, { type: 'create', id, name: id, parent: null }),
      emptyFolders(),
    );
    state = applyFolderChange(state, { type: 'expand', id: 'A', value: false });
    state = applyFolderChange(state, {
      type: 'reorder',
      id: 'C',
      target: 'A',
      position: 'inside',
    });
    const folderA = state.folders.find((f) => f.id === 'A')!;
    const folderC = state.folders.find((f) => f.id === 'C')!;
    expect(folderC.parentId).toBe('A');
    expect(folderA.isExpanded).toBe(true);

    // Block moving ancestor A inside or beside its own descendant C.
    expect(() =>
      applyFolderChange(state, { type: 'reorder', id: 'A', target: 'C', position: 'inside' }),
    ).toThrow();
    expect(() =>
      applyFolderChange(state, { type: 'reorder', id: 'A', target: 'C', position: 'after' }),
    ).toThrow();

    // Un-nest C back to root after B.
    state = applyFolderChange(state, {
      type: 'reorder',
      id: 'C',
      target: 'B',
      position: 'after',
    });
    expect(state.folders.find((f) => f.id === 'C')!.parentId).toBeNull();
    expect(folderTree(state).map((n) => n.folder.id)).toEqual(['A', 'B', 'C']);
  });

  it('updates non-custom titles in place across route aliases without reordering or redundant bucket writes', async () => {
    let state = applyFolderChange(prior, {
      type: 'place',
      folder: 'p',
      ref: {
        conversationId: 'c_second',
        url: '/app/second-route',
        title: '首条消息第一行临时标题',
        addedAt: 200,
      },
    });
    // `place` unshifts `c_second` ahead of `c_synthetic` (which has customTitle: true).
    expect(state.folderContents.p.map((c) => c.conversationId)).toEqual([
      'c_second',
      'c_synthetic',
    ]);

    state = applyFolderChange(
      state,
      {
        type: 'titles',
        titles: {
          'second-route': 'Gemini 异步生成的标题',
          abcdef: '不应覆盖自定义标题',
        },
      },
      999,
    );
    expect(state.folderContents.p.map((c) => c.conversationId)).toEqual([
      'c_second',
      'c_synthetic',
    ]);
    expect(state.folderContents.p[0]).toMatchObject({
      conversationId: 'c_second',
      title: 'Gemini 异步生成的标题',
      updatedAt: 999,
    });
    expect(state.folderContents.p[1]?.title).toBe('自定标题');

    const key = 'dagFolderData';
    const stored: Record<string, unknown> = { [key]: state };
    const set = vi.fn(async (v: object) => Object.assign(stored, v));
    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: async (k: string) => ({ [k]: stored[k] }),
          set,
        },
      },
    });
    await transactBucket(key, undefined, {
      type: 'titles',
      titles: { 'second-route': 'Gemini 异步生成的标题' },
    });
    expect(set).not.toHaveBeenCalled();
  });

  it('extracts clean native titles and falls back to 100-char first prompt line instead of generic Gemini tab title', async () => {
    const { currentRef, nativeTitles, pageNativeTitle } = await import('../src/pages/dag/gemini');
    history.replaceState(null, '', '/app/react-chat');
    document.title = 'Google Gemini';
    const longFirstLine = 'R'.repeat(115);
    document.body.innerHTML = `
      <bard-sidenav>
        <a href="/app/react-chat">New chat</a>
        <a href="/app/decorated"><mat-icon>push_pin</mat-icon><span class="cdk-visually-hidden">Pinned</span><span>带图标的真实标题</span></a>
      </bard-sidenav>
      <section data-test-id="user-query">
        <div data-testid="user-prompt-content"><p>${longFirstLine}\n第二行内容</p></div>
      </section>
    `;
    expect(nativeTitles('').get('react-chat')).toBeUndefined();
    expect(nativeTitles('').get('decorated')).toBe('带图标的真实标题');
    expect(pageNativeTitle()).toBe('');
    expect(currentRef('')).toMatchObject({
      conversationId: 'react-chat',
      url: '/app/react-chat',
      title: 'R'.repeat(100),
    });

    document.title = 'React 对话总结标题 - Gemini';
    expect(pageNativeTitle()).toBe('React 对话总结标题');
    expect(currentRef('')?.title).toBe('React 对话总结标题');
    document.title = '';
  });
});
