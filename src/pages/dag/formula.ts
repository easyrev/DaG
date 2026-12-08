import { uiText } from './locale';
import { notice } from './ui';

const FORMULA_CANDIDATE =
  '[data-math],.math-block,.math-display,.math-inline,.katex-display,.katex';
const BLOCK_MATH = '.math-block,.math-display,.katex-display';
const COMPOSER_ZONE = 'input,textarea,[contenteditable="true"],.ql-editor,[data-dag-ui]';
const DECORATIVE_ATTR = 'data-dag-formula-ignored';

const STANDALONE_ARROW_TEX = new Set([
  '\\to',
  '\\gets',
  '\\iff',
  '\\implies',
  '\\impliedby',
  '\\mapsto',
  '\\longmapsto',
  '\\leftarrow',
  '\\rightarrow',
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
]);

const UNICODE_SINGLE_ARROW = /^[\u2190-\u21ff\u27f0-\u27ff\u2900-\u297f]$/u;
const LABELED_ARROW_TEX =
  /^\\x(?:left|right|leftright)arrow(?:\[[^\]]*\])?\{(?:[^{}]|\{[^{}]*\})*\}$/;

const taggedMathCache = new WeakMap<HTMLElement, string>();

export function isDisplayFormula(node: HTMLElement): boolean {
  return Boolean(node.closest(BLOCK_MATH) || node.querySelector('math[display="block"]'));
}

export function isPresentationalArrow(node: HTMLElement, tex: string): boolean {
  if (!node.closest('.math-inline') || isDisplayFormula(node)) return false;
  const token = tex.trim();
  return (
    STANDALONE_ARROW_TEX.has(token) ||
    UNICODE_SINGLE_ARROW.test(token) ||
    LABELED_ARROW_TEX.test(token)
  );
}

export function findFormulaElement(origin: Element): HTMLElement | null {
  if (origin.closest(COMPOSER_ZONE)) return null;
  const withAttr = origin.closest<HTMLElement>('[data-math]');
  if (withAttr) return withAttr;
  const wrapper = origin.closest<HTMLElement>('.math-inline,.math-block,.math-display');
  if (wrapper) return wrapper.querySelector<HTMLElement>('[data-math]') ?? wrapper;
  return (
    origin.closest<HTMLElement>('.katex-display') ?? origin.closest<HTMLElement>('.katex') ?? null
  );
}

export function extractFormulaLatex(node: HTMLElement): string | null {
  const attrSource =
    node.getAttribute('data-math') ??
    node.closest<HTMLElement>('[data-math]')?.getAttribute('data-math') ??
    node.querySelector<HTMLElement>('[data-math]')?.getAttribute('data-math');
  if (attrSource?.trim()) return attrSource.trim();

  const annotation =
    node.querySelector('annotation[encoding="application/x-tex"]') ??
    node.querySelector('annotation');
  const raw = annotation?.textContent?.trim();
  return raw || null;
}

export function formatFormulaLatex(tex: string, blockMode: boolean): string {
  const clean = tex.trim();
  const alreadyWrapped =
    (clean.startsWith('$$') && clean.endsWith('$$')) ||
    (clean.startsWith('$') && clean.endsWith('$') && clean.length > 1) ||
    (clean.startsWith('\\(') && clean.endsWith('\\)')) ||
    (clean.startsWith('\\[') && clean.endsWith('\\]'));
  if (alreadyWrapped) return clean;
  return blockMode ? `$$${clean}$$` : `$${clean}$`;
}

async function writeClipboard(content: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(content);
      return;
    } catch {
      /* Fallback to temporary selection copy if Clipboard API rejects. */
    }
  }
  const fallback = document.createElement('textarea');
  fallback.value = content;
  fallback.style.position = 'fixed';
  fallback.style.opacity = '0';
  document.body.append(fallback);
  fallback.select();
  const copied = document.execCommand('copy');
  fallback.remove();
  if (!copied) throw new Error(uiText('Could not write to the clipboard', '无法写入剪贴板'));
}

export function markFormulaArrows(scopeRoot: ParentNode = document): void {
  const nodes =
    scopeRoot instanceof HTMLElement && scopeRoot.hasAttribute('data-math')
      ? [scopeRoot, ...scopeRoot.querySelectorAll<HTMLElement>('[data-math]')]
      : scopeRoot.querySelectorAll<HTMLElement>('[data-math]');
  for (const mathNode of nodes) {
    const tex = mathNode.getAttribute('data-math') ?? '';
    if (taggedMathCache.get(mathNode) === tex) continue;
    taggedMathCache.set(mathNode, tex);
    const decorative = isPresentationalArrow(mathNode, tex);
    mathNode.toggleAttribute(DECORATIVE_ATTR, decorative);
    mathNode.closest<HTMLElement>('.math-inline')?.toggleAttribute(DECORATIVE_ATTR, decorative);
  }
}

export function watchFormulas(signal: AbortSignal, enabled: () => boolean = () => true) {
  document.addEventListener(
    'click',
    (event) => {
      if (!enabled() || event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (window.getSelection()?.toString().trim()) return;
      if (!(event.target instanceof Element) || event.target.closest('a,button')) return;

      const host = findFormulaElement(event.target);
      if (!host) return;
      const tex = extractFormulaLatex(host);
      if (!tex || isPresentationalArrow(host, tex)) return;

      const output = formatFormulaLatex(tex, isDisplayFormula(host));
      event.preventDefault();
      event.stopPropagation();
      void writeClipboard(output)
        .then(() => notice(uiText('Formula copied', '已复制公式')))
        .catch((err) =>
          notice(
            err instanceof Error ? err.message : uiText('Could not copy formula', '复制公式失败'),
          ),
        );
    },
    { capture: true, signal },
  );

  return (scopeRoot: ParentNode = document) => {
    if (scopeRoot.querySelector(FORMULA_CANDIDATE)) markFormulaArrows(scopeRoot);
  };
}
