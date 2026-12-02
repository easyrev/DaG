import { describe, expect, it } from 'vitest';
import { unzlibSync } from 'fflate';
import { extract, reportRoot, canvasRoot, markdownDoc, message } from '../src/pages/dag/extract';
import { turns, parseTime } from '../src/pages/dag/gemini';
import { PngRows } from '../src/pages/dag/png';
describe('Gemini document exports', () => {
  it('drops semantic citations and a bibliography from a clean report, keeping ordinary links, code and tables', () => {
    document.body.innerHTML =
      '<deep-research-immersive-panel><thinking-panel><div class="markdown">private thought</div><browse-web-chip><a href="https://source.test/">Reference</a></browse-web-chip></thinking-panel><div class="markdown"><h1>报告</h1><p>正文 [1] <a href="https://ordinary.test/">普通链接</a><source-inline-chip><a href="https://source.test/">citation</a></source-inline-chip></p><pre><code class="language-js">[1] **raw**</code></pre><table><tr><th>A</th></tr><tr><td>x|y</td></tr></table><h2>参考文献</h2><ol><li><a href="https://second.test/">第二份资料</a></li></ol></div></deep-research-immersive-panel>';
    const root = reportRoot()!;
    const clean = extract(root, 'clean'),
      sourced = extract(root, 'sources');
    expect(clean.markdown).toContain('[普通链接](https://ordinary.test/)');
    expect(clean.markdown).toMatch(/正文 \[1\]/);
    expect(clean.markdown).toContain('[1] **raw**');
    expect(clean.markdown).toContain('| A |');
    expect(clean.markdown).not.toMatch(/citation|source.test|second.test|private thought|参考文献/);
    expect(sourced.sources).toBe(2);
    expect(sourced.markdown.match(/https:\/\/source.test/g)).toHaveLength(1);
    expect(sourced.markdown).toContain('https://second.test/');
  });
  it('uses the document editor, keeps semantic Markdown and emits only the selected messages', () => {
    document.body.innerHTML =
      '<immersive-editor><div class="ProseMirror"><h2>文稿</h2><p><strong>重点</strong></p></div></immersive-editor><div class="share-turn-viewer"><user-query><div class="query-text">仅作提问</div></user-query><response-container><message-content><p>回答</p><button>控件</button></message-content></response-container></div>';
    expect(extract(canvasRoot()!).markdown).toBe('## 文稿\n\n**重点**');
    const all = turns();
    expect(all.map((t) => t.role)).toEqual(['user', 'assistant']);
    expect(markdownDoc('主题', [message(all[1])])).toBe('# 主题\n\n## Gemini\n\n回答\n');
  });
  it('uses explicit host time metadata and rejects an absent value', () => {
    expect(parseTime('1700000000')).toBe('2023-11-14T22:13:20.000Z');
    expect(parseTime(null)).toBeNull();
  });
  it('produces one valid PNG from rows across a canvas boundary', async () => {
    const height = 33000,
      rows = new PngRows(1, height);
    for (let y = 0; y < height; y += 1000) {
      const h = Math.min(1000, height - y);
      const rgba = new Uint8ClampedArray(h * 4);
      for (let n = 0; n < h; n++) {
        rgba[n * 4] = Math.floor(y / 1000);
        rgba[n * 4 + 3] = 255;
      }
      rows.add(rgba, h);
    }
    const blob = rows.finish();
    const reader = new FileReader();
    const bytes = await new Promise<Uint8Array>((resolve, reject) => {
      reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
      reader.onerror = reject;
      reader.readAsArrayBuffer(blob);
    });
    const view = new DataView(bytes.buffer);
    expect(view.getUint32(20)).toBe(height);
    const data = [];
    for (let offset = 8; offset < bytes.length;) {
      const n = view.getUint32(offset);
      if (String.fromCharCode(...bytes.slice(offset + 4, offset + 8)) === 'IDAT')
        data.push(...bytes.slice(offset + 8, offset + 8 + n));
      offset += n + 12;
    }
    const decoded = unzlibSync(Uint8Array.from(data));
    expect(decoded.length).toBe(height * 5);
    expect(decoded.slice(-5)).toEqual(Uint8Array.of(0, 32, 0, 0, 255));
  });
});
