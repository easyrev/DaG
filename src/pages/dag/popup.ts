import { localizePage } from './localize-page';
import { uiText } from './locale';
import { isolationKey } from './account';
import { activeGeminiTab } from './runtime';
import { readingControls, readingSettings, type ReadingSetting, watchReading } from './reading';

localizePage();

const labels = {
  width: uiText('Text width', '正文宽度'),
  body: uiText('Font size', '正文字号'),
  heading: uiText('Largest heading', '最大标题'),
  line: uiText('Line spacing', '正文行距'),
};
const renders = new Map<ReadingSetting, (v: number) => void>(),
  status = document.querySelector<HTMLOutputElement>('#status')!;
document.querySelector('#version')!.textContent =
  'Gemini · ' + chrome.runtime.getManifest().version;
// Opening the toolbar also repairs a tab whose previous extension context was invalidated.
void activeGeminiTab().catch((error) => {
  status.value =
    error instanceof Error
      ? error.message
      : uiText('DaG could not connect to this tab', 'DaG 无法连接当前标签页');
});
for (const name of readingSettings) {
  const rule = readingControls[name],
    label = document.createElement('label');
  label.className = 'setting';
  label.htmlFor = name;
  label.textContent = labels[name];
  const out = document.createElement('output'),
    input = document.createElement('input');
  input.type = 'range';
  input.id = name;
  input.min = String(rule.min);
  input.max = String(rule.max);
  input.step = String(rule.step);
  label.append(out);
  const show = (v: number) => {
    input.value = String(v);
    out.value =
      name === 'line' ? (v / 100).toFixed(2).replace(/0$/, '') + uiText('×', ' 倍') : v + rule.unit;
    input.setAttribute('aria-valuetext', out.value);
  };
  show(rule.initial);
  let editing: number | undefined;
  renders.set(name, (value) => {
    if (editing === undefined || editing === value) show(value);
  });
  input.oninput = () => {
    editing = input.valueAsNumber;
    show(editing);
    void chrome.storage.local.set({ [rule.key]: editing });
  };
  input.onchange = () => {
    const final = input.valueAsNumber;
    editing = undefined;
    void chrome.storage.local.set({ [rule.key]: final });
  };
  document.querySelector('#reading')!.append(label, input);
}
const stop = watchReading((k, v) => renders.get(k)?.(v));
window.addEventListener('pagehide', stop, { once: true });
async function options() {
  const values = await chrome.storage.local.get(['dagTime', 'dagNotify', 'dagUsage']),
    iso = await chrome.storage.sync.get([isolationKey, 'gvAccountIsolationEnabled']);
  for (const [key, text, checked] of [
    ['dagTime', uiText('Show message times', '显示消息时间'), values.dagTime === true],
    ['dagUsage', uiText('Show usage widget', '显示额度悬浮窗'), values.dagUsage !== false],
    [
      'dagNotify',
      uiText('Notify when a background response finishes', '后台回答完成时通知'),
      values.dagNotify === true,
    ],
    [
      isolationKey,
      uiText('Keep folders separate by Google account', '按 Google 帐号分开文件夹'),
      (iso[isolationKey] ?? iso.gvAccountIsolationEnabled) === true,
    ],
  ] as const) {
    const label = document.createElement('label');
    label.className = 'account';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = checked;
    label.append(cb, text);
    document.querySelector('#options')!.append(label);
    cb.onchange = async () => {
      if (
        key === 'dagNotify' &&
        cb.checked &&
        !(await chrome.permissions.request({ permissions: ['notifications'] }))
      ) {
        cb.checked = false;
        status.value = uiText(
          'Chrome did not grant notification permission',
          'Chrome 未授予通知权限',
        );
        return;
      }
      await chrome.storage[key === isolationKey ? 'sync' : 'local'].set({ [key]: cb.checked });
    };
  }
}
void options();
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-action]'))
  b.onclick = async () => {
    status.value = '';
    try {
      const tabId = await activeGeminiTab();
      const v = await chrome.tabs.sendMessage(
        tabId,
        { dagAction: b.dataset.action },
        { frameId: 0 },
      );
      if (!v?.ok) {
        status.value = v?.error ?? uiText('Open Gemini first', '请先打开 Gemini');
        return;
      }
      if (['move', 'export'].includes(b.dataset.action!)) window.close();
      else
        status.value =
          b.dataset.action === 'remember'
            ? uiText('Preferred model · ', '常用模型 · ') + v.value
            : uiText('Preferred model cleared', '已清除常用模型');
    } catch (error) {
      status.value =
        error instanceof Error
          ? error.message
          : uiText('DaG could not connect to this tab', 'DaG 无法连接当前标签页');
    }
  };
