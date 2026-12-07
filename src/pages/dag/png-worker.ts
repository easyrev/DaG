import { uiText } from './locale';
import { PngRows } from './png';
let encoder: PngRows | undefined;
self.onmessage = (
  e: MessageEvent<{
    width: number;
    height: number;
    rows?: number;
    pixels?: Uint8ClampedArray;
    done?: boolean;
  }>,
) => {
  try {
    const m = e.data;
    if (m.done) {
      if (!encoder) throw Error(uiText('Image has not been generated yet', '图片尚未生成'));
      self.postMessage({ blob: encoder.finish() });
      encoder = undefined;
      return;
    }
    encoder ??= new PngRows(m.width, m.height);
    encoder.add(m.pixels!, m.rows!);
    self.postMessage({ ok: true });
  } catch (e) {
    self.postMessage({ error: String(e) });
  }
};
