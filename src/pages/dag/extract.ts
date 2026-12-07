import { uiText } from './locale';
import DOMPurify from 'dompurify';
import Turndown from 'turndown';
import type { Turn } from './gemini';
export interface ExportMessage {
  role: 'user' | 'assistant';
  id: string;
  time: string | null;
  html: string;
  markdown: string;
}
export interface Packet {
  title: string;
  messages: ExportMessage[];
  format: 'pdf' | 'png';
}
const chip =
  'source-inline-chips,source-inline-chip,sources-carousel-inline,browse-chip-list,browse-web-chip,inline-citation,source-footnote,source-list,[data-citation],[data-citation-id],[data-source-list],.citation-marker,.source-inline-chip-container,.sources-list,[data-testid="citation"],a[href^="#cite"],a[href^="#fn:"]';
const skip =
  'script,style,noscript,button,mat-icon,svg,[data-dag-ui],.code-block-decoration,.code-block-decoration-header,.cdk-visually-hidden,.visually-hidden,.sr-only,thinking-panel,[aria-hidden="true"],message-actions';
const tags = [
  'p',
  'div',
  'span',
  'section',
  'br',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'li',
  'strong',
  'b',
  'em',
  'i',
  's',
  'del',
  'a',
  'pre',
  'code',
  'blockquote',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'hr',
  'sub',
  'sup',
  'img',
];
function web(href: string | null) {
  if (!href) return '';
  try {
    const u = new URL(href, location.origin);
    return ['http:', 'https:'].includes(u.protocol) ? u.href : '';
  } catch {
    return '';
  }
}
const md = new Turndown({
  headingStyle: 'atx',
  codeBlockStyle: 'fenced',
  bulletListMarker: '-',
  emDelimiter: '*',
});
md.addRule('table', {
  filter: 'table',
  replacement: (_, el) => {
    const rows = [...(el as HTMLTableElement).rows].map((row) =>
      [...row.cells].map((c) => md.turndown(c).replace(/\|/g, '\\|').replace(/\n+/g, '<br>')),
    );
    if (!rows.length) return '';
    const width = Math.max(...rows.map((r) => r.length));
    const row = (cells: string[]) =>
      '| ' + Array.from({ length: width }, (_, i) => cells[i] ?? '').join(' | ') + ' |';
    return (
      '\n\n' +
      [row(rows[0]), row(Array(width).fill('---')), ...rows.slice(1).map(row)].join('\n') +
      '\n\n'
    );
  },
});
md.addRule('strikethrough', { filter: ['s', 'del'], replacement: (t) => '~~' + t + '~~' });
const escaped = md.escape.bind(md);
md.escape = (text) => escaped(text).replace(/\\\[(\d+)\\\]/g, '[$1]');
export function safeFragment(html: string) {
  return (
    DOMPurify.sanitize(html, {
      ALLOWED_TAGS: tags,
      ALLOWED_ATTR: ['href', 'src', 'alt', 'start', 'colspan', 'rowspan', 'class'],
      ALLOW_DATA_ATTR: false,
      RETURN_DOM_FRAGMENT: true,
    }) ?? document.createDocumentFragment()
  );
}
function embeddedImage(img: HTMLImageElement): string {
  if (!img.complete || !img.naturalWidth) return '';
  try {
    const ratio = Math.min(1, 1000 / img.naturalWidth, 1200 / img.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * ratio));
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } catch {
    return '';
  }
}
function linkSources(target: Map<string, string>, root: Element) {
  for (const a of [root, ...root.querySelectorAll('a[href]')]) {
    if (!a.matches('a[href]')) continue;
    const url = web(a.getAttribute('href'));
    if (url && !a.getAttribute('href')?.startsWith('#'))
      target.set(url, a.textContent?.trim() || url);
  }
}
function bibliography(root: HTMLElement, sources: Map<string, string>) {
  for (const h of root.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
    if (
      !/^(?:sources(?: cited)?|references|works cited|参考(?:资料|文献)|引用来源|来源)\s*[:：]?$/i.test(
        h.textContent?.trim() ?? '',
      )
    )
      continue;
    const rows: Element[] = [];
    for (
      let s = h.nextElementSibling;
      s && !s.matches('h1,h2,h3,h4,h5,h6');
      s = s.nextElementSibling
    ) {
      if (!s.querySelector('a[href]') && !s.matches('a[href]')) break;
      rows.push(s);
    }
    if (rows.length) {
      for (const el of rows) {
        linkSources(sources, el);
        el.remove();
      }
      h.remove();
    }
  }
}
export function reportRoot(doc = document) {
  return (
    [
      ...doc.querySelectorAll<HTMLElement>(
        'deep-research-immersive-panel :is(.markdown,.markdown-main-panel,message-content)',
      ),
    ]
      .filter((e) => !e.closest('thinking-panel'))
      .sort((a, b) => (b.textContent?.length ?? 0) - (a.textContent?.length ?? 0))[0] ?? null
  );
}
export function canvasRoot(doc = document) {
  return doc.querySelector<HTMLElement>(
    'immersive-editor .ProseMirror,[data-test-id="canvas-document"] .ProseMirror,.immersive-editor .ProseMirror',
  );
}
export function extract(root: HTMLElement, report?: 'clean' | 'sources') {
  const clone = root.cloneNode(true) as HTMLElement;
  const sources = new Map<string, string>();
  if (report) {
    const panel = root.closest('deep-research-immersive-panel');
    if (panel)
      for (const item of panel.querySelectorAll(
        chip + ',thinking-panel browse-web-chip a,[data-test-id="browse-chip-link"]',
      ))
        linkSources(sources, item);
    bibliography(clone, sources);
  }
  for (const el of clone.querySelectorAll(chip)) {
    linkSources(sources, el);
    if (!el.closest('pre,code')) el.remove();
  }
  for (const eq of clone.querySelectorAll('[data-math]')) {
    const tex = eq.getAttribute('data-math')?.trim();
    if (tex) {
      const f = eq.closest('.math-block,.math-display,.katex-display') ? '$$' : '$';
      eq.replaceWith(f + tex + f);
    }
  }
  for (const eq of clone.querySelectorAll('.katex')) {
    const tex = eq.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
    if (tex) {
      const f = eq.closest('.katex-display,.math-block,.math-display') ? '$$' : '$';
      eq.replaceWith(f + tex + f);
    }
  }
  for (const el of clone.querySelectorAll(skip)) el.remove();
  const originalImgs = [...root.querySelectorAll<HTMLImageElement>('img')];
  for (const img of clone.querySelectorAll('img')) {
    const url = web(img.getAttribute('src'));
    const original = originalImgs.find((o) => o.getAttribute('src') === img.getAttribute('src'));
    const data = original && embeddedImage(original);
    if (data) {
      img.src = data;
      if (url) img.setAttribute('data-original', url);
    } else if (url) {
      const a = document.createElement('a');
      a.href = url;
      a.textContent = img.alt || uiText('Image', '图片');
      img.replaceWith(a);
    } else img.remove();
  }
  for (const a of clone.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    const href = web(a.getAttribute('href'));
    if (href) a.href = href;
    else a.replaceWith(...a.childNodes);
  }
  if (report === 'sources' && sources.size) {
    const h = document.createElement('h2');
    h.textContent = uiText('Sources', '来源');
    const ol = document.createElement('ol');
    for (const [href, label] of sources) {
      const li = document.createElement('li'),
        a = document.createElement('a');
      a.href = href;
      a.textContent = label;
      li.append(a);
      ol.append(li);
    }
    clone.append(h, ol);
  }
  const plain = document.createElement('div');
  plain.append(safeFragment(clone.innerHTML));
  const html = plain.innerHTML;
  for (const [i, img] of [...plain.querySelectorAll('img')].entries()) {
    const source = clone.querySelectorAll('img')[i]?.getAttribute('data-original');
    if (source) img.src = source;
  }
  return { html, markdown: md.turndown(plain).trim(), sources: sources.size };
}
export function message(turn: Turn): ExportMessage {
  const { html, markdown } = extract(turn.body);
  return { id: turn.id, role: turn.role, time: turn.time, html, markdown };
}
export function markdownDoc(title: string, msgs: ExportMessage[]) {
  return (
    '# ' +
    title +
    '\n\n' +
    msgs
      .map(
        (m) => '## ' + (m.role === 'user' ? uiText('You', '你') : 'Gemini') + '\n\n' + m.markdown,
      )
      .join('\n\n') +
    '\n'
  );
}
