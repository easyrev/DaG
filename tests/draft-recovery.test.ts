import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { recoveryKey } from '../src/pages/dag/draft-store';

const older = { at: 1731000000000, writer: 'one', text: '旧稿' };
const latest = {
  at: 1732000000000,
  writer: 'two',
  text: '第一行\n\n  <i>原文</i>\n' + 'a'.repeat(500),
};
const owner = 'dag:acct:a';
const get = vi.fn(async () => ({ [recoveryKey(owner)]: [older, latest] }));
const sendMessage = vi.fn(async () => ({ ok: true }));
const writeText = vi.fn(async (_text: string) => {});
const restore = vi.fn(() => false);
let account: string;
let controller: AbortController;

beforeEach(() => {
  account = owner;
  controller = new AbortController();
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('chrome', { storage: { local: { get } }, runtime: { sendMessage } });
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  CSSStyleSheet.prototype.replaceSync = () => {};
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
});

afterEach(() => {
  controller.abort();
  document.body.replaceChildren();
  Reflect.deleteProperty(navigator, 'clipboard');
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

async function openDialog() {
  const { draftRecovery } = await import('../src/pages/dag/draft-recovery');
  const recovery = draftRecovery(() => account, controller.signal, restore);
  await recovery.open();
  const root = document.querySelector('dag-dialog')!.shadowRoot!;
  return {
    ...recovery,
    root,
    button: (label: string) =>
      root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!,
    status: root.querySelector('[role="status"]')!,
  };
}

it('shows latest first, preserves plain text, and keeps the copy even after a successful restore', async () => {
  const { root, button, status } = await openDialog();
  const rows = root.querySelectorAll('article');
  expect(get).toHaveBeenCalledWith(recoveryKey(owner));
  expect([...rows].map((row) => row.querySelector('p')?.textContent)).toEqual([
    latest.text,
    older.text,
  ]);
  expect(rows[0].querySelector('i')).toBeNull();
  expect(rows[0].querySelector('time')?.textContent).toBeTruthy();
  expect(rows[0].querySelector('p')!.style.whiteSpace).toBe('pre-wrap');
  button('放回输入框').click();
  expect(restore).toHaveBeenCalledWith(latest);
  expect(status.textContent).toContain('输入框为空');
  expect(document.querySelector('dag-dialog')).not.toBeNull();
  restore.mockReturnValueOnce(true);
  button('放回输入框').click();
  expect(document.querySelector('dag-dialog')).toBeNull();
  expect(sendMessage).not.toHaveBeenCalled();
});

it('reports clipboard failure and success inside the modal without losing any text', async () => {
  const { button, status } = await openDialog();
  writeText.mockRejectedValueOnce(Error('Denied'));
  button('复制').click();
  await vi.waitFor(() => expect(status.textContent).toContain('手动复制'));
  button('复制').click();
  await vi.waitFor(() => expect(status.textContent).toBe('已复制'));
  expect(writeText).toHaveBeenLastCalledWith(latest.text);
  expect(sendMessage).not.toHaveBeenCalled();
});

it('allows cancellation, keeps a failed removal visible, and removes only the confirmed copy', async () => {
  const { button, root, status } = await openDialog();
  button('移除副本').click();
  button('取消').click();
  expect(sendMessage).not.toHaveBeenCalled();
  button('移除副本').click();
  sendMessage.mockResolvedValueOnce({ ok: false });
  button('确认移除').click();
  await vi.waitFor(() => expect(status.textContent).toContain('失败'));
  expect(root.querySelectorAll('article')).toHaveLength(2);
  button('确认移除').click();
  await vi.waitFor(() => expect(root.querySelectorAll('article')).toHaveLength(1));
  expect(sendMessage).toHaveBeenLastCalledWith({
    kind: 'draft',
    op: 'forget',
    key: owner + ':draft:new',
    expected: latest,
  });
  expect(root.querySelector('p')!.textContent).toBe(older.text);
  button('移除副本').click();
  button('确认移除').click();
  await vi.waitFor(() => expect(document.querySelector('dag-dialog')).toBeNull());
});

it('never acts on a stale dialog after the account changes or the watcher stops', async () => {
  const { button, sync } = await openDialog();
  account = 'dag:acct:b';
  button('复制').click();
  button('放回输入框').click();
  sync();
  expect(document.querySelector('dag-dialog')).toBeNull();
  account = owner;
  const fresh = await openDialog();
  fresh.button('移除副本').click();
  controller.abort();
  fresh.button('确认移除').click();
  expect(document.querySelector('dag-dialog')).toBeNull();
  expect(restore).not.toHaveBeenCalled();
  expect(sendMessage).not.toHaveBeenCalled();
  expect(writeText).not.toHaveBeenCalled();
});

it('ignores late reads and removal results when a newer dialog has replaced them', async () => {
  const { open, button, root } = await openDialog();
  let finishRead!: () => void;
  get.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishRead = () => resolve({ [recoveryKey(owner)]: [] });
      }),
  );
  const stale = open();
  let finishRemove!: () => void;
  sendMessage.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishRemove = () => resolve({ ok: true });
      }),
  );
  button('移除副本').click();
  button('确认移除').click();
  await open();
  const fresh = document.querySelector('dag-dialog')!.shadowRoot!;
  expect(fresh).not.toBe(root);
  finishRead();
  finishRemove();
  await stale;
  await Promise.resolve();
  expect(document.querySelector('dag-dialog')!.shadowRoot).toBe(fresh);
  expect(fresh.querySelectorAll('article')).toHaveLength(2);
  expect(document.querySelector('dag-notice')).toBeNull();
});
