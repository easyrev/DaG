import { watchLanguage } from './language-setting';
import { localizePage } from './localize-page';
import { uiText } from './locale';
import { getPacket } from './packets';
import { paper } from './paper';
import { saveFile } from './ui';

const b = document.querySelector('button')!,
  status = document.querySelector('[role="status"]')!;
async function main() {
  await watchLanguage();
  localizePage();
  const packet = await getPacket(location.hash.slice(1));
  if (!packet)
    throw new Error(
      uiText(
        'This export expired. Return to the chat and select the messages again.',
        '这份导出已过期，请回到对话重新选择',
      ),
    );
  document.title = packet.title;
  const el = paper(document, packet.title, packet.messages, packet.assistant);
  document.querySelector('main')!.append(el);
  b.disabled = false;
  b.textContent =
    packet.format === 'pdf'
      ? uiText('Print / Save PDF', '打印 / 保存 PDF')
      : uiText('Download PNG', '下载 PNG 长图');
  async function generate() {
    if (b.disabled) return;
    b.disabled = true;
    let worker: Worker | undefined;
    try {
      if (packet!.format === 'pdf') {
        await Promise.all([...el.querySelectorAll('img')].map((i) => i.decode().catch(() => {})));
        window.print();
        return;
      }
      const { raster } = await import('./raster');
      try {
        worker = new Worker(new URL('./png-worker.ts', import.meta.url), { type: 'module' });
      } catch {
        /* The same encoder also works on the export page. */
      }
      const blob = await raster(el, worker, (n, total) => {
        status.textContent =
          uiText('Generating image: ', '正在生成 ') + Math.round((n * 100) / total) + '%';
      });
      saveFile(packet!.title + '.png', blob);
      status.textContent = uiText('Image ready', '长图已生成');
    } catch (e) {
      status.textContent = String(e);
    } finally {
      worker?.terminate();
      b.disabled = false;
    }
  }
  b.onclick = () => void generate();
  await generate();
}
void main().catch((e) => {
  status.textContent = String(e);
});
