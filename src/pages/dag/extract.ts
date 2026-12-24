import { uiText } from './locale';
import DOMPurify from 'dompurify';
import Turndown from 'turndown';
import type { Turn } from './gemini';
export interface ExportAttachment {
  kind: 'image';
  alt: string;
  src: string;
  dataUrl?: string;
}
export interface ExportMessage {
  role: 'user' | 'assistant';
  id: string;
  time: string | null;
  html: string;
  markdown: string;
  zipMarkdown?: string;
  files?: { name: string; src?: string }[];
  messageIds?: string[];
  attachments?: ExportAttachment[];
}
export type Assistant = 'Claude' | 'Gemini' | 'ChatGPT';
export interface Packet {
  title: string;
  assistant?: Assistant;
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
const imageSkipAncestor =
  '[data-dag-ui],[aria-hidden="true"],[role="toolbar"],[data-testid="message-actions"],[data-testid="user-message-actions"],[data-message-action-bar],message-actions,thinking-panel,deep-research-immersive-panel,immersive-editor,source-inline-chip,sources-carousel-inline,browse-web-chip,[data-testid*="avatar"],[data-test-id*="avatar"],.avatar,.user-avatar,.favicon';
const attOrigin = 'https://dag-att.invalid/';
function web(href: string | null) {
  if (!href) return '';
  try {
    const u = new URL(href, location.origin);
    return ['http:', 'https:'].includes(u.protocol) ? u.href : '';
  } catch {
    return '';
  }
}
function imageSource(raw: string | null) {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^data:image\//i.test(trimmed)) return trimmed;
  try {
    const u = new URL(trimmed, location.href);
    return ['http:', 'https:', 'blob:'].includes(u.protocol) ? u.href : '';
  } catch {
    return '';
  }
}
export function isContentImage(img: HTMLImageElement, allowReportPanels = false) {
  const skipSelector = allowReportPanels
    ? imageSkipAncestor.replace(',deep-research-immersive-panel,immersive-editor', '')
    : imageSkipAncestor;
  if (
    (import.meta.env.MODE !== 'firefox' && img.matches('.luminous-file-icon')) ||
    img.closest(skipSelector)
  )
    return false;
  if (img.getAttribute('role') === 'presentation') return false;
  const src = imageSource(img.getAttribute('src'));
  if (!src) return false;
  const alt = (img.getAttribute('alt') ?? '').trim();
  if (/^(?:user|assistant|profile|account)\s+avatar$/i.test(alt) || /\bfavicon\b/i.test(alt))
    return false;
  if (/^https:\/\/lh\d+\.googleusercontent\.com\/a\//i.test(src)) return false;
  if (
    img.naturalWidth > 0 &&
    img.naturalHeight > 0 &&
    img.naturalWidth <= 36 &&
    img.naturalHeight <= 36
  )
    return false;
  return true;
}
export function collectExtraImages(
  container: HTMLElement,
  parts: readonly HTMLElement[],
  isOwned?: (img: HTMLImageElement) => boolean,
) {
  const before: HTMLImageElement[] = [];
  const after: HTMLImageElement[] = [];
  const anchor = parts[0] ?? null;
  for (const img of container.querySelectorAll<HTMLImageElement>('img')) {
    if (parts.some((part) => part.contains(img))) continue;
    if (isOwned && !isOwned(img)) continue;
    if (!isContentImage(img)) continue;
    if (anchor && anchor.compareDocumentPosition(img) & Node.DOCUMENT_POSITION_PRECEDING) {
      before.push(img);
    } else {
      after.push(img);
    }
  }
  return { before, after };
}
function imagePlaceholderLabel(alt: string) {
  const fallback = uiText('Image', '图片');
  return !alt || alt === fallback ? `[${fallback}]` : `[${fallback}: ${alt}]`;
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
md.addRule('imagePlaceholder', {
  filter: (el) => el.nodeName === 'IMG' && !el.getAttribute('src'),
  replacement: (_, el) => imagePlaceholderLabel((el as HTMLImageElement).alt?.trim() ?? ''),
});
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
export function extract(
  root: HTMLElement,
  report?: 'clean' | 'sources',
  liveImages?: HTMLImageElement[],
) {
  const clone = root.cloneNode(true) as HTMLElement;
  const sources = new Map<string, string>();
  const allowReportPanels = Boolean(report);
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
  for (const el of clone.querySelectorAll(skip)) {
    if (
      el.tagName === 'BUTTON' &&
      !el.closest('thinking-panel,message-actions,[aria-hidden="true"],[data-dag-ui]')
    ) {
      const imgs = [...el.querySelectorAll<HTMLImageElement>('img')].filter((img) =>
        isContentImage(img, allowReportPanels),
      );
      if (imgs.length) {
        const block = el.ownerDocument.createElement('p');
        block.append(...imgs);
        el.replaceWith(block);
        continue;
      }
    }
    el.remove();
  }
  const originalImgs = liveImages ?? [...root.querySelectorAll<HTMLImageElement>('img')];
  const usedOriginals = new Set<HTMLImageElement>();
  const attachments: ExportAttachment[] = [];
  for (const img of clone.querySelectorAll<HTMLImageElement>('img')) {
    const rawSrc = img.getAttribute('src');
    const src = imageSource(rawSrc);
    const original = originalImgs.find(
      (o) =>
        !usedOriginals.has(o) &&
        (o.getAttribute('src') === rawSrc || (src && imageSource(o.getAttribute('src')) === src)),
    );
    if (original) usedOriginals.add(original);
    if (
      !src ||
      !isContentImage(img, allowReportPanels) ||
      (original && !isContentImage(original, allowReportPanels))
    ) {
      img.remove();
      continue;
    }
    const alt = img.alt?.trim() || uiText('Image', '图片');
    const dataUrl = /^data:image\//i.test(src) ? src : original ? embeddedImage(original) : '';
    const idx = attachments.length;
    attachments.push({ kind: 'image', alt, src, ...(dataUrl ? { dataUrl } : {}) });
    img.setAttribute('src', attOrigin + idx);
    img.setAttribute('alt', alt);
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
  if (!attachments.length) {
    return { html: plain.innerHTML, markdown: md.turndown(plain).trim(), sources: sources.size };
  }
  const attachmentOf = (img: Element) => {
    const src = img.getAttribute('src') ?? '';
    if (!src.startsWith(attOrigin)) return null;
    const idx = Number(src.slice(attOrigin.length));
    return Number.isInteger(idx) && attachments[idx] ? { idx, att: attachments[idx] } : null;
  };
  const plainForHtml = plain.cloneNode(true) as HTMLDivElement;
  for (const img of plainForHtml.querySelectorAll('img')) {
    const entry = attachmentOf(img);
    if (!entry) continue;
    const { att } = entry;
    const webUrl = web(att.src);
    if (att.dataUrl) {
      img.setAttribute('src', att.dataUrl);
    } else if (webUrl) {
      const a = document.createElement('a');
      a.href = webUrl;
      a.textContent = att.alt;
      img.replaceWith(a);
    } else {
      img.remove();
    }
  }
  const html = plainForHtml.innerHTML;

  const plainForMd = plain.cloneNode(true) as HTMLDivElement;
  for (const img of plainForMd.querySelectorAll('img')) {
    const entry = attachmentOf(img);
    if (!entry) continue;
    const { att } = entry;
    const webUrl = web(att.src);
    if (webUrl && att.dataUrl) {
      img.setAttribute('src', webUrl);
    } else if (webUrl) {
      const a = document.createElement('a');
      a.href = webUrl;
      a.textContent = att.alt;
      img.replaceWith(a);
    } else {
      img.removeAttribute('src');
    }
  }
  const markdown = md.turndown(plainForMd).trim();

  for (const img of plain.querySelectorAll('img')) {
    const entry = attachmentOf(img);
    if (entry) img.setAttribute('src', 'dag-attachment:' + entry.idx);
  }
  const zipMarkdown = md.turndown(plain).trim();

  return { html, markdown, zipMarkdown, attachments, sources: sources.size };
}
export function message(turn: Turn): ExportMessage {
  const parts = [turn.body];
  const extra =
    turn.body === turn.el ? { before: [], after: [] } : collectExtraImages(turn.el, parts);
  if (!extra.before.length && !extra.after.length) {
    const { html, markdown, zipMarkdown, attachments } = extract(turn.body);
    return {
      id: turn.id,
      role: turn.role,
      time: turn.time,
      html,
      markdown,
      ...(attachments ? { zipMarkdown, attachments } : {}),
    };
  }
  const doc = turn.el.ownerDocument;
  const container = doc.createElement('div');
  const appendImg = (img: HTMLImageElement) => {
    const p = doc.createElement('p');
    p.append(img.cloneNode(true));
    container.append(p);
  };
  for (const img of extra.before) appendImg(img);
  container.append(turn.body.cloneNode(true));
  for (const img of extra.after) appendImg(img);
  const liveImages = [
    ...extra.before,
    ...turn.body.querySelectorAll<HTMLImageElement>('img'),
    ...extra.after,
  ];
  const { html, markdown, zipMarkdown, attachments } = extract(container, undefined, liveImages);
  return {
    id: turn.id,
    role: turn.role,
    time: turn.time,
    html,
    markdown,
    ...(attachments ? { zipMarkdown, attachments } : {}),
  };
}
export function markdownDoc(title: string, msgs: ExportMessage[], assistant = 'Gemini') {
  return (
    '# ' +
    title +
    '\n\n' +
    msgs
      .map(
        (m) => '## ' + (m.role === 'user' ? uiText('You', '你') : assistant) + '\n\n' + m.markdown,
      )
      .join('\n\n') +
    '\n'
  );
}
