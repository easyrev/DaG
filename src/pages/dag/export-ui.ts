import { fileCards } from '../shared/export-files';
import { copyImage } from '../shared/chrome-export';
import { showConversationActions, textFile } from '../shared/export-dialog';
import { uiText } from './locale';
import { request } from './bridge';
import { canvasRoot, extract, isContentImage, message, reportRoot } from './extract';
import { currentRef, questionText, turns } from './gemini';
import { button, dialog, node, notice } from './ui';

export function exportDialog(route: string) {
  const path = location.pathname,
    all = turns(),
    report = reportRoot(),
    canvas = canvasRoot();
  const title =
    currentRef(route)?.title ||
    document.title.replace(/\s*[-–]\s*Gemini$/, '') ||
    uiText('Gemini chat', 'Gemini 对话');
  const d = dialog(uiText('Export chat', '导出对话'), { wide: true });
  showConversationActions(d, {
    title,
    assistant: 'Gemini',
    rows: all.map((turn) => {
      const files = fileCards(turn.el);
      const attachments = [...turn.el.querySelectorAll<HTMLImageElement>('img')].filter((img) =>
        isContentImage(img),
      ).length;
      const text =
        turn.role === 'user' ? questionText(turn.el) : (turn.body.textContent ?? '').trim();
      return {
        role: turn.role,
        preview:
          text ||
          files.map((f) => f.name).join(', ') ||
          (attachments ? uiText('[Image]', '[图片]') : ''),
        attachments,
        read() {
          if (!turn.el.isConnected)
            throw new Error(
              uiText(
                'Some messages reloaded. Reopen the export dialog.',
                '部分消息已重新加载，请重新打开导出',
              ),
            );
          return { ...message(turn), files };
        },
      };
    }),
    output: (packet) => request('output', { packet }),
    copyImage,
  });

  if (report) {
    if (all.length) d.body.append(node('div', 'dialog-divider'));
    const reportTitle = report.querySelector('h1,h2')?.textContent?.trim() || 'Deep Research';
    const reportActions = node('div', 'export-actions');
    for (const [mode, label] of [
      ['clean', uiText('Export report without sources', '导出干净版报告')],
      ['sources', uiText('Export report with sources', '导出报告与来源')],
    ] as const)
      reportActions.append(
        button(
          label,
          () => {
            if (!report.isConnected || path !== location.pathname)
              throw new Error(uiText('Reopen the report', '请重新打开报告'));
            const result = extract(report, mode);
            textFile(
              reportTitle + (mode === 'clean' ? '' : uiText(' (with sources)', '（附来源）')),
              result.markdown + '\n',
            );
            d.close();
            if (mode === 'sources' && !result.sources)
              notice(
                uiText(
                  'No source links are available on this page',
                  '本页没有公开可读取的来源链接',
                ),
              );
          },
          { icon: 'export', cls: mode === 'clean' ? 'primary' : 'secondary' },
        ),
      );
    d.body.append(reportActions);
  }

  if (canvas) {
    if (all.length || report) d.body.append(node('div', 'dialog-divider'));
    d.body.append(
      button(
        uiText('Copy Canvas document as Markdown', '复制 Canvas 文档为 Markdown'),
        async () => {
          if (!canvas.isConnected)
            throw new Error(uiText('Reopen the Canvas document', '请重新打开 Canvas 文档'));
          await navigator.clipboard.writeText(extract(canvas).markdown);
          d.close();
          notice(uiText('Canvas document copied', '已复制 Canvas 文档'));
        },
        { icon: 'export', cls: 'secondary' },
      ),
    );
  }

  if (!all.length && !canvas && !report)
    d.body.append(
      node(
        'p',
        'minor',
        uiText(
          'Open a Gemini chat, Canvas document, or Deep Research report to export it.',
          '打开 Gemini 对话、Canvas 文档或 Deep Research 报告后即可导出。',
        ),
      ),
    );
}
