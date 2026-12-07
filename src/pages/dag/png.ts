import { uiText } from './locale';
import { Zlib } from 'fflate';
const signature = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  let v = i;
  for (let k = 0; k < 8; k++) v = v & 1 ? 0xedb88320 ^ (v >>> 1) : v >>> 1;
  return v >>> 0;
});
function chunk(type: string, bytes: Uint8Array) {
  const out = new Uint8Array(bytes.length + 12),
    v = new DataView(out.buffer);
  v.setUint32(0, bytes.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(bytes, 8);
  let crc = 0xffffffff;
  for (const b of out.subarray(4, -4)) crc = crcTable[(crc ^ b) & 255] ^ (crc >>> 8);
  v.setUint32(out.length - 4, (crc ^ 0xffffffff) >>> 0);
  return out;
}
// Stream scanlines into one PNG. The complete conversation never occupies one giant canvas.
export class PngRows {
  private readonly pieces: BlobPart[] = [signature];
  private readonly z: Zlib;
  private rows = 0;
  constructor(
    private width: number,
    private height: number,
  ) {
    if (
      !Number.isSafeInteger(width) ||
      !Number.isSafeInteger(height) ||
      width < 1 ||
      height < 1 ||
      height > 0x7fffffff
    )
      throw new Error(uiText('Invalid image dimensions', '图片尺寸无效'));
    const header = new Uint8Array(13),
      d = new DataView(header.buffer);
    d.setUint32(0, width);
    d.setUint32(4, height);
    header[8] = 8;
    header[9] = 6;
    this.pieces.push(chunk('IHDR', header));
    this.z = new Zlib({ level: 4 }, (bytes) => {
      if (bytes.length) this.pieces.push(chunk('IDAT', bytes));
    });
  }
  add(pixels: Uint8ClampedArray, rows: number) {
    const stride = this.width * 4;
    if (rows < 1 || pixels.length !== rows * stride || this.rows + rows > this.height)
      throw new Error(uiText('Invalid image tile dimensions', '图片分块尺寸错误'));
    const data = new Uint8Array(rows * (stride + 1));
    for (let i = 0; i < rows; i++)
      data.set(pixels.subarray(i * stride, (i + 1) * stride), i * (stride + 1) + 1);
    this.rows += rows;
    this.z.push(data, this.rows === this.height);
  }
  finish() {
    if (this.rows !== this.height)
      throw new Error(uiText('The image is incomplete', '长图未完整生成'));
    return new Blob([...this.pieces, chunk('IEND', new Uint8Array())], { type: 'image/png' });
  }
}
