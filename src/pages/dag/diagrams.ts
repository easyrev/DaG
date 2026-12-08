import { uiText } from './locale';
import { button, node, surface } from './ui';

const CODE_SELECTOR =
  'message-content pre code,.markdown pre code,code-block pre code,.markdown-main-panel pre code,section[data-test-id="model-response"] pre code';
const MERMAID_KEYWORD =
  /^\s*(?:flowchart|graph|sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|gantt|mindmap|pie|journey|timeline)\b/;

const owners = new Map<Element, { source: string; ui: HTMLElement }>();
const nonMermaidCache = new WeakMap<HTMLElement, string>();

export function locateDiagrams(scopeRoot: ParentNode = document) {
  for (const [block, entry] of owners) {
    if (!block.isConnected) {
      entry.ui.remove();
      owners.delete(block);
    }
  }
  const candidates =
    scopeRoot !== document && scopeRoot instanceof Element
      ? scopeRoot.querySelectorAll<HTMLElement>('pre code')
      : scopeRoot.querySelectorAll<HTMLElement>(CODE_SELECTOR);

  for (const code of candidates) {
    const block = code.closest<HTMLElement>('code-block') ?? code.closest('pre');
    if (!block) continue;
    const source = code.textContent ?? '';
    if (owners.get(block)?.source === source) continue;

    const lang = (
      code.dataset.language ||
      code.className.match(/(?:language|lang)-([\w-]+)/)?.[1] ||
      block.querySelector(
        '.code-block-decoration-label,.code-block-language,[data-test-id="code-block-language"],.code-block-decoration > span',
      )?.textContent ||
      ''
    )
      .trim()
      .toLowerCase();

    const cacheKey = `${lang}\0${source}`;
    if (nonMermaidCache.get(code) === cacheKey) continue;

    const isMermaid =
      lang === 'mermaid' ||
      ((!lang || /^(code|text|plaintext)$/.test(lang)) && MERMAID_KEYWORD.test(source));

    if (!isMermaid) {
      nonMermaidCache.set(code, cacheKey);
      continue;
    }

    nonMermaidCache.delete(code);
    owners.get(block)?.ui.remove();
    block.removeAttribute('data-dag-source-hidden');
    const s = surface('diagram'),
      entry = { source, ui: s.el };
    owners.set(block, entry);
    block.after(s.el);
    void Promise.all([import('pele/lazy'), import('dompurify')])
      .then(async ([pele, { default: purify }]) => {
        const { svg } = await pele.renderAsync(source, {
          responsive: true,
          links: false,
          images: false,
          fontFamily: "'Google Sans Flex', 'Google Sans', 'PingFang SC', system-ui, sans-serif",
          idPrefix: 'dag' + crypto.randomUUID().slice(0, 8),
        });
        if (!block.isConnected || owners.get(block) !== entry) return;
        const frag = purify.sanitize(svg, {
          USE_PROFILES: { svg: true, svgFilters: true },
          FORBID_TAGS: ['foreignObject', 'image', 'a', 'script'],
          RETURN_DOM_FRAGMENT: true,
        });
        if (!frag?.querySelector('svg')) throw Error();
        const panel = node('div', 'diagram'),
          bar = node('div', 'diagram-bar'),
          view = node('div', 'diagram-stage');
        view.append(frag);
        let raw = false;
        const toggle = button(
          uiText('View source', '查看源码'),
          () => {
            raw = !raw;
            block.toggleAttribute('data-dag-source-hidden', !raw);
            view.hidden = raw;
            const text = raw
              ? uiText('View diagram', '查看图表')
              : uiText('View source', '查看源码');
            toggle.querySelector('span')!.textContent = text;
            toggle.title = text;
            toggle.setAttribute('aria-label', text);
          },
          { icon: 'code' },
        );
        bar.append(node('span', 'diagram-tag', 'Mermaid'), toggle);
        panel.append(bar, view);
        s.root.append(panel);
        block.setAttribute('data-dag-source-hidden', '');
      })
      .catch(() => {
        if (owners.get(block) === entry) {
          block.removeAttribute('data-dag-source-hidden');
          s.el.remove();
        }
      });
  }
}

export function stopDiagrams() {
  for (const [block, item] of owners) {
    block.removeAttribute('data-dag-source-hidden');
    item.ui.remove();
  }
  owners.clear();
}
