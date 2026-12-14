import { afterEach, expect, it, vi } from 'vitest';
import * as gemini from '../src/pages/dag/gemini';

afterEach(() => {
  window.dispatchEvent(new Event('pagehide'));
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  document.documentElement.removeAttribute('style');
  history.replaceState(null, '', '/');
});

it('keeps streaming updates local while tracking generation, timestamps and new questions', async () => {
  vi.useFakeTimers();
  const settle = () => vi.advanceTimersByTimeAsync(200);
  CSSStyleSheet.prototype.replaceSync = () => {};
  vi.stubGlobal('CSS', { highlights: new Map() });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn() }));
  const changed = { addListener: vi.fn(), removeListener: vi.fn() };
  const sendMessage = vi.fn(async (_message: unknown) => ({ ok: true, value: {} }));
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'test',
      onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      sendMessage,
    },
    storage: {
      local: { get: async () => ({ dagTime: true, dagNotify: true }) },
      onChanged: changed,
    },
  });
  history.replaceState(null, '', '/app/abcd');
  document.body.innerHTML = `
    <header><button data-email="test@example.com"></button></header>
    <user-query id="q">Question</user-query>
    <model-response id="a"><response-container><p>Answer</p></response-container></model-response>
    <div class="ql-editor" contenteditable="true"><p></p></div>
    <div class="send-button-container"><button aria-label="Send"></button></div>`;
  const button = document.querySelector<HTMLButtonElement>('.send-button-container button')!;
  button.getBoundingClientRect = () => new DOMRect(0, 0, 40, 40);
  const turns = vi.spyOn(gemini, 'turns');
  await import('../src/pages/dag/content');
  await settle();
  expect(turns).toHaveBeenCalled();
  turns.mockClear();

  const editor = document.querySelector<HTMLElement>('.ql-editor')!;
  editor.focus();
  editor.ariaLabel = 'Enter a prompt';
  button.ariaLabel = 'Send message';
  for (const [listener] of changed.addListener.mock.calls)
    listener(
      { 'dag:chatgpt:time:/c/other:q': { newValue: 1 }, dagReadingWidth: { newValue: 920 } },
      'local',
    );
  await settle();
  expect(document.documentElement.style.getPropertyValue('--dag-width')).toBe('920px');
  expect(turns).not.toHaveBeenCalled();

  button.ariaLabel = 'Stop response';
  await settle();
  expect(turns).toHaveBeenCalledTimes(1);
  turns.mockClear();
  const all = vi.spyOn(document, 'querySelectorAll');
  const response = document.querySelector('response-container')!;
  for (let i = 0; i < 5; i++) {
    (response.firstElementChild!.firstChild as Text).appendData(' token');
    await settle();
  }
  response.insertAdjacentHTML(
    'beforeend',
    '<span class="math-inline"><span data-math="→"></span></span>',
  );
  response.parentElement!.ariaLabel = 'Generating';
  await settle();
  expect(response.querySelector('[data-dag-formula-ignored]')).toBeTruthy();
  expect(all).not.toHaveBeenCalledWith(gemini.stopSelector);
  expect(turns).not.toHaveBeenCalled();

  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  button.ariaLabel = 'Send message';
  await settle();
  expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({ kind: 'time', id: 'a-a' }));
  expect(sendMessage).toHaveBeenCalledWith({ kind: 'complete' });
  const stamp = () =>
    document.querySelector('model-response + dag-message')?.shadowRoot?.querySelector('time');
  expect(stamp()?.dateTime).toBeTruthy();
  response.insertAdjacentHTML(
    'beforeend',
    '<div><time datetime="2025-01-01T00:00:00Z"></time></div>',
  );
  await settle();
  expect(stamp()?.dateTime).toBe('2025-01-01T00:00:00.000Z');
  response.querySelector('time')!.dateTime = '2025-01-02T00:00:00Z';
  await settle();
  expect(stamp()?.dateTime).toBe('2025-01-02T00:00:00.000Z');
  editor.innerHTML = '<p>Follow-up</p>';
  editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  editor.replaceChildren();
  document.body.insertAdjacentHTML(
    'beforeend',
    '<user-query id="next">Follow-up</user-query><model-response id="second">Partial</model-response>',
  );
  button.ariaLabel = '停止回答';
  await settle();
  expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({ kind: 'time', id: 'q-next' }));
  expect(
    document.querySelector('dag-outline')?.shadowRoot?.querySelectorAll('.marker'),
  ).toHaveLength(2);
  sendMessage.mockClear();
  button.click();
  button.ariaLabel = '发送';
  await settle();
  expect(sendMessage).not.toHaveBeenCalledWith({ kind: 'complete' });
  expect(sendMessage).not.toHaveBeenCalledWith(expect.objectContaining({ id: 'a-second' }));
});

it('finds the local prompt from an input without searching history or using other editors', () => {
  document.body.innerHTML = `
    <div class="ql-editor" contenteditable="true"><p>Prompt</p></div>
    <div role="dialog"><div class="ql-editor" contenteditable="true"><p>Edit</p></div></div>
    <immersive-editor><div class="ql-editor" contenteditable="true"><p>Canvas</p></div></immersive-editor>
    <div class="input-area"><textarea></textarea></div>`;
  const search = vi.spyOn(document, 'querySelectorAll');
  expect(gemini.eventEditor(document.querySelector('p'))).toBe(
    document.querySelector('.ql-editor'),
  );
  expect(gemini.eventEditor(document.querySelector('textarea'))).toBe(
    document.querySelector('textarea'),
  );
  expect(gemini.eventEditor(document.querySelector('[role=dialog] p'))).toBeUndefined();
  expect(gemini.eventEditor(document.querySelector('immersive-editor p'))).toBeUndefined();
  expect(search).not.toHaveBeenCalled();
});
