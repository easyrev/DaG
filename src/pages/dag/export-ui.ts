import { uiText } from './locale';
import { request } from './bridge';
import { canvasRoot, extract, markdownDoc, message, reportRoot, type Packet } from './extract';
import { currentRef, questionText, turns, type Turn } from './gemini';
import { button, dialog, node, notice, saveFile } from './ui';

const textFile = (title: string, text: string, ext = 'md') =>
  saveFile(
    title + '.' + ext,
    new Blob([text], { type: ext === 'json' ? 'application/json' : 'text/markdown;charset=utf-8' }),
  );

function copyImage(turn: Turn) {
  const image = Promise.resolve()
    .then(() => request<string>('image', { message: message(turn) }))
    .then((encoded) => {
      const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
      return new Blob([bytes], { type: 'image/png' });
    });
  return navigator.clipboard.write([new ClipboardItem({ 'image/png': image })]);
}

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
  const picks = new Set(all.map((t) => t.id)),
    inputs: HTMLInputElement[] = [];

  function selectedAnswer() {
    return picks.size === 1
      ? all.find((t) => t.role === 'assistant' && picks.has(t.id))
      : undefined;
  }

  function selectedMessages() {
    if (path !== location.pathname)
      throw new Error(
        uiText('The chat changed. Reopen the export dialog.', '对话已切换，请重新打开导出'),
      );
    if (!picks.size) throw new Error(uiText('Select at least one message', '请至少选择一条消息'));
    const chosen = all.filter((t) => picks.has(t.id));
    if (chosen.some((t) => !t.el.isConnected))
      throw new Error(
        uiText(
          'Some messages reloaded. Reopen the export dialog.',
          '部分消息已重新加载，请重新打开导出',
        ),
      );
    return chosen.map(message);
  }

  const actionButtons: HTMLButtonElement[] = [];
  const summaryLabel = node('span', 'export-scope-label');
  const copy = button(
    uiText('Copy as image', '复制为图片'),
    async () => {
      const selected = selectedAnswer();
      if (!selected || !selected.el.isConnected || location.pathname !== path)
        throw new Error(uiText('Select a single response again', '请重新选择一条回答'));
      await copyImage(selected);
      d.close();
      notice(uiText('Response image copied', '回答图片已复制'));
    },
    { icon: 'image', cls: 'secondary' },
  );

  function tally() {
    copy.hidden = !selectedAnswer();
    for (const btn of actionButtons) btn.disabled = !picks.size;
    summaryLabel.textContent =
      picks.size === all.length
        ? uiText(`Export all messages (${all.length})`, `导出范围：全部 ${all.length} 条消息`)
        : uiText(
            `Export selection: ${picks.size} / ${all.length} messages`,
            `导出范围：已选 ${picks.size} / ${all.length} 条消息`,
          );
  }

  if (all.length) {
    const contextBar = node('div', 'dialog-context');
    contextBar.append(node('span', 'truncate', title));

    const grid = node('div', 'export-grid');
    const runExport = (fn: () => Promise<void> | void) => async () => {
      for (const btn of actionButtons) btn.disabled = true;
      try {
        await fn();
        d.close();
      } finally {
        for (const btn of actionButtons) btn.disabled = !picks.size;
      }
    };

    const actions: [string, string, () => Promise<void> | void][] = [
      [
        uiText('Copy Markdown', '复制 Markdown'),
        uiText('Copy to clipboard', '直接复制到剪贴板'),
        async () => {
          const msgs = selectedMessages();
          await navigator.clipboard.writeText(markdownDoc(title, msgs));
          notice(uiText('Markdown copied', '已复制 Markdown'));
        },
      ],
      [
        uiText('Download Markdown', '下载 Markdown'),
        uiText('Save as an .md file', '保存为 .md 文件'),
        () => {
          const msgs = selectedMessages();
          textFile(title, markdownDoc(title, msgs));
          notice(uiText('Markdown exported', '已导出 Markdown'));
        },
      ],
      [
        uiText('Export PDF', '导出 PDF'),
        uiText('Print or save as PDF', '排版后打印或存为 PDF'),
        async () => {
          const msgs = selectedMessages();
          await request('output', {
            packet: { title, messages: msgs, format: 'pdf' } as Packet,
          });
        },
      ],
      [
        uiText('Export PNG', '导出 PNG 长图'),
        uiText('Create a full-length image', '生成整页长图'),
        async () => {
          const msgs = selectedMessages();
          await request('output', {
            packet: { title, messages: msgs, format: 'png' } as Packet,
          });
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

    const details = node('details', 'export-scope');
    const summary = node('summary', 'export-scope-summary');
    summary.append(summaryLabel, node('span', 'minor', uiText('Filter by message', '按消息筛选')));
    const scopeBody = node('div', 'export-scope-body');
    const toolbar = node('div', 'bar list-toolbar');
    const toggleAll = button(
      uiText('Select all / Clear', '全选 / 清空'),
      () => {
        const check = picks.size !== all.length;
        inputs.forEach((cb, i) => {
          cb.checked = check;
          cb.closest('.choice')?.classList.toggle('is-selected', check);
          if (check) picks.add(all[i].id);
          else picks.delete(all[i].id);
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
          if (check) picks.add(all[i].id);
          else picks.delete(all[i].id);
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
        if (cb.checked) picks.add(t.id);
        else picks.delete(t.id);
        row.classList.toggle('is-selected', cb.checked);
        tally();
      };
      const preview = t.role === 'user' ? questionText(t.el) : (t.body.textContent ?? '').trim();
      row.append(
        cb,
        node(
          'span',
          'role-tag' + (t.role === 'user' ? ' user' : ''),
          t.role === 'user' ? uiText('You', '你') : 'Gemini',
        ),
        node('span', 'truncate grow', preview.replace(/\s+/g, ' ').slice(0, 120)),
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
  }
  tally();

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
