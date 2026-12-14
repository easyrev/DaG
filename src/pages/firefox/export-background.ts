import type { ExportMessage, Packet } from '../dag/extract';
import { chatSite, sites } from '../shared/sites';
import printStyles from '../dag/print.css?inline';
import { forgetOutputTab, openOutputTab } from '../shared/output-tab';

declare const browser: typeof chrome;

async function renderImage(message: ExportMessage, assistant: 'Claude' | 'ChatGPT') {
  const { renderAnswerImage } = await import('../shared/answer-image');
  // Firefox's background page provides an extension-owned DOM for image layout.
  const style = document.createElement('style');
  style.textContent = printStyles;
  document.head.append(style);
  try {
    return await renderAnswerImage(message, assistant);
  } finally {
    style.remove();
  }
}

browser.runtime.onMessage.addListener((msg, sender) => {
  if (sender.id !== browser.runtime.id || !sender.tab) return;
  const site = chatSite(sender.url);
  if (!site) return;
  const assistant = sites[site].name;
  if (msg?.type === 'dag:' + site + ':output') {
    return openOutputTab({ ...(msg.packet as Packet), assistant }, browser, sender.tab.windowId);
  }
  if (msg?.type === 'dag:' + site + ':answer-image') return renderImage(msg.message, assistant);
});
browser.tabs.onRemoved.addListener((id) => {
  void forgetOutputTab(id, browser);
});
