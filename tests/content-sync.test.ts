import { afterEach, expect, it, vi } from 'vitest';
import * as gemini from '../src/pages/dag/gemini';

afterEach(() => {
  window.dispatchEvent(new Event('pagehide'));
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.title = '';
  document.body.replaceChildren();
  history.replaceState(null, '', '/');
});

it('skips transcript scans for typing and draft saves, but processes turn and document.title updates', async () => {
  vi.useFakeTimers();
  CSSStyleSheet.prototype.replaceSync = () => {};
  vi.stubGlobal('CSS', { highlights: new Map() });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn() }));
  const changed = { addListener: vi.fn(), removeListener: vi.fn() };
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'test',
      onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      sendMessage: async () => ({ ok: true, value: {} }),
    },
    storage: { local: { get: async () => ({}) }, onChanged: changed },
  });
  history.replaceState(null, '', '/app/abcd');
  document.body.innerHTML =
    '<header><button data-email="test@example.com"></button></header><div class="ql-editor" contenteditable="true"><p></p></div><div class="input-buttons-wrapper-bottom"><div class="send-button-container"></div></div><div class="cdk-describedby-message-container"></div>';
  const turns = vi.spyOn(gemini, 'turns');
  await import('../src/pages/dag/content');
  await vi.advanceTimersByTimeAsync(250);
  expect(turns).toHaveBeenCalled();
  turns.mockClear();

  const editor = document.querySelector<HTMLElement>('.ql-editor')!;
  editor.focus();
  const line = document.querySelector('p')!;
  line.append('a');
  // Simulate live Gemini mounting send button & CDK tooltip nodes on first keystroke while typing.
  document.querySelector('.send-button-container')!.append(document.createElement('button'));
  document
    .querySelector('.cdk-describedby-message-container')!
    .append(document.createElement('div'));
  line.dispatchEvent(new Event('input', { bubbles: true }));
  await vi.advanceTimersByTimeAsync(250);
  (line.firstChild as Text).appendData('b');
  for (const [listener] of changed.addListener.mock.calls)
    listener({ 'dag:acct:a:draft:abcd': { newValue: { text: 'ab' } } }, 'local');
  await vi.advanceTimersByTimeAsync(250);
  expect(turns).not.toHaveBeenCalled();

  // Unrelated <style> insertions in <head> do not trigger sync, whereas <title> updates do.
  const styleEl = document.createElement('style');
  document.head.append(styleEl);
  await vi.advanceTimersByTimeAsync(250);
  expect(turns).not.toHaveBeenCalled();
  styleEl.remove();

  document.title = '更新后的原生标题 - Gemini';
  await vi.advanceTimersByTimeAsync(250);
  expect(turns).toHaveBeenCalledTimes(1);
  turns.mockClear();

  // Mounting a stop-response button inside send-button-container must still trigger sync.
  const stopBtn = document.createElement('button');
  stopBtn.dataset.testId = 'stop-response-button';
  document.querySelector('.send-button-container')!.append(stopBtn);
  await vi.advanceTimersByTimeAsync(250);
  expect(turns).toHaveBeenCalledTimes(1);
  turns.mockClear();

  line.replaceChildren();
  const question = document.createElement('user-query');
  question.innerHTML = '<p class="query-text-line">ab</p>';
  document.body.append(question);
  await vi.advanceTimersByTimeAsync(250);
  expect(turns).toHaveBeenCalledTimes(1);
  expect(
    document.querySelector('dag-outline')?.shadowRoot?.querySelector('.marker')?.ariaLabel,
  ).toContain('ab');
});
