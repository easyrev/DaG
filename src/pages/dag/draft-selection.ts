function isBlockLineEditor(el: HTMLElement) {
  return (
    el.matches('.ql-editor') &&
    el.children.length > 0 &&
    [...el.children].every((c) => c.matches('p,div'))
  );
}
function isEmptyLine(line: Element) {
  return line.childNodes.length === 1 && line.firstChild?.nodeName === 'BR';
}
function offsetWithinNode(root: Node, target: Node, targetOffset: number): number | null {
  if (root === target) {
    if (root.nodeType === Node.TEXT_NODE) return targetOffset;
    let total = 0;
    const limit = Math.min(targetOffset, root.childNodes.length);
    for (let i = 0; i < limit; i++) total += (root.childNodes[i].textContent ?? '').length;
    return total;
  }
  if (!root.contains(target)) return null;
  let total = 0;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    if (node === target) return total + targetOffset;
    total += (node.textContent ?? '').length;
  }
  if (target.nodeType === Node.ELEMENT_NODE) {
    const range = document.createRange();
    range.setStart(root, 0);
    range.setEnd(target, Math.min(targetOffset, target.childNodes.length));
    return range.toString().length;
  }
  return null;
}
function offsetInEditor(el: HTMLElement, target: Node, targetOffset: number): number | null {
  if (!el.contains(target)) return null;
  if (isBlockLineEditor(el)) {
    const lines = [...el.children];
    if (target === el) {
      let total = 0;
      const limit = Math.min(targetOffset, lines.length);
      for (let i = 0; i < limit; i++) {
        if (i > 0) total += 1;
        total += isEmptyLine(lines[i]) ? 0 : (lines[i].textContent ?? '').length;
      }
      return total;
    }
    let total = 0;
    for (let i = 0; i < lines.length; i++) {
      if (i > 0) total += 1;
      const line = lines[i];
      if (line === target || line.contains(target)) {
        if (isEmptyLine(line)) return total;
        const inner = offsetWithinNode(line, target, targetOffset);
        return inner === null ? total : total + inner;
      }
      total += isEmptyLine(line) ? 0 : (line.textContent ?? '').length;
    }
    return total;
  }
  return offsetWithinNode(el, target, targetOffset);
}
export function readSelection(el: HTMLElement): [number, number] | undefined {
  if (el instanceof HTMLTextAreaElement) {
    if (document.activeElement !== el) return undefined;
    return [el.selectionStart ?? 0, el.selectionEnd ?? 0];
  }
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || !sel.anchorNode || !sel.focusNode) return undefined;
  const start = offsetInEditor(el, sel.anchorNode, sel.anchorOffset);
  const end = offsetInEditor(el, sel.focusNode, sel.focusOffset);
  if (start === null || end === null) return undefined;
  return start <= end ? [start, end] : [end, start];
}
function pointInNode(root: Node, offset: number): [Node, number] {
  let remaining = Math.max(0, offset);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let lastText: Node | null = null;
  let node: Node | null;
  while ((node = walker.nextNode())) {
    lastText = node;
    const len = (node.textContent ?? '').length;
    if (remaining <= len) return [node, remaining];
    remaining -= len;
  }
  if (lastText) return [lastText, (lastText.textContent ?? '').length];
  return [root, 0];
}
function pointInEditor(el: HTMLElement, offset: number): [Node, number] {
  let remaining = Math.max(0, offset);
  if (isBlockLineEditor(el)) {
    const lines = [...el.children];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const len = isEmptyLine(line) ? 0 : (line.textContent ?? '').length;
      if (remaining <= len || i === lines.length - 1) {
        if (isEmptyLine(line)) return [line, 0];
        return pointInNode(line, Math.min(remaining, len));
      }
      remaining -= len + 1;
    }
  }
  return pointInNode(el, remaining);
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
  const [startNode, startOffset] = pointInEditor(el, start);
  const [endNode, endOffset] = pointInEditor(el, end);
  const range = document.createRange();
  range.setStart(startNode, startOffset);
  range.setEnd(endNode, endOffset);
  sel.removeAllRanges();
  sel.addRange(range);
}
export function sameSelection(a?: [number, number], b?: [number, number]) {
  return (a?.[0] ?? -1) === (b?.[0] ?? -1) && (a?.[1] ?? -1) === (b?.[1] ?? -1);
}
