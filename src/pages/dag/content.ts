import { languageKey } from './language-setting';
import { setLanguagePreference, uiLanguage, uiText } from './locale';
import './width.css';
import './site.css';
import { accountEmail, isolationKey, scopes, type Profiles } from './account';
import { directory } from './directory';
import { draftRecovery } from './draft-recovery';
import { watchDrafts } from './drafts';
import { chatPage, sharedPage, turns } from './gemini';
import { manageModel } from './model';
import { usagePanel } from './quota';
import { watchReading } from './reading';
import { createSidebar } from './sidebar';
import { messageTools } from './times';
import { button, dark, notice, run, surface } from './ui';
const replaced = 'dag:content-replaced';
window.dispatchEvent(new Event(replaced));
for (const el of document.querySelectorAll('[data-dag-ui]'))
  if (el.localName.startsWith('dag-')) el.remove();
for (const el of document.querySelectorAll('[data-dag-source-hidden]'))
  el.removeAttribute('data-dag-source-hidden');
const lifetime = new AbortController(),
  signal = lifetime.signal;
let separate = true,
  map: Profiles = {},
  prefsReady = false,
  scheduled = 0,
  account: string | null = null;
const flags = { dagTime: false, dagNotify: false, dagUsage: true };
const stopReading = watchReading((s, v) => {
  const props = {
    body: ['--dag-body', v + 'px'],
    width: ['--dag-width', v + 'px'],
    heading: ['--dag-heading', String(v / 100)],
    line: ['--dag-line', String(v / 100)],
  };
  document.documentElement.style.setProperty(props[s][0], props[s][1]);
});
const getScope = () => scopes(location.pathname, account, map, separate);
// Destructive or delayed writes re-check the live account control before every operation.
const liveScope = () => scopes(location.pathname, accountEmail(document), map, separate);
const personal = () => liveScope().personal;
const model = manageModel(personal, signal),
  usage = usagePanel(getScope, signal),
  draft = watchDrafts(personal, signal),
  recovery = draftRecovery(personal, signal);
const openExport = () => import('./export-ui').then((m) => m.exportDialog(getScope().route));
const openBatch = () => import('./delete').then((m) => m.batchDelete(liveScope, signal));
const sidebar = createSidebar(
  liveScope,
  () => [
    [uiText('Export chat', '导出对话'), openExport],
    [uiText('Delete multiple chats', '批量删除对话'), openBatch],
    [uiText('Remember model', '记住当前模型'), model.remember],
    [uiText('Recover unconfirmed messages', '找回待确认的消息'), recovery.open],
  ],
  signal,
);
let outlineLifetime = new AbortController();
const mountOutline = () =>
  directory(personal, () => run(openExport), AbortSignal.any([signal, outlineLifetime.signal]));
let outline = mountOutline();
const tools = messageTools(personal, signal);
let diagram: typeof import('./diagrams') | undefined,
  loading = false,
  inline: ReturnType<typeof surface> | undefined;
function panelActions() {
  const host = document.querySelector<HTMLElement>(
    'deep-research-immersive-panel,immersive-editor',
  );
  if (!host) {
    inline?.el.remove();
    inline = undefined;
    return;
  }
  if (inline?.el.isConnected && host.contains(inline.el)) return;
  inline?.el.remove();
  inline = surface('document-actions');
  const label = host.matches('immersive-editor')
    ? uiText('Copy Canvas document', '复制 Canvas 文档')
    : uiText('Export research report', '导出研究报告');
  inline.root.append(
    button(
      label,
      host.matches('immersive-editor')
        ? async () => {
            const { canvasRoot, extract } = await import('./extract');
            const canvas = canvasRoot();
            if (!canvas)
              throw new Error(uiText('Open a Canvas document first', '请打开 Canvas 文档'));
            await navigator.clipboard.writeText(extract(canvas).markdown);
            notice(uiText('Canvas document copied', '已复制 Canvas 文档'));
          }
        : openExport,
      { icon: 'export', cls: 'pill' },
    ),
  );
  const header = host.querySelector('header,.immersive-editor-header,.panel-header');
  if (header) header.append(inline.el);
  else host.prepend(inline.el);
}
function sync() {
  scheduled = 0;
  if (signal.aborted || !prefsReady) return;
  account = accountEmail(document);
  const share = sharedPage(),
    chat = chatPage();
  if (!share) {
    sidebar.sync();
    usage.sync(flags.dagUsage);
  }
  recovery.sync();
  draft();
  model.sync();
  const all = chat || share ? turns() : [];
  outline(all);
  tools(all, flags.dagTime, flags.dagNotify);
  panelActions();
  if (diagram) diagram.locateDiagrams();
  else if (
    !loading &&
    document.querySelector(
      'message-content pre code,.markdown pre code,code-block pre code,section[data-test-id="model-response"] pre code',
    )
  ) {
    loading = true;
    void import('./diagrams').then((m) => {
      diagram = m;
      if (!signal.aborted) m.locateDiagrams();
    });
  }
}
function schedule() {
  if (!scheduled && !signal.aborted) scheduled = window.setTimeout(sync, 110);
}
const observer = new MutationObserver((records) => {
  let hostChanged = false;
  for (const record of records) {
    // The 1.0.0 content script can remount its own empty-marked controls after any update.
    for (const node of record.addedNodes)
      if (
        node instanceof HTMLElement &&
        node.localName.startsWith('dag-') &&
        node.dataset.dagUi === ''
      )
        node.remove();
    if (hostChanged) continue;
    const el = record.target instanceof Element ? record.target : record.target.parentElement;
    if (!el?.closest('[data-dag-ui]'))
      hostChanged =
        record.type !== 'childList' ||
        [...record.addedNodes, ...record.removedNodes].some(
          (node) => !(node instanceof HTMLElement && node.hasAttribute('data-dag-ui')),
        );
  }
  if (hostChanged) schedule();
});
observer.observe(document.body, {
  subtree: true,
  childList: true,
  characterData: true,
  attributes: true,
  attributeFilter: ['aria-label', 'aria-expanded', 'data-email', 'href'],
});
let theme: boolean | undefined;
function syncTheme() {
  const d = dark();
  if (d !== theme) {
    theme = d;
    for (const el of document.querySelectorAll('[data-dag-ui]')) el.toggleAttribute('data-dark', d);
  }
  schedule();
}
const themeObserver = new MutationObserver(syncTheme);
themeObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });
themeObserver.observe(document.documentElement, {
  attributes: true,
  attributeFilter: ['data-theme', 'class'],
});
matchMedia('(prefers-color-scheme:dark)').addEventListener('change', syncTheme, { signal });
window.addEventListener('popstate', schedule, { signal });
window.addEventListener('pageshow', schedule, { signal });
window.navigation?.addEventListener('currententrychange', schedule, { signal });
function applyLanguage(value: unknown) {
  const previous = uiLanguage();
  setLanguagePreference(value);
  if (previous === uiLanguage()) return;
  sidebar.render();
  usage.render();
  inline?.el.remove();
  inline = undefined;
  diagram?.stopDiagrams();
  outlineLifetime.abort();
  outlineLifetime = new AbortController();
  outline = mountOutline();
}
const settingsChanged = new Set<string>();
const changed = (c: Record<string, chrome.storage.StorageChange>, area: string) => {
  if (area === 'local') {
    if (c[languageKey]) {
      settingsChanged.add(languageKey);
      applyLanguage(c[languageKey].newValue);
    }
    for (const k of Object.keys(flags) as (keyof typeof flags)[])
      if (c[k]) {
        settingsChanged.add(k);
        flags[k] = c[k].newValue ?? k === 'dagUsage';
      }
    if (c.gvAccountProfileMap) {
      settingsChanged.add('map');
      map = c.gvAccountProfileMap.newValue ?? {};
    }
  }
  if (area === 'sync' && (c[isolationKey] || c.gvAccountIsolationEnabled)) {
    settingsChanged.add('separate');
    void chrome.storage.sync.get([isolationKey, 'gvAccountIsolationEnabled']).then((v) => {
      separate = (v[isolationKey] ?? v.gvAccountIsolationEnabled) === true;
      schedule();
    });
  }
  schedule();
};
chrome.storage.onChanged.addListener(changed);
void Promise.all([
  chrome.storage.local.get([...Object.keys(flags), 'gvAccountProfileMap', languageKey]),
  chrome.storage.sync.get([isolationKey, 'gvAccountIsolationEnabled']),
]).then(([v, o]) => {
  if (signal.aborted) return;
  if (!settingsChanged.has('separate'))
    separate = (o[isolationKey] ?? o.gvAccountIsolationEnabled) === true;
  if (!settingsChanged.has(languageKey)) applyLanguage(v[languageKey]);
  if (!settingsChanged.has('map')) map = v.gvAccountProfileMap ?? {};
  for (const k of Object.keys(flags) as (keyof typeof flags)[])
    if (!settingsChanged.has(k)) flags[k] = v[k] ?? flags[k];
  prefsReady = true;
  sync();
});
const actions: Record<string, () => unknown> = {
  ping: () => true,
  export: openExport,
  move: sidebar.moveCurrent,
  remember: model.remember,
  forget: model.forget,
  usage: usage.visit,
  'read-usage': () => {
    if (!prefsReady) return null;
    const account = liveScope().personal;
    const value = usage.readOfficial(account);
    return value && { account, ...value, at: Date.now() };
  },
  batch: openBatch,
};
const listener = (
  m: { dagAction?: string },
  _sender: chrome.runtime.MessageSender,
  respond: (x: unknown) => void,
) => {
  const act = m.dagAction && Object.hasOwn(actions, m.dagAction) && actions[m.dagAction];
  if (!act) return;
  Promise.resolve()
    .then(act)
    .then(
      (value) => respond({ ok: true, value }),
      (e) => respond({ ok: false, error: String(e) }),
    );
  return true;
};
chrome.runtime.onMessage.addListener(listener);
function stop() {
  observer.disconnect();
  themeObserver.disconnect();
  clearTimeout(scheduled);
  lifetime.abort();
  if (chrome.runtime?.id) {
    stopReading();
    chrome.storage.onChanged.removeListener(changed);
    chrome.runtime.onMessage.removeListener(listener);
  }
  inline?.el.remove();
  diagram?.stopDiagrams();
}
window.addEventListener(
  replaced,
  () => {
    if (!chrome.runtime?.id) stop();
  },
  { signal },
);
window.addEventListener(
  'pagehide',
  (event) => {
    if (!event.persisted) stop();
  },
  { signal },
);
