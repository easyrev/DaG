import type { Assistant, ExportMessage } from '../dag/extract';
import { paper } from '../dag/paper';
import { raster } from '../dag/raster';

export async function renderAnswerImage(message: ExportMessage, assistant: Assistant) {
  const el = paper(document, '', [message], assistant);
  el.style.cssText = 'width:800px;margin:0;padding:32px';
  document.body.append(el);
  try {
    return await raster(el);
  } finally {
    el.remove();
  }
}
