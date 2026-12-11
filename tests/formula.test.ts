import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { extract } from '../src/pages/dag/extract';

let controller: AbortController;
let writeText: ReturnType<typeof vi.fn>;

beforeEach(() => {
  controller = new AbortController();
  Object.defineProperty(CSSStyleSheet.prototype, 'replaceSync', {
    configurable: true,
    value: () => {},
  });
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });
});

afterEach(() => {
  controller.abort();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('formula click-to-copy', () => {
  it('copies display and inline Gemini data-math formulas with delimiters', async () => {
    const { watchFormulas } = await import('../src/pages/dag/formula');
    document.body.innerHTML = `
      <div class="math-block" data-math="\\text{最大容忍时长} = 15\\text{s} \\times 3 = 45\\text{s}">
        <span class="katex-display"><span class="katex"><span class="katex-html">45s</span></span></span>
      </div>
      <span class="math-inline" data-math="E = mc^2"><span class="katex">E=mc2</span></span>
    `;
    const sync = watchFormulas(controller.signal);
    sync();

    document.querySelector<HTMLElement>('.katex-html')!.click();
    await Promise.resolve();
    expect(writeText).toHaveBeenCalledWith(
      '$$\\text{最大容忍时长} = 15\\text{s} \\times 3 = 45\\text{s}$$',
    );

    document.querySelector<HTMLElement>('.math-inline .katex')!.click();
    await Promise.resolve();
    expect(writeText).toHaveBeenCalledWith('$E = mc^2$');
  });

  it('ignores presentational inline arrows and falls back to KaTeX annotation', async () => {
    const { extractFormulaLatex, findFormulaElement, formatFormulaLatex, watchFormulas } =
      await import('../src/pages/dag/formula');
    document.body.innerHTML = `
      <span class="math-inline" data-math="\\rightarrow"><span class="katex">→</span></span>
      <span class="katex-display"><span class="katex"><math><semantics><annotation encoding="application/x-tex">a^2 + b^2 = c^2</annotation></semantics></math></span></span>
    `;
    const sync = watchFormulas(controller.signal);
    sync();

    const arrow = document.querySelector<HTMLElement>('.math-inline')!;
    expect(arrow.hasAttribute('data-dag-formula-ignored')).toBe(true);
    arrow.click();
    await Promise.resolve();
    expect(writeText).not.toHaveBeenCalled();

    const display = document.querySelector<HTMLElement>('.katex-display .katex')!;
    expect(findFormulaElement(display)).toBe(document.querySelector('.katex-display'));
    expect(extractFormulaLatex(findFormulaElement(display)!)).toBe('a^2 + b^2 = c^2');
    expect(formatFormulaLatex('a^2 + b^2 = c^2', true)).toBe('$$a^2 + b^2 = c^2$$');

    display.click();
    await Promise.resolve();
    expect(writeText).toHaveBeenCalledWith('$$a^2 + b^2 = c^2$$');
  });

  it('extracts Gemini data-math formulas into Markdown export', () => {
    document.body.innerHTML =
      '<div id="root"><p>公式 <span class="math-inline" data-math="x+1"><span class="katex-html" aria-hidden="true">x+1</span></span></p><div class="math-block" data-math="y = 2x"><span class="katex-html" aria-hidden="true">y=2x</span></div></div>';
    const result = extract(document.getElementById('root')!);
    expect(result.markdown).toContain('$x+1$');
    expect(result.markdown).toContain('$$y = 2x$$');
  });

  it('memoizes tagged math nodes and supports scoped container scanning during streaming', async () => {
    const { markFormulaArrows } = await import('../src/pages/dag/formula');
    document.body.innerHTML = `
      <div id="turn-1"><span class="math-inline" data-math="\\to"><span class="katex">→</span></span></div>
      <div id="turn-2"><span class="math-inline" data-math="\\Rightarrow"><span class="katex">⇒</span></span></div>
    `;
    const first = document.querySelector<HTMLElement>('#turn-1 [data-math]')!;
    const second = document.querySelector<HTMLElement>('#turn-2 [data-math]')!;
    markFormulaArrows(document.getElementById('turn-2')!);
    expect(first.hasAttribute('data-dag-formula-ignored')).toBe(false);
    expect(second.hasAttribute('data-dag-formula-ignored')).toBe(true);

    const toggleSpy = vi.spyOn(second, 'toggleAttribute');
    markFormulaArrows(document);
    expect(first.hasAttribute('data-dag-formula-ignored')).toBe(true);
    expect(toggleSpy).not.toHaveBeenCalled();
  });

  it('renders a Mermaid diagram when the language label arrives on a later streaming mutation than the code text', async () => {
    const { locateDiagrams, stopDiagrams } = await import('../src/pages/dag/diagrams');
    document.body.innerHTML = `
      <code-block>
        <div class="code-block-decoration"><span></span></div>
        <pre><code>%%{init: {'theme': 'neutral'}}%%
flowchart LR
  A --> B</code></pre>
      </code-block>
    `;
    locateDiagrams(document);
    // First pass had no 'mermaid' label and started with a directive comment, so no diagram yet.
    expect(document.querySelector('dag-diagram')).toBeNull();

    // Streaming completes the header label without mutating code.textContent.
    document.querySelector('.code-block-decoration > span')!.textContent = 'mermaid';
    locateDiagrams(document);
    expect(document.querySelector('dag-diagram')).not.toBeNull();
    stopDiagrams();
  });
});
it('keeps rendered KaTeX formulas visible in site.css when click-to-copy is turned off', async () => {
  const fsId = 'node:' + 'fs';
  const { readFileSync } = (await import(/* @vite-ignore */ fsId)) as {
    readFileSync: (path: string, encoding: string) => string;
  };
  const siteCss = readFileSync('src/pages/dag/site.css', 'utf8');
  expect(siteCss).not.toMatch(/data-dag-formula-off[\s\S]{0,120}display:\s*none/);
  expect(siteCss).toContain(':root:not([data-dag-formula-off])');
});
