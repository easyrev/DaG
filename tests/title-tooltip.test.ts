import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { attachTitleTooltip } from '../src/pages/dag/title-tooltip';

beforeAll(() => {
  CSSStyleSheet.prototype.replaceSync = () => {};
});

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

function setupPopoverSupport() {
  const openSet = new WeakSet<Element>();
  const origMatches = Element.prototype.matches;
  vi.spyOn(Element.prototype, 'matches').mockImplementation(function (
    this: Element,
    selector: string,
  ) {
    if (selector === ':popover-open') return openSet.has(this);
    if (selector === '.menu:popover-open')
      return this.classList.contains('menu') && openSet.has(this);
    return origMatches.call(this, selector);
  });
  Object.defineProperty(HTMLElement.prototype, 'showPopover', {
    configurable: true,
    value(this: HTMLElement) {
      openSet.add(this);
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'hidePopover', {
    configurable: true,
    value(this: HTMLElement) {
      openSet.delete(this);
    },
  });
}

describe('sidebar title tooltip', () => {
  it('shows full title popover only for truncated items and hides on leave or click', () => {
    vi.useFakeTimers();
    setupPopoverSupport();

    const host = document.createElement('div');
    const root = host.attachShadow({ mode: 'open' });
    document.body.append(host);

    const controller = new AbortController();
    attachTitleTooltip(root, controller.signal);

    const shortRow = document.createElement('div');
    shortRow.className = 'row chat-row';
    shortRow.innerHTML = '<button class="filed"><span class="truncate">Short</span></button>';
    const shortSpan = shortRow.querySelector<HTMLElement>('.truncate')!;
    Object.defineProperty(shortSpan, 'clientWidth', { value: 160 });
    Object.defineProperty(shortSpan, 'scrollWidth', { value: 60 });

    const longRow = document.createElement('div');
    longRow.className = 'row chat-row';
    const longTitle = '这是一个非常非常长而且会被 Gemini 侧栏截断的对话标题示例';
    longRow.innerHTML = `<button class="filed"><span class="truncate">${longTitle}</span></button>`;
    const longSpan = longRow.querySelector<HTMLElement>('.truncate')!;
    Object.defineProperty(longSpan, 'clientWidth', { value: 160 });
    Object.defineProperty(longSpan, 'scrollWidth', { value: 320 });

    root.append(shortRow, longRow);

    // Non-truncated row should not open a tooltip.
    shortSpan.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
    vi.advanceTimersByTime(300);
    expect(root.querySelector('.title-tip')).toBeNull();

    // Truncated row opens tooltip after delay.
    longSpan.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
    expect(root.querySelector('.title-tip')).toBeNull();
    vi.advanceTimersByTime(220);
    const tip = root.querySelector<HTMLElement>('.title-tip');
    expect(tip?.textContent).toBe(longTitle);
    expect(tip?.matches(':popover-open')).toBe(true);

    // Clicking dismisses immediately.
    longSpan.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(root.querySelector('.title-tip')).toBeNull();

    controller.abort();
  });
});
