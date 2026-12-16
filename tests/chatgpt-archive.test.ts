import { afterEach, beforeEach, expect, it, vi } from 'vitest';
let lifetime: AbortController;
const archive = () => document.querySelector('dag-archive')!.shadowRoot!;
const picker = () => document.querySelector('dag-dialog')!.shadowRoot!;
const removed: string[] = [];
const restore = vi.fn();
function row(id: string) {
  const el = document.createElement('div');
  el.innerHTML = `<a href="/c/${id}">Same</a><span class="text-secondary">${id}</span><div><button data-archived-chat-unarchive>Unarchive</button><button aria-label="Delete archived chat Same">Delete</button></div>`;
  el.querySelector('button')!.onclick = restore;
  el.querySelector<HTMLButtonElement>('button[aria-label]')!.onclick = () => {
    const box = document.createElement('div');
    box.setAttribute('role', 'dialog');
    box.innerHTML =
      '<p>This will permanently delete Same. This can’t be undone.</p><button role="checkbox" aria-checked="true"></button><button>Delete chat</button>';
    box.querySelector<HTMLButtonElement>('button:last-child')!.onclick = () => {
      removed.push(id);
      box.remove();
      el.remove();
    };
    document.body.append(box);
  };
  return el;
}
beforeEach(async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  CSSStyleSheet.prototype.replaceSync = () => {};
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
  lifetime = new AbortController();
  history.replaceState({}, '', '/settings/archived-chats');
  document.body.innerHTML =
    '<div data-settings-panel><div><div><input id="archived-tasks-search"></div></div><div><span>Thread</span><button>Unarchive</button></div></div>';
  const disabled = row('disabled');
  disabled.querySelector<HTMLButtonElement>('button[aria-label]')!.disabled = true;
  document.querySelector('[data-settings-panel]')!.append(row('a'), row('b'), disabled);
  const { startArchive } = await import('../src/pages/chatgpt/archive');
  startArchive(lifetime.signal);
  vi.useFakeTimers();
});
afterEach(() => {
  lifetime.abort();
  document.body.replaceChildren();
  history.replaceState({}, '', '/');
  vi.useRealTimers();
  vi.unstubAllGlobals();
  removed.length = 0;
  expect(restore).not.toHaveBeenCalled();
});
function review(index = 0) {
  archive().querySelector('button')!.click();
  const inputs = picker().querySelectorAll('input');
  expect(inputs).toHaveLength(3);
  inputs[index].click();
  picker().querySelector<HTMLButtonElement>('.foot button')!.click();
  expect(picker().textContent).toContain('文件');
  expect(removed).toEqual([]);
  return picker().querySelector<HTMLButtonElement>('.danger')!;
}
it('only deletes the reviewed chat even with identical titles', async () => {
  review(2).click();
  await vi.advanceTimersByTimeAsync(1000);
  expect(removed).toEqual(['b']);
});
it('processes eligible rows sequentially and keeps the native file default', async () => {
  review().click();
  await vi.advanceTimersByTimeAsync(10);
  expect(removed).toEqual(['a']);
  await vi.advanceTimersByTimeAsync(1000);
  expect(removed).toEqual(['a', 'b']);
  expect(archive().textContent).toContain('已从列表移除 2');
});
it('stops before the next row on request', async () => {
  review().click();
  await vi.advanceTimersByTimeAsync(10);
  archive().querySelector('button')!.click();
  await vi.advanceTimersByTimeAsync(1000);
  expect(removed).toEqual(['a']);
});
it('rejects a replaced row', async () => {
  const confirm = review();
  document.querySelector('a')!.parentElement!.replaceWith(row('c'));
  confirm.click();
  await vi.advanceTimersByTimeAsync(1000);
  expect(removed).toEqual([]);
  expect(archive().textContent).toContain('已停止');
});
it('does not confirm a different chat whose title starts with the selected title', async () => {
  const confirm = review();
  const action = document.querySelector<HTMLButtonElement>('button[aria-label]')!;
  action.addEventListener(
    'click',
    () =>
      (document.querySelector('p')!.textContent =
        'This will permanently delete Same other. This can’t be undone.'),
  );
  confirm.click();
  await vi.advanceTimersByTimeAsync(9000);
  expect(removed).toEqual([]);
  expect(archive().textContent).toContain('已停止');
});
it('aborts on navigation and removes the picker', async () => {
  review().click();
  history.replaceState({}, '', '/');
  window.dispatchEvent(new PopStateEvent('popstate'));
  await vi.advanceTimersByTimeAsync(1000);
  expect(removed).toEqual([]);
  expect(document.querySelector('dag-archive')).toBeNull();
});
