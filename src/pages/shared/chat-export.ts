import { uiText } from '../dag/locale';
import { dialog } from '../dag/ui';
import { showConversationActions } from './export-dialog';
import { extensionApi, sites, type ChatId } from './sites';
import type { ExportMessage, Packet } from '../dag/extract';

interface ExportActions {
  output(packet: Packet): Promise<unknown>;
  copyImage(read: () => ExportMessage): Promise<void>;
}

function firefoxActions(site: ChatId): ExportActions {
  const { runtime } = extensionApi();
  return {
    output: (packet) => runtime.sendMessage({ type: 'dag:' + site + ':output', packet }),
    copyImage: (read) => {
      // Claim the clipboard activation while Firefox renders the PNG asynchronously.
      const blob = runtime.sendMessage({ type: 'dag:' + site + ':answer-image', message: read() });
      return navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    },
  };
}

export async function openChatExport(
  site: ChatId,
  read: () => Promise<{ title: string; messages: ExportMessage[] }>,
  actions = firefoxActions(site),
) {
  const path = location.pathname;
  const { title, messages } = await read();
  if (location.pathname !== path)
    throw new Error(
      uiText('The chat changed. Reopen the export dialog.', '对话已切换，请重新打开导出'),
    );
  if (!messages.length)
    throw new Error(uiText('There are no messages to export yet.', '当前对话还没有可导出的消息。'));
  const d = dialog(uiText('Export chat', '导出对话'), { wide: true });
  showConversationActions(d, {
    title,
    assistant: sites[site].name,
    rows: messages.map((m) => ({
      role: m.role,
      preview: m.markdown || m.files?.map((f) => f.name).join(', ') || uiText('[Image]', '[图片]'),
      attachments: m.attachments?.length ?? 0,
      read: () => m,
    })),
    ...actions,
  });
}
