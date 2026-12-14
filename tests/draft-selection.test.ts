import { afterEach, expect, it } from 'vitest';
import { applySelection, readSelection } from '../src/pages/dag/draft-selection';
import { composerText } from '../src/pages/dag/gemini';

function editor(html: string) {
  const root = document.createElement('div');
  root.setAttribute('contenteditable', 'true');
  root.dataset.testid = 'chat-input';
  root.innerHTML = html;
  document.body.append(root);
  return root;
}

afterEach(() => {
  window.getSelection()?.removeAllRanges();
  document.body.replaceChildren();
});

it('maps an inline line break and an empty Quill paragraph to the same offsets as restored text', () => {
  const root = editor('<p>甲<br><strong>乙</strong></p><p><br></p><p>丙</p>');
  root.className = 'ql-editor';
  const text = composerText(root);
  expect(text).toBe('甲\n乙\n\n丙');
  const sel = window.getSelection()!;
  sel.setBaseAndExtent(
    root.querySelector('strong')!.firstChild!,
    0,
    root.lastChild!.firstChild!,
    1,
  );
  expect(readSelection(root)).toEqual([2, 6]);
  applySelection(root, [2, 4], text.length);
  expect(sel.anchorNode).toBe(root.querySelector('strong')!.firstChild);
  expect(sel.anchorOffset).toBe(0);
  expect(sel.focusNode).toBe(root.children[1]);
  expect(sel.focusOffset).toBe(0);
});

it.each([
  ['<p><br></p>', ''],
  ['<p>\u200b</p>', ''],
  ['<p><span class="ql-cursor">\ufeff</span><br></p>', ''],
  ['<p>一</p><!----><p>二</p>', '一\n二'],
  ['<p><strong>一<br></strong>二</p>', '一\n二'],
  ['开头<div><br></div><div>结尾  </div>', '开头\n\n结尾  '],
  ['<p>第一行</p><p><br></p><p>  末尾</p><p><br></p>', '第一行\n\n  末尾\n'],
  ['<span>未</span><br>发送<br><br>', '未\n发送\n'],
  ['<p>\u200b👩‍💻<em> 在</em>线</p>', '👩‍💻 在线'],
])('preserves every text offset without a layout read for %s', (html, text) => {
  const root = editor(html);
  Object.defineProperty(root, 'innerText', {
    get: () => {
      throw new Error('Reading innerText can force layout');
    },
  });
  expect(composerText(root)).toBe(text);
  for (let i = 0; i <= text.length; i++) {
    applySelection(root, [i, i], text.length);
    expect(readSelection(root)).toEqual([i, i]);
  }
});

it('preserves a selection spanning an inline break when restored as separate paragraphs', () => {
  const root = editor('a<br>b<br>c');
  const sel = window.getSelection()!;
  sel.setBaseAndExtent(root.lastChild!, 1, root, 2);
  const saved = readSelection(root);
  expect(saved).toEqual([2, 5]);
  root.innerHTML = '<p>a</p><p>b</p><p>c</p>';
  applySelection(root, saved, 5);
  expect(sel.anchorNode).toBe(root.children[1].firstChild);
  expect(sel.anchorOffset).toBe(0);
  expect(sel.focusNode).toBe(root.children[2].firstChild);
  expect(sel.focusOffset).toBe(1);
});
