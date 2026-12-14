import { setLanguagePreference } from './locale';
import { localizePage } from './localize-page';
import type { ExportMessage } from './extract';
import { renderAnswerImage } from '../shared/answer-image';

async function encode(message: ExportMessage, assistant: 'Gemini' | 'ChatGPT') {
  const blob = await renderAnswerImage(message, assistant);
  return new Promise<string>((resolve, reject) => {
    const read = new FileReader();
    read.onload = () => resolve(String(read.result).split(',')[1]);
    read.onerror = () => reject(read.error);
    read.readAsDataURL(blob);
  });
}
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg.target !== 'dag-image' || sender.id !== chrome.runtime.id || sender.tab) return;
  setLanguagePreference(msg.language);
  localizePage();
  void encode(msg.message, msg.assistant).then(
    (bytes) => reply({ bytes }),
    (e) => reply({ error: String(e) }),
  );
  return true;
});
