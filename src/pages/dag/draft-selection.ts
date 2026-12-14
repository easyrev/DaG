const blockNames = new Set(['P', 'DIV', 'LI', 'UL', 'OL', 'PRE', 'BLOCKQUOTE']);

// Visit text and DOM boundaries in document order. A paragraph boundary or
// inline BR counts as one character. A trailing BR is a caret placeholder.
// The same walk is used in both directions so a draft restored as <p> lines
// keeps its offsets even if the original editor used inline breaks.
function walkComposer(
  parent: Node,
  visit: (node: Node, offset: number, value: string) => boolean,
  inlineAfter = false,
): boolean {
  let index = 0;
  let previousBlock: boolean | undefined;
  for (let child = parent.firstChild; child; child = child.nextSibling, index++) {
    if (child.nodeType === Node.COMMENT_NODE) {
      if (visit(parent, index, '')) return true;
      continue;
    }
    const block = blockNames.has(child.nodeName);
    const boundary = previousBlock !== undefined && (block || previousBlock);
    const followed =
      !block && (child.nextSibling ? !blockNames.has(child.nextSibling.nodeName) : inlineAfter);
    const br = child.nodeName === 'BR' && followed;
    if (visit(parent, index, boundary || br ? '\n' : '')) return true;
    previousBlock = block;
    if (child.nodeType === Node.TEXT_NODE) {
      const raw = child.nodeValue!;
      // Skip editor caret placeholders, preserving embedded joiners and spaces.
      const skip = /^[\u200b\ufeff]+/.exec(raw)?.[0].length ?? 0;
      if (visit(child, skip, raw.slice(skip))) return true;
    } else if (child.nodeType === Node.ELEMENT_NODE && child.nodeName !== 'BR') {
      if (walkComposer(child, visit, followed)) return true;
    }
  }
  return visit(parent, index, '');
}

export function composerText(el: HTMLElement | undefined): string {
  if (!el) return '';
  if (el instanceof HTMLTextAreaElement) return el.value;
  let text = '';
  walkComposer(el, (_node, _offset, value) => {
    text += value;
    return false;
  });
  return text;
}

export function readSelection(el: HTMLElement): [number, number] | undefined {
  if (el instanceof HTMLTextAreaElement) {
    if (document.activeElement !== el) return undefined;
    return [el.selectionStart, el.selectionEnd];
  }
  const sel = window.getSelection();
  if (!sel?.rangeCount) return undefined;
  const { startContainer, startOffset, endContainer, endOffset, commonAncestorContainer } =
    sel.getRangeAt(0);
  if (!el.contains(commonAncestorContainer)) return undefined;
  let total = 0;
  let start: number | undefined;
  let end: number | undefined;
  walkComposer(el, (node, offset, value) => {
    const text = node.nodeType === Node.TEXT_NODE;
    if (node === startContainer && (text || startOffset === offset))
      start = total + Math.max(0, startOffset - offset);
    if (node === endContainer && (text || endOffset === offset)) {
      end = total + Math.max(0, endOffset - offset);
      return true;
    }
    total += value.length;
    return false;
  });
  return start === undefined || end === undefined ? undefined : [start, end];
}

function pointInEditor(el: HTMLElement, remaining: number): [Node, number] {
  let point: [Node, number] = [el, el.childNodes.length];
  walkComposer(el, (node, offset, value) => {
    if (node.nodeType === Node.TEXT_NODE && remaining <= value.length) {
      point = [node, offset + remaining];
      return true;
    }
    if (
      remaining === 0 &&
      (value || !node.hasChildNodes() || node.childNodes[offset]?.nodeName === 'BR')
    ) {
      point = [node, offset];
      return true;
    }
    remaining -= value.length;
    return false;
  });
  return point;
}

export function applySelection(
  el: HTMLElement,
  selection: [number, number] | undefined,
  textLen: number,
) {
  if (!selection) return;
  const start = Math.max(0, Math.min(selection[0], textLen));
  const end = Math.max(start, Math.min(selection[1], textLen));
  if (el instanceof HTMLTextAreaElement) {
    el.setSelectionRange(start, end);
    return;
  }
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  range.setStart(...pointInEditor(el, start));
  if (start === end) range.collapse(true);
  else range.setEnd(...pointInEditor(el, end));
  sel.removeAllRanges();
  sel.addRange(range);
}

export function sameSelection(a?: [number, number], b?: [number, number]) {
  return (a?.[0] ?? -1) === (b?.[0] ?? -1) && (a?.[1] ?? -1) === (b?.[1] ?? -1);
}
