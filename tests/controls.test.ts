import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { watchReading, readingValue } from '../src/pages/dag/reading';
import { validChatUrl, turns } from '../src/pages/dag/gemini';
import { storeDraft } from '../src/pages/dag/draft-store';
beforeAll(() => {
  CSSStyleSheet.prototype.replaceSync = () => {};
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});
describe('personal controls', () => {
  it('applies a live slider change before an older read without losing existing defaults', async () => {
    let resolve!: (v: object) => void;
    let listener!: (v: object, area: string) => void;
    const snapshot = new Promise<object>((r) => {
      resolve = r;
    });
    vi.stubGlobal('chrome', {
      storage: {
        local: { get: () => snapshot },
        onChanged: {
          addListener: (l: typeof listener) => {
            listener = l;
          },
          removeListener: vi.fn(),
        },
      },
    });
    const values: Record<string, number> = {};
    const off = watchReading((k, v) => {
      values[k] = v;
    });
    listener({ dagHeadingScale: { newValue: 155 } }, 'local');
    resolve({ dagBodySize: 18, dagReadingWidth: 'bad' });
    await snapshot;
    expect(values).toEqual({ heading: 155, body: 18, width: 830, line: 160 });
    expect(readingValue('heading', undefined)).toBe(125);
    off();
  });
  it('keeps manual edits from another tab when a late send tries to erase a draft', async () => {
    const store: Record<string, unknown> = {};
    const local = {
      get: async () => store,
      set: async (items: object) => Object.assign(store, items),
      remove: async (key: string) => {
        delete store[key];
      },
    };
    vi.stubGlobal('chrome', { storage: { local } });
    vi.stubGlobal('navigator', {
      locks: { request: async (_key: string, fn: () => unknown) => fn() },
    });
    const key = 'dag:acct:abc:draft:new',
      first = { at: 1, text: 'older', writer: 'a' },
      later = { at: 2, text: 'newer', writer: 'b' };
    await storeDraft(key, first);
    await storeDraft(key, later);
    expect(await storeDraft(key, { ...first, at: 3, text: '' }, first)).toBe(false);
    expect(store[key]).toEqual(later);
    expect(await storeDraft(key, { ...later, at: 4, text: '' }, later)).toBe(true);
    expect(store[key]).toMatchObject({ text: '', at: 4 });
    expect(await storeDraft(key, first)).toBe(false);
  });
  it('inserts newly loaded questions before known ones, preserves turn IDs across remount, and ignores upsells', async () => {
    const { mergeQuestions } = await import('../src/pages/dag/directory');
    const { modelOf } = await import('../src/pages/dag/model');
    const e = (id: string) => ({ id, label: id });
    expect(mergeQuestions([e('b'), e('c')], [e('a'), e('b')]).map((x) => x.id)).toEqual([
      'a',
      'b',
      'c',
    ]);
    document.body.innerHTML =
      '<user-query data-turn-id="server"><div class="query-text">提问</div></user-query>';
    const first = turns()[0].id;
    const old = document.querySelector('user-query')!;
    old.replaceWith(old.cloneNode(true));
    expect(turns()[0].id).toBe(first);
    const item = document.createElement('gem-menu-item');
    item.dataset.modeId = 'paid-id';
    item.innerHTML = '<span class="label">Deep</span>';
    expect(modelOf(item)).toEqual({ id: 'paid-id', label: 'Deep' });
    item.dataset.modeId = 'upsell_ULTRA';
    expect(modelOf(item)).toBeNull();

    const v4Item = document.createElement('gem-menu-item');
    v4Item.dataset.modeId = 'carbon-id';
    v4Item.innerHTML =
      '<span class="label" aria-hidden="true">高难任务</span><span class="sublabel" aria-hidden="true">4 Carbon</span><mat-icon>check</mat-icon>';
    expect(modelOf(v4Item)).toEqual({ id: 'carbon-id', label: '4 Carbon' });

    v4Item.insertAdjacentHTML('beforeend', '<mat-icon data-mat-icon-name="lock">lock</mat-icon>');
    expect(modelOf(v4Item)).toBeNull();

    const { formatModelSummary } = await import('../src/pages/dag/model');
    expect(
      formatModelSummary({
        id: 'carbon-id',
        label: '4 Carbon',
        thinkingLevel: 'high',
        thinkingLabel: '高',
      }),
    ).toBe('4 Carbon · 高');
    expect(formatModelSummary({ id: 'neon', label: 'Deeper analysis' })).toBe('Deeper analysis');
  });
  it('never uses another account route when opening imported conversations', () => {
    expect(validChatUrl('/u/9/app/chat', '/u/1')).toBe('/u/1/app/chat');
    expect(validChatUrl('https://other.test/app/chat', '')).toBeNull();
  });
  it('requires the actions button to belong to a unique native row before deletion', async () => {
    const { rowTrigger } = await import('../src/pages/dag/delete');
    document.body.innerHTML =
      '<li><a href="/app/a">one</a><button data-test-id="actions-menu-button"></button></li>';
    const link = document.querySelector('a')!;
    expect(rowTrigger(link)).toBe(document.querySelector('button'));
    document.querySelector('li')!.insertAdjacentHTML('beforeend', '<a href="/app/b">two</a>');
    expect(rowTrigger(link)).toBeNull();
  });
  it('only publishes quota values actually present in the official panel', async () => {
    const { readUsage, usageRoot } = await import('../src/pages/dag/quota');
    const root = document.createElement('div');
    root.innerHTML =
      '<div class="gxu-currently">85% <span class="reset-time">重置于 17:00</span></div><div class="gxu-weekly">加载中</div>';
    expect(readUsage(root)).toEqual({
      daily: { percent: '85%', detail: '重置于 17:00' },
      weekly: null,
    });

    // React /usage layout wraps current & weekly metrics in a <ul> without a <section> ancestor.
    document.body.innerHTML =
      '<div><ul><li data-testid="current-usage"><strong>8% used</strong><span>Resets at 2:53 PM</span></li><li data-testid="weekly-usage"><strong>0% used</strong><span>Resets Dec 7 at 9:53 PM</span></li></ul></div>';
    const found = usageRoot(document);
    expect(found?.tagName).toBe('UL');
    expect(readUsage(found!)).toEqual({
      daily: { percent: '已用 8%', detail: 'Resets at 2:53 PM' },
      weekly: { percent: '已用 0%', detail: 'Resets Dec 7 at 9:53 PM' },
    });
  });
});
