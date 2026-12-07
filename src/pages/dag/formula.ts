import { uiText } from './locale';
import { notice } from './ui';

const MATH_SELECTOR = '[data-math],.math-block,.math-display,.math-inline,.katex-display,.katex';
const DISPLAY_SELECTOR = '.math-block,.math-display,.katex-display';
const EDITABLE_SELECTOR = 'input,textarea,[contenteditable="true"],.ql-editor';
const IGNORED_ATTR = 'data-dag-formula-ignored';

// Gemini renders prose arrows as inline data-math elements. Treat an arrow-only
// token as presentation while formulas containing operands remain copyable.
const ARROW_COMMANDS = new Set([
  '\\leftarrow',
  '\\gets',
  '\\rightarrow',
  '\\to',
  '\\leftrightarrow',
  '\\Leftarrow',
  '\\Rightarrow',
  '\\Leftrightarrow',
  '\\longleftarrow',
  '\\longrightarrow',
  '\\longleftrightarrow',
  '\\Longleftarrow',
  '\\Longrightarrow',
  '\\Longleftrightarrow',
  '\\mapsto',
  '\\longmapsto',
  '\\hookleftarrow',
  '\\hookrightarrow',
  '\\leftharpoonup',
  '\\leftharpoondown',
  '\\rightharpoonup',
  '\\rightharpoondown',
  '\\rightleftharpoons',
  '\\leftrightharpoons',
  '\\uparrow',
  '\\downarrow',
  '\\updownarrow',
  '\\Uparrow',
  '\\Downarrow',
  '\\Updownarrow',
  '\\nearrow',
  '\\searrow',
  '\\swarrow',
  '\\nwarrow',
  '\\implies',
  '\\impliedby',
  '\\iff',
]);
const ARROW_GLYPH = /^[\u2190-\u21ff\u27f0-\u27ff\u2900-\u297f]$/u;
const EXTENSIBLE_ARROW =
  /^\\x(?:left|right|leftright)arrow(?:\[[^\]]*\])?\{(?:[^{}]|\{[^{}]*\})*\}$/;

export function isPresentationalArrow(el: HTMLElement, latex: string): boolean {
  if (!el.closest('.math-inline') || isDisplayFormula(el)) return false;
  const trimmed = latex.trim();
  return ARROW_COMMANDS.has(trimmed) || ARROW_GLYPH.test(trimmed) || EXTENSIBLE_ARROW.test(trimmed);
}

export function isDisplayFormula(el: HTMLElement): boolean {
  if (el.closest(DISPLAY_SELECTOR)) return true;
  return !!el.querySelector('math[display="block"]');
}

export function findFormulaElement(target: Element): HTMLElement | null {
  if (target.closest(EDITABLE_SELECTOR) || target.closest('[data-dag-ui]')) return null;

  const direct = target.closest<HTMLElement>('[data-math]');
  if (direct) return direct;

  const container = target.closest<HTMLElement>('.math-inline,.math-block,.math-display');
  if (container) return container.querySelector<HTMLElement>('[data-math]') ?? container;

  const display = target.closest<HTMLElement>('.katex-display');
  if (display) return display;

  const katex = target.closest<HTMLElement>('.katex');
  if (katex) return katex.closest<HTMLElement>('.katex-display') ?? katex;

  return null;
}

export function extractFormulaLatex(el: HTMLElement): string | null {
  const dataMath =
    el.getAttribute('data-math') ??
    el.closest<HTMLElement>('[data-math]')?.getAttribute('data-math') ??
    el.querySelector<HTMLElement>('[data-math]')?.getAttribute('data-math');
  if (dataMath?.trim()) return dataMath.trim();

  const tex =
    el.querySelector('annotation[encoding="application/x-tex"]')?.textContent ??
    el.querySelector('annotation')?.textContent;
  return tex?.trim() || null;
}

export function formatFormulaLatex(latex: string, display: boolean): string {
  const trimmed = latex.trim();
  if (
    (trimmed.startsWith('$$') && trimmed.endsWith('$$')) ||
    (trimmed.startsWith('$') && trimmed.endsWith('$') && trimmed.length > 1) ||
    (trimmed.startsWith('\\(') && trimmed.endsWith('\\)')) ||
    (trimmed.startsWith('\\[') && trimmed.endsWith('\\]'))
  ) {
    return trimmed;
  }
  return display ? `$$${trimmed}$$` : `$${trimmed}$`;
}

async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      /* Fall back to textarea copy when clipboard API is blocked. */
    }
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.append(area);
  area.select();
  const ok = document.execCommand('copy');
  area.remove();
  if (!ok) throw new Error(uiText('Could not write to the clipboard', '无法写入剪贴板'));
}

export function markFormulaArrows(root: ParentNode = document): void {
  for (const el of root.querySelectorAll<HTMLElement>('[data-math]')) {
    const latex = el.getAttribute('data-math') ?? '';
    const ignored = isPresentationalArrow(el, latex);
    el.toggleAttribute(IGNORED_ATTR, ignored);
    const wrap = el.closest<HTMLElement>('.math-inline');
    if (wrap) wrap.toggleAttribute(IGNORED_ATTR, ignored);
  }
}

export function watchFormulas(signal: AbortSignal, isEnabled: () => boolean = () => true) {
  document.addEventListener(
    'click',
    (e) => {
      if (!isEnabled()) return;
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.altKey) return;
      if (window.getSelection()?.toString().trim()) return;
      const target = e.target;
      if (!(target instanceof Element)) return;
      if (target.closest('a,button')) return;

      const mathEl = findFormulaElement(target);
      if (!mathEl) return;

      const latex = extractFormulaLatex(mathEl);
      if (!latex || isPresentationalArrow(mathEl, latex)) return;

      const formatted = formatFormulaLatex(latex, isDisplayFormula(mathEl));
      e.preventDefault();
      e.stopPropagation();
      void copyText(formatted)
        .then(() => notice(uiText('Formula copied', '已复制公式')))
        .catch((err) =>
          notice(
            err instanceof Error ? err.message : uiText('Could not copy formula', '复制公式失败'),
          ),
        );
    },
    { capture: true, signal },
  );

  return () => {
    if (document.querySelector(MATH_SELECTOR)) markFormulaArrows(document);
  };
}
