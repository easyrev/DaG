import { isolationKey } from './account';
import { localizePage } from './localize-page';
import { languageKey, watchLanguage } from './language-setting';
import { languagePreference, uiText } from './locale';
import { activeGeminiTab } from './runtime';
import { readingControls, readingSettings, readingValue, type ReadingSetting } from './reading';

document.querySelector('#version')!.textContent = chrome.runtime.getManifest().version;
const radios = document.querySelectorAll<HTMLInputElement>('input[name="language"]');
function renderLanguage() {
  for (const radio of radios) radio.checked = radio.value === languagePreference();
  localizePage();
}

const lifetime = new AbortController();
window.addEventListener('pagehide', () => lifetime.abort(), { once: true });
await watchLanguage(renderLanguage, lifetime.signal);
for (const radio of radios) {
  radio.onchange = async () => {
    try {
      await chrome.storage.local.set({ [languageKey]: radio.value });
    } catch (error) {
      renderLanguage();
      setStatus(String(error), 'error');
    }
  };
}

const labels: Record<ReadingSetting, [string, string]> = {
  width: ['Text width', '正文宽度'],
  body: ['Font size', '正文字号'],
  heading: ['Largest heading', '最大标题'],
  line: ['Line spacing', '正文行距'],
};

const renders = new Map<ReadingSetting, (value: number) => void>();
const currentValues: Record<ReadingSetting, number> = {
  width: readingControls.width.initial,
  body: readingControls.body.initial,
  heading: readingControls.heading.initial,
  line: readingControls.line.initial,
};

const status = document.querySelector<HTMLOutputElement>('#status')!;
const resetButton = document.querySelector<HTMLButtonElement>('#reset-reading')!;

function setStatus(message: string, tone: 'info' | 'error' = 'info') {
  status.value = message;
  if (message) status.dataset.tone = tone;
  else delete status.dataset.tone;
}

function syncResetState() {
  resetButton.disabled = readingSettings.every(
    (name) => currentValues[name] === readingControls[name].initial,
  );
}

const readingRoot = document.querySelector('#reading')!;
const changedReading = new Set<ReadingSetting>();

for (const name of readingSettings) {
  const rule = readingControls[name];
  const row = document.createElement('div');
  row.className = 'slider-row';

  const label = document.createElement('label');
  label.className = 'setting';
  label.htmlFor = name;
  const caption = document.createElement('span');
  [caption.textContent, caption.dataset.zh] = labels[name];
  label.append(caption);

  const out = document.createElement('output');
  const input = document.createElement('input');
  input.type = 'range';
  input.id = name;
  input.min = String(rule.min);
  input.max = String(rule.max);
  input.step = String(rule.step);
  label.append(out);

  const show = (value: number) => {
    currentValues[name] = value;
    input.value = String(value);
    const pct = ((value - rule.min) / (rule.max - rule.min)) * 100;
    input.style.setProperty('--pct', `${pct}%`);
    out.value =
      name === 'line' ? (value / 100).toFixed(2).replace(/\.?0+$/, '') + '×' : value + rule.unit;
    input.setAttribute('aria-valuetext', out.value);
    syncResetState();
  };

  show(rule.initial);

  let editing: number | undefined;
  renders.set(name, (value) => {
    if (editing === undefined || editing === value) show(value);
  });

  input.oninput = () => {
    changedReading.add(name);
    editing = input.valueAsNumber;
    show(editing);
    void chrome.storage.local.set({ [rule.key]: editing });
  };
  input.onchange = () => {
    const final = input.valueAsNumber;
    editing = undefined;
    void chrome.storage.local.set({ [rule.key]: final });
  };

  row.append(label, input);
  readingRoot.append(row);
}

resetButton.onclick = () => {
  const defaults: Record<string, number> = {};
  for (const name of readingSettings) {
    changedReading.add(name);
    const initial = readingControls[name].initial;
    defaults[readingControls[name].key] = initial;
    renders.get(name)?.(initial);
  }
  void chrome.storage.local.set(defaults);
  setStatus(uiText('Default reading settings restored', '已恢复默认阅读排版'));
};

const optionSpecs = [
  ['dagTime', 'Show message times', '显示消息时间'],
  ['dagUsage', 'Show usage widget', '显示额度悬浮窗'],
  [isolationKey, 'Separate folders by account', '按帐号分开文件夹'],
  ['dagNotify', 'Notify when replies finish', '后台回答完成时通知'],
] as const;

const optionsRoot = document.querySelector('#options')!;
const optionBoxes = new Map<string, HTMLInputElement>();
const changedOptions = new Set<string>();

for (const [key, text, chinese] of optionSpecs) {
  const label = document.createElement('label');
  label.className = 'account';
  if (key === 'dagNotify') {
    label.title = 'Notify when a reply finishes in a background tab';
    label.dataset.zhTitle = '后台标签页中的回答完成时通知';
  }
  const textSpan = document.createElement('span');
  textSpan.textContent = text;
  textSpan.dataset.zh = chinese;
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.checked = key === 'dagUsage';
  label.append(textSpan, cb);
  optionsRoot.append(label);
  optionBoxes.set(key, cb);

  cb.onchange = async () => {
    changedOptions.add(key);
    if (
      key === 'dagNotify' &&
      cb.checked &&
      !(await chrome.permissions.request({ permissions: ['notifications'] }))
    ) {
      cb.checked = false;
      setStatus(
        uiText('Chrome did not grant notification permission', 'Chrome 未授予通知权限'),
        'error',
      );
      return;
    }
    await chrome.storage[key === isolationKey ? 'sync' : 'local'].set({ [key]: cb.checked });
  };
}

renderLanguage();

async function readIsolation() {
  const saved = await chrome.storage.sync.get([isolationKey, 'gvAccountIsolationEnabled']);
  optionBoxes.get(isolationKey)!.checked =
    (saved[isolationKey] ?? saved.gvAccountIsolationEnabled) === true;
}
void readIsolation();

let active = true;
const storageListener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
  if (area === 'sync' && (changes[isolationKey] || changes.gvAccountIsolationEnabled))
    void readIsolation();
  if (area !== 'local') return;
  for (const setting of readingSettings) {
    const change = changes[readingControls[setting].key];
    if (change) {
      changedReading.add(setting);
      renders.get(setting)?.(readingValue(setting, change.newValue));
    }
  }
  for (const [key] of optionSpecs) {
    const change = changes[key];
    if (change) {
      changedOptions.add(key);
      optionBoxes.get(key)!.checked =
        key === 'dagUsage' ? change.newValue !== false : change.newValue === true;
    }
  }
};
chrome.storage.onChanged.addListener(storageListener);
window.addEventListener(
  'pagehide',
  () => {
    active = false;
    chrome.storage.onChanged.removeListener(storageListener);
  },
  { once: true },
);

const allKeys = [
  ...readingSettings.map((s) => readingControls[s].key),
  'dagTime',
  'dagUsage',
  'dagNotify',
];

void chrome.storage.local.get(allKeys).then((stored) => {
  if (!active) return;
  for (const setting of readingSettings) {
    if (!changedReading.has(setting)) {
      renders.get(setting)?.(readingValue(setting, stored[readingControls[setting].key]));
    }
  }
  if (!changedOptions.has('dagTime')) optionBoxes.get('dagTime')!.checked = stored.dagTime === true;
  if (!changedOptions.has('dagUsage'))
    optionBoxes.get('dagUsage')!.checked = stored.dagUsage !== false;
  if (!changedOptions.has('dagNotify'))
    optionBoxes.get('dagNotify')!.checked = stored.dagNotify === true;
  requestAnimationFrame(() => {
    document.documentElement.removeAttribute('data-hydrating');
  });
});

// Defer tab warm-up slightly so the popup paints immediately on click.
const warmUp = window.setTimeout(() => {
  if (!active) return;
  void activeGeminiTab().catch((error) => {
    if (active)
      setStatus(
        error instanceof Error
          ? error.message
          : uiText('DaG could not connect to this tab', 'DaG 无法连接当前标签页'),
        'error',
      );
  });
}, 60);
window.addEventListener('pagehide', () => clearTimeout(warmUp), { once: true });

for (const b of document.querySelectorAll<HTMLButtonElement>('[data-action]'))
  b.onclick = async () => {
    setStatus('');
    try {
      const tabId = await activeGeminiTab();
      const v = await chrome.tabs.sendMessage(
        tabId,
        { dagAction: b.dataset.action },
        { frameId: 0 },
      );
      if (!v?.ok) {
        setStatus(v?.error ?? uiText('Open Gemini first', '请先打开 Gemini'), 'error');
        return;
      }
      if (['move', 'export', 'batch'].includes(b.dataset.action!)) window.close();
      else
        setStatus(
          b.dataset.action === 'remember'
            ? uiText('Preferred model saved · ', '已记住常用模型 · ') + v.value
            : uiText('Preferred model cleared', '已清除常用模型'),
        );
    } catch (error) {
      setStatus(
        error instanceof Error
          ? error.message
          : uiText('DaG could not connect to this tab', 'DaG 无法连接当前标签页'),
        'error',
      );
    }
  };
