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
  const d = dialog(uiText('Export', '导出')),
    list = node('div', 'list'),
    choices = node('div', 'bar');
  const picks = new Set(all.map((t) => t.id)),
    inputs: HTMLInputElement[] = [];
  const count = node('span', 'minor');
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
    { icon: 'image' },
  );
  function selectedAnswer() {
    return picks.size === 1
      ? all.find((t) => t.role === 'assistant' && picks.has(t.id))
      : undefined;
  }
  function tally() {
    copy.hidden = !selectedAnswer();
    count.textContent = uiText(
      `Selected: ${picks.size} / ${all.length} loaded messages`,
      `已选 ${picks.size} / ${all.length} 条已加载消息`,
    );
  }
  if (all.length) {
    choices.append(
      count,
      button(uiText('Select all / Clear', '全选 / 清空'), () => {
        const check = picks.size !== all.length;
        inputs.forEach((cb, i) => {
          cb.checked = check;
          if (check) picks.add(all[i].id);
          else picks.delete(all[i].id);
        });
        tally();
      }),
    );
    d.body.append(choices, list);
  }
  for (const t of all) {
    const row = node('label', 'choice'),
      cb = node('input');
    cb.type = 'checkbox';
    cb.checked = true;
    cb.onchange = () => {
      if (cb.checked) picks.add(t.id);
      else picks.delete(t.id);
      tally();
    };
    const preview = t.role === 'user' ? questionText(t.el) : (t.body.textContent ?? '').trim();
    row.append(
      cb,
      node('span', 'minor', t.role === 'user' ? uiText('You', '你') : 'Gemini'),
      node('span', 'truncate', preview.slice(0, 90)),
    );
    list.append(row);
    inputs.push(cb);
  }
  tally();
  if (all.length) {
    const row = node('div', 'choices');
    const fmt = node('select');
    fmt.setAttribute('aria-label', uiText('Export format', '导出格式'));
    for (const [v, label] of [
      ['md', 'Markdown'],
      ['pdf', 'PDF'],
      ['png', uiText('Full-length PNG', 'PNG 长图')],
      ['json', 'JSON'],
    ]) {
      const opt = node('option', '', label);
      opt.value = v;
      fmt.append(opt);
    }
    const go = button(
      uiText('Export selected messages', '导出所选消息'),
      async () => {
        if (path !== location.pathname)
          throw new Error(
            uiText('The chat changed. Select the messages again.', '对话已切换，请重新选择消息'),
          );
        if (!picks.size)
          throw new Error(uiText('Select at least one message', '请至少选择一条消息'));
        const chosen = all.filter((t) => picks.has(t.id));
        if (chosen.some((t) => !t.el.isConnected))
          throw new Error(
            uiText(
              'Some messages reloaded. Reopen the export panel.',
              '部分消息已重新加载，请重新打开导出面板',
            ),
          );
        go.disabled = true;
        try {
          const msgs = chosen.map(message);
          if (fmt.value === 'md') textFile(title, markdownDoc(title, msgs));
          else if (fmt.value === 'json')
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
          else
            await request('output', {
              packet: { title, messages: msgs, format: fmt.value } as Packet,
            });
          d.close();
        } finally {
          go.disabled = false;
        }
      },
      { cls: 'primary' },
    );
    row.append(fmt, go);
    d.foot.append(copy, row);
  }
  if (report) {
    const title = report.querySelector('h1,h2')?.textContent?.trim() || 'Deep Research';
    for (const [mode, label] of [
      ['clean', uiText('Export report without sources', '导出干净版报告')],
      ['sources', uiText('Export report with sources', '导出报告与来源')],
    ] as const)
      d.body.append(
        button(
          label,
          () => {
            if (!report.isConnected || path !== location.pathname)
              throw new Error(uiText('Reopen the report', '请重新打开报告'));
            const result = extract(report, mode);
            textFile(
              title + (mode === 'clean' ? '' : uiText(' (with sources)', '（附来源）')),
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
          { icon: 'export', cls: mode === 'clean' ? 'primary' : '' },
        ),
      );
  }
  if (canvas)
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
      ),
    );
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
