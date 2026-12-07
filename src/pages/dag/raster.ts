import { uiText } from './locale';
import html2canvas from 'html2canvas';
import { PngRows } from './png';

class WorkerEncoder {
  private error: Error | null = null;
  private rejectActive: ((reason: Error) => void) | undefined;
  constructor(readonly worker: Worker) {
    const fail = (message: string) => {
      this.error = new Error(message);
      this.rejectActive?.(this.error);
    };
    worker.onerror = (e) =>
      fail(e.message || uiText('Image encoder did not start', '图片编码线程未启动'));
    worker.onmessageerror = () =>
      fail(uiText('Could not read the image encoder response', '图片编码线程返回的数据无法读取'));
  }
  send(data: Record<string, unknown>, transfer: Transferable[] = []): Promise<{ blob?: Blob }> {
    if (this.error) return Promise.reject(this.error);
    return new Promise((resolve, reject) => {
      const finish = () => {
        clearTimeout(timer);
        this.rejectActive = undefined;
      };
      this.rejectActive = (reason) => {
        finish();
        reject(reason);
      };
      const timer = window.setTimeout(
        () =>
          this.rejectActive?.(
            new Error(uiText('Image encoder did not respond', '图片编码线程未响应')),
          ),
        30000,
      );
      this.worker.onmessage = (e) => {
        finish();
        if (e.data.error) reject(new Error(e.data.error));
        else resolve(e.data);
      };
      try {
        this.worker.postMessage(data, transfer);
      } catch (e) {
        finish();
        reject(e);
      }
    });
  }
}
type Progress = (done: number, total: number) => void;
export async function raster(el: HTMLElement, worker?: Worker, progress?: Progress): Promise<Blob> {
  // Listen before layout or image decoding: worker startup may fail during either await.
  const remote = worker ? new WorkerEncoder(worker) : null;
  await Promise.all([...el.querySelectorAll('img')].map((i) => i.decode().catch(() => {})));
  const box = el.getBoundingClientRect(),
    width = Math.ceil(box.width),
    height = Math.ceil(box.height);
  if (!width || !height)
    throw new Error(uiText('The export page layout is not ready yet', '导出页面尚未完成排版'));
  const stream = remote ? null : new PngRows(width, height);
  for (let y = 0; y < height; y += 1536) {
    const rows = Math.min(1536, height - y);
    const canvas = await html2canvas(el, {
      width,
      height: rows,
      y,
      scale: 1,
      backgroundColor: '#ffffff',
      logging: false,
      windowWidth: el.ownerDocument.documentElement.clientWidth,
      scrollX: 0,
      scrollY: 0,
    });
    const pixels = canvas.getContext('2d')!.getImageData(0, 0, width, rows).data;
    canvas.width = 1;
    canvas.height = 1;
    if (remote) {
      try {
        await remote.send({ width, height, rows, pixels }, [pixels.buffer]);
      } catch {
        worker!.terminate();
        return raster(el, undefined, progress);
      }
    } else stream!.add(pixels, rows);
    progress?.(y + rows, height);
  }
  if (!remote) return stream!.finish();
  try {
    return (await remote.send({ done: true })).blob!;
  } catch {
    worker!.terminate();
    return raster(el, undefined, progress);
  }
}
