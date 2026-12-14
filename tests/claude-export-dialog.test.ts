import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Packet } from '../src/pages/dag/extract';
import { paper } from '../src/pages/dag/paper';

const sendMessage = vi.fn(async (_message: unknown) => true);
let writeText = vi.fn();

beforeEach(() => {
  vi.stubGlobal('browser', { runtime: { sendMessage } });
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  CSSStyleSheet.prototype.replaceSync = () => {};
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.dispatchEvent(new Event('close'));
  };
  writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  history.replaceState(null, '', '/chat/one');
  document.title = 'Design - Claude';
  document.body.innerHTML =
    '<main><div data-testid="user-message">Prompt</div><div data-testid="assistant-message"><p><b>Response</b></p></div></main>';
});

afterEach(() => {
  document.body.replaceChildren();
  Reflect.deleteProperty(navigator, 'clipboard');
  history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function openDialog() {
  const { openClaudeExport } = await import('../src/pages/claude/export');
  await openClaudeExport();
  const root = document.querySelector('dag-dialog')!.shadowRoot!;
  return {
    root,
    button: (label: string) =>
      root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!,
  };
}

it('copies only selected answers from the snapshot even after Claude unmounts their rows', async () => {
  const { root, button } = await openDialog();
  expect([...root.querySelectorAll('input')].every((input) => input.checked)).toBe(true);
  document.querySelector('main')!.replaceChildren();
  button('仅选回答').click();
  expect(button('复制为图片').hidden).toBe(false);
  button('复制 Markdown').click();
  await vi.waitFor(() =>
    expect(writeText).toHaveBeenCalledWith('# Design\n\n## Claude\n\n**Response**\n'),
  );
});

it.each([
  ['导出 PDF', 'pdf'],
  ['导出 PNG 长图', 'png'],
])('renders the selection for %s with the Claude byline', async (label, format) => {
  const { button } = await openDialog();
  button('仅选回答').click();
  button(label).click();
  await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledOnce());
  const { type, packet } = sendMessage.mock.calls[0][0] as { type: string; packet: Packet };
  expect(type).toBe('dag:claude:output');
  expect(packet.format).toBe(format);
  expect(packet.messages.map((m) => m.role)).toEqual(['assistant']);
  expect(
    paper(document, packet.title, packet.messages, packet.assistant).querySelector('.byline')
      ?.textContent,
  ).toBe('Claude');
});

it('refuses a stale snapshot when the user navigates to another chat', async () => {
  const { button } = await openDialog();
  history.replaceState(null, '', '/chat/two');
  button('复制 Markdown').click();
  await vi.waitFor(() =>
    expect(document.querySelector('dag-notice')?.shadowRoot?.textContent).toContain('对话已切换'),
  );
  expect(writeText).not.toHaveBeenCalled();
});

it('shows the detected image count on the ZIP card and downloads a ZIP bundle', async () => {
  document.body.innerHTML =
    '<main><div data-testid="transcript-row" data-index="0" aria-setsize="2"><button><img src="data:image/png;base64,iVBORw0KGgoAAAAB" alt="Shot"></button><div data-testid="user-message"><div class="cds-user-message-body">See screenshot</div></div></div><div data-testid="transcript-row" data-index="1" aria-setsize="2"><div data-testid="assistant-message"><div class="standard-markdown"><p>Looks good</p></div></div></div></main>';
  const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:zip');
  const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

  const { button } = await openDialog();
  const zipBtn = button('下载压缩包（Markdown + 图片）');
  expect(zipBtn.textContent).toContain('1 张图片');
  zipBtn.click();

  await vi.waitFor(() => expect(createUrl).toHaveBeenCalledOnce());
  expect(click).toHaveBeenCalledOnce();
  expect((createUrl.mock.calls[0][0] as Blob).type).toBe('application/zip');
  expect(document.querySelector('dag-notice')?.shadowRoot?.textContent).toContain('1 张图片');
  revokeUrl.mockRestore();
});
