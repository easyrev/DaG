import type { ExportMessage } from '../dag/extract';
import { request } from '../dag/runtime';

export function copyImage(read: () => ExportMessage) {
  const image = Promise.resolve()
    .then(() => request<string>('image', { message: read() }))
    .then((encoded) => {
      const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
      return new Blob([bytes], { type: 'image/png' });
    });
  return navigator.clipboard.write([new ClipboardItem({ 'image/png': image })]);
}
