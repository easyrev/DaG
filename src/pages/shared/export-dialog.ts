import { uiText } from '../dag/locale';
import { markdownDoc, type Assistant, type ExportMessage, type Packet } from '../dag/extract';
import { button, dialog, node, notice, saveFile } from '../dag/ui';
import { buildConversationZip } from './export-zip';

export const textFile = (title: string, text: string, ext = 'md') =>
  saveFile(
    title + '.' + ext,
    new Blob([text], { type: ext === 'json' ? 'application/json' : 'text/markdown;charset=utf-8' }),
  );

interface ExportRow {
  role: ExportMessage['role'];
  preview: string;
  attachments?: number;
  read(): ExportMessage;
}

interface ExportOptions {
  title: string;
  assistant: Assistant;
  rows: ExportRow[];
  output(packet: Packet): Promise<unknown>;
  copyImage(read: () => ExportMessage): Promise<void>;
}

export function showConversationActions(
  d: ReturnType<typeof dialog>,
  { title, assistant, rows: all, output, copyImage }: ExportOptions,
) {
  if (!all.length) return;
  const path = location.pathname;
  const inputs: HTMLInputElement[] = [];
  const selectedRows = () => all.filter((_, index) => inputs[index]?.checked);
  function selectedMessages() {
    if (path !== location.pathname)
      throw new Error(
        uiText('The chat changed. Reopen the export dialog.', '对话已切换，请重新打开导出'),
      );
    const chosen = selectedRows();
    if (!chosen.length)
      throw new Error(uiText('Select at least one message', '请至少选择一条消息'));
    return chosen.map((row) => row.read());
  }

  const actionButtons: HTMLButtonElement[] = [];
  const summaryLabel = node('span', 'export-scope-label');
  const zipDesc = node('span', 'export-card-desc');
  const copy = button(
    uiText('Copy as image', '复制为图片'),
    async () => {
      const [selected, ...others] = selectedRows();
      if (selected?.role !== 'assistant' || others.length || location.pathname !== path)
        throw new Error(uiText('Select a single response again', '请重新选择一条回答'));
      await copyImage(selected.read);
      d.close();
      notice(uiText('Response image copied', '回答图片已复制'));
    },
    { icon: 'image', cls: 'secondary' },
  );

  const withFiles = import.meta.env.MODE !== 'firefox' && assistant !== 'Claude';
  function zipDescription(chosen: ExportRow[]) {
    const imgCount = chosen.reduce((sum, row) => sum + (row.attachments ?? 0), 0);
    if (withFiles)
      return uiText(
        'Include available uploads and generated files from selected messages',
        '包含所选消息中可下载的上传文件和生成文件',
      );
    return imgCount > 0
      ? uiText(
          `Bundle conversation.md + ${imgCount} image${imgCount === 1 ? '' : 's'} for Agents & Obsidian`,
          `打包 conversation.md 与 ${imgCount} 张图片，适合 Agent 与 Obsidian`,
        )
      : uiText(
          'Bundle conversation.md in an Agent-friendly .zip',
          '打包为适合 Agent 阅读的 .zip 归档',
        );
  }

  function tally() {
    const chosen = selectedRows();
    copy.hidden = chosen.length !== 1 || chosen[0].role !== 'assistant';
    for (const btn of actionButtons) btn.disabled = !chosen.length;
    zipDesc.textContent = zipDescription(chosen);
    summaryLabel.textContent =
      chosen.length === all.length
        ? uiText(`Export all messages (${all.length})`, `导出范围：全部 ${all.length} 条消息`)
        : uiText(
            `Export selection: ${chosen.length} / ${all.length} messages`,
            `导出范围：已选 ${chosen.length} / ${all.length} 条消息`,
          );
  }

  const contextBar = node('div', 'dialog-context');
  contextBar.append(node('span', 'truncate', title));

  const grid = node('div', 'export-grid');
  const runExport = (fn: () => Promise<void> | void) => async () => {
    for (const btn of actionButtons) btn.disabled = true;
    try {
      await fn();
      d.close();
    } finally {
      tally();
    }
  };

  const actions: [string, string, () => Promise<void> | void][] = [
    [
      uiText('Copy Markdown', '复制 Markdown'),
      uiText('Copy to clipboard', '直接复制到剪贴板'),
      async () => {
        const msgs = selectedMessages();
        await navigator.clipboard.writeText(markdownDoc(title, msgs, assistant));
        notice(uiText('Markdown copied', '已复制 Markdown'));
      },
    ],
    [
      uiText('Download Markdown', '下载 Markdown'),
      uiText('Save as an .md file', '保存为 .md 文件'),
      () => {
        const msgs = selectedMessages();
        textFile(title, markdownDoc(title, msgs, assistant));
        notice(uiText('Markdown exported', '已导出 Markdown'));
      },
    ],
    [
      uiText('Export PDF', '导出 PDF'),
      uiText('Print or save as PDF', '排版后打印或存为 PDF'),
      async () => {
        const msgs = selectedMessages();
        await output({ title, assistant, messages: msgs, format: 'pdf' });
      },
    ],
    [
      uiText('Export PNG', '导出 PNG 长图'),
      uiText('Create a full-length image', '生成整页长图'),
      async () => {
        const msgs = selectedMessages();
        await output({ title, assistant, messages: msgs, format: 'png' });
      },
    ],
  ];

  for (const [label, desc, handler] of actions) {
    const card = button(label, runExport(handler), { cls: 'export-card' });
    card.replaceChildren(
      node('span', 'export-card-title', label),
      node('span', 'export-card-desc', desc),
    );
    actionButtons.push(card);
    grid.append(card);
  }

  const zipLabel = withFiles
    ? uiText('Download ZIP (Markdown + images + files)', '下载压缩包（Markdown + 图片 + 附件）')
    : uiText('Download ZIP (Markdown + images)', '下载压缩包（Markdown + 图片）');
  const zipCard = button(
    zipLabel,
    runExport(async () => {
      const msgs = selectedMessages();
      zipDesc.textContent = uiText('Building ZIP…', '正在打包…');
      const result = await buildConversationZip({
        title,
        assistant,
        messages: msgs,
        sourceUrl: location.href,
      });
      saveFile(result.filename, result.blob);
      if (result.savedFiles || result.failedFiles || result.lookupFailed) {
        const missed = result.failedImages + result.failedFiles;
        notice(
          uiText(
            `ZIP exported (${result.savedImages} images, ${result.savedFiles} files, ${missed} unavailable)` +
              (result.lookupFailed ? ' File list unavailable.' : ''),
            `已导出压缩包（${result.savedImages} 张图片，${result.savedFiles} 个附件，${missed} 项未能下载）` +
              (result.lookupFailed ? '，附件列表读取失败' : ''),
          ),
        );
      } else if (!result.totalImages) {
        notice(uiText('ZIP exported', '已导出压缩包'));
      } else if (!result.failedImages) {
        notice(
          uiText(
            `ZIP exported (${result.savedImages} image${result.savedImages === 1 ? '' : 's'})`,
            `已导出压缩包（含 ${result.savedImages} 张图片）`,
          ),
        );
      } else {
        notice(
          uiText(
            `ZIP exported (${result.savedImages}/${result.totalImages} images; ${result.failedImages} unavailable)`,
            `已导出压缩包（${result.savedImages}/${result.totalImages} 张图片，${result.failedImages} 张未能下载）`,
          ),
        );
      }
    }),
    { cls: 'export-card export-card-wide' },
  );
  zipCard.replaceChildren(node('span', 'export-card-title', zipLabel), zipDesc);
  actionButtons.push(zipCard);
  grid.append(zipCard);

  const details = node('details', 'export-scope');
  const summary = node('summary', 'export-scope-summary');
  summary.append(summaryLabel, node('span', 'minor', uiText('Filter by message', '按消息筛选')));
  const scopeBody = node('div', 'export-scope-body');
  const toolbar = node('div', 'bar list-toolbar');
  const toggleAll = button(
    uiText('Select all / Clear', '全选 / 清空'),
    () => {
      const check = selectedRows().length !== all.length;
      inputs.forEach((cb) => {
        cb.checked = check;
        cb.closest('.choice')?.classList.toggle('is-selected', check);
      });
      tally();
    },
    { cls: 'ghost-action' },
  );
  const onlyAnswers = button(
    uiText('Responses only', '仅选回答'),
    () => {
      inputs.forEach((cb, i) => {
        const check = all[i].role === 'assistant';
        cb.checked = check;
        cb.closest('.choice')?.classList.toggle('is-selected', check);
      });
      tally();
    },
    { cls: 'ghost-action' },
  );
  toolbar.append(onlyAnswers, toggleAll);

  const list = node('div', 'list bordered-list');
  for (const t of all) {
    const row = node('label', 'choice is-selected'),
      cb = node('input');
    cb.type = 'checkbox';
    cb.checked = true;
    cb.onchange = () => {
      row.classList.toggle('is-selected', cb.checked);
      tally();
    };
    row.append(
      cb,
      node(
        'span',
        'role-tag' + (t.role === 'user' ? ' user' : ''),
        t.role === 'user' ? uiText('You', '你') : assistant,
      ),
      node('span', 'truncate grow', t.preview.replace(/\s+/g, ' ').slice(0, 120)),
    );
    list.append(row);
    inputs.push(cb);
  }

  scopeBody.append(toolbar, list);
  details.append(summary, scopeBody);
  d.body.append(contextBar, grid, details);

  const jsonBtn = button(
    uiText('Export JSON', '导出 JSON'),
    runExport(() => {
      const msgs = selectedMessages();
      textFile(
        title,
        JSON.stringify(
          {
            title,
            url: location.href,
            exportedAt: new Date().toISOString(),
            messages: msgs.map(({ id, role, time, markdown }) => ({
              id,
              role,
              time,
              markdown,
            })),
          },
          null,
          2,
        ),
        'json',
      );
      notice(uiText('JSON exported', '已导出 JSON'));
    }),
    { cls: 'ghost-action' },
  );
  actionButtons.push(jsonBtn);
  d.foot.classList.add('foot-split');
  const left = node('div', 'foot-left');
  left.append(jsonBtn, copy);
  const right = node('div', 'foot-right');
  right.append(button(uiText('Close', '关闭'), d.close, { cls: 'secondary' }));
  d.foot.append(left, right);
  tally();
}
