import { uiLanguage, uiText } from './locale';
import type { ExportMessage } from './extract';
export async function renderAnswer(
  message: ExportMessage,
  assistant: 'Gemini' | 'ChatGPT' = 'Gemini',
) {
  // One offscreen document per extension profile. Queue simultaneous clipboard gestures from separate tabs.
  return navigator.locks.request('dag:answer-image', async () => {
    const path = 'src/pages/dag/image.html',
      contexts = await chrome.runtime.getContexts({
        contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
        documentUrls: [chrome.runtime.getURL(path)],
      });
    if (!contexts.length)
      await chrome.offscreen.createDocument({
        url: path,
        reasons: [chrome.offscreen.Reason.BLOBS],
        justification: uiText(
          'Render the selected response as a PNG for the clipboard.',
          '把用户选中的回答排版为剪贴板 PNG 图片。',
        ),
      });
    try {
      const reply = await chrome.runtime.sendMessage({
        target: 'dag-image',
        assistant,
        message,
        language: uiLanguage(),
      });
      if (!reply?.bytes)
        throw new Error(reply?.error || uiText('Image rendering did not finish', '图片渲染未完成'));
      return reply.bytes as string;
    } finally {
      await chrome.offscreen.closeDocument();
    }
  });
}
