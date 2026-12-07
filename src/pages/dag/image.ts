import { setLanguagePreference } from './locale';
import { localizePage } from './localize-page';
import type { ExportMessage } from './extract';
import { paper } from './paper';
import { raster } from './raster';

async function encode(message: ExportMessage) {
  const el = paper(document, '', [message]);
  el.style.cssText = 'width:800px;margin:0;padding:32px';
  document.body.append(el);
  try {
    const blob = await raster(el);
    return await new Promise<string>((resolve, reject) => {
      const read = new FileReader();
      read.onload = () => resolve(String(read.result).split(',')[1]);
      read.onerror = () => reject(read.error);
      read.readAsDataURL(blob);
    });
  } finally {
    el.remove();
  }
}
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg.target !== 'dag-image' || sender.id !== chrome.runtime.id || sender.tab) return;
  setLanguagePreference(msg.language);
  localizePage();
  void encode(msg.message).then(
    (bytes) => reply({ bytes }),
    (e) => reply({ error: String(e) }),
  );
  return true;
});
