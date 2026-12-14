import { languageKey } from './language-setting';
import { setLanguagePreference, uiLanguage, uiText } from './locale';
import './width.css';
import './site.css';
import { accountEmail, scopes } from './account';
import { directory } from './directory';
import { watchDrafts } from './drafts';
import { featureDefaults, featureKeys, resolveFeatureFlag, type FeatureKey } from './feature-flags';
import { watchFormulas } from './formula';
import {
  answerSelector,
  chatPage,
  newChat,
  sharedPage,
  stopLabels,
  stopSelector,
  turns,
} from './gemini';
import { manageModel } from './model';
import { formatModelSummary } from './model-pref';
import { usagePanel } from './quota';
import { watchReading } from './reading';
import { createSidebar } from './sidebar';
import { messageTools } from './times';
import { button, notice, surface, watchTheme } from './ui';

const replaced = 'dag:content-replaced';

window.dispatchEvent(new Event(replaced));
for (const el of document.querySelectorAll('[data-dag-ui]'))
  if (el.localName.startsWith('dag-')) el.remove();
for (const el of document.querySelectorAll('[data-dag-source-hidden]'))
  el.removeAttribute('data-dag-source-hidden');

const lifetime = new AbortController(),
  signal = lifetime.signal;

let prefsReady = false,
  scheduled = 0,
  account: string | null = null,
  syncedPath = '',
  structuralDirty = true,
  dirtyStreamingTurn: HTMLElement | null = null;

const flags: Record<FeatureKey, boolean> = { ...featureDefaults };

const stopReading = watchReading((s, v) => {
  const props = {
    body: ['--dag-body', v + 'px'],
    width: ['--dag-width', v + 'px'],
    heading: ['--dag-heading', String(v / 100)],
    line: ['--dag-line', String(v / 100)],
  };
  document.documentElement.style.setProperty(props[s][0], props[s][1]);
  outline.schedule();
});

const getScope = () => scopes(location.pathname, account, {}, false);
// Destructive or delayed writes re-check the live account control before every operation.
const liveScope = () => scopes(location.pathname, accountEmail(document), {}, false);
const personal = () => liveScope().personal;

const model = manageModel(personal, signal),
  usage = usagePanel(getScope, signal),
  draft = watchDrafts(personal, signal);

const openExport = () => import('./export-ui').then((m) => m.exportDialog(getScope().route));
const openBatch = () => import('./delete').then((m) => m.batchDelete(liveScope, signal));
const sidebar = createSidebar(liveScope, signal, draft.recovery.open);
const outline = directory(personal, signal);
const tools = messageTools(personal, signal);
const formulas = watchFormulas(signal, () => flags.dagFormula);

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

  const response =
    !structuralDirty && dirtyStreamingTurn?.isConnected && syncedPath === location.pathname
      ? dirtyStreamingTurn
      : null;
  const targetRoot = response ?? document;
  structuralDirty = false;
  dirtyStreamingTurn = null;

  if (!response) {
    syncedPath = location.pathname;
    account = accountEmail(document);
    const share = sharedPage();
    if (!share) {
      sidebar.sync();
      usage.sync(flags.dagUsage);
    }
    draft.sync();
    model.sync();
    panelActions();
    const all =
      (share || chatPage()) && (flags.dagOutline || flags.dagTime || flags.dagNotify)
        ? turns()
        : [];
    outline(all, flags.dagOutline);
    tools(all, flags.dagTime, flags.dagNotify);
  } else if ((flags.dagTime || flags.dagNotify) && (chatPage() || sharedPage())) {
    tools(response, flags.dagTime, flags.dagNotify);
  }

  document.documentElement.toggleAttribute('data-dag-formula-off', !flags.dagFormula);
  if (flags.dagFormula) formulas(targetRoot);

  if (!flags.dagMermaid) {
    diagram?.stopDiagrams();
  } else if (diagram) {
    diagram.locateDiagrams(targetRoot);
  } else if (
    !loading &&
    targetRoot.querySelector(
      'message-content pre code,.markdown pre code,code-block pre code,section[data-test-id="model-response"] pre code,pre code',
    )
  ) {
    loading = true;
    void import('./diagrams').then((m) => {
      diagram = m;
      if (!signal.aborted && flags.dagMermaid) m.locateDiagrams();
    });
  }
}

function syncModelImmediate() {
  if (!signal.aborted && prefsReady && !sharedPage() && newChat()) {
    model.syncImmediate();
  }
}

function schedule(forceFull = false) {
  if (forceFull) structuralDirty = true;
  if (!scheduled && !signal.aborted) scheduled = window.setTimeout(sync, 110);
}

const observer = new MutationObserver((records) => {
  let hostChanged = false;
  for (const record of records) {
    for (const added of record.addedNodes)
      if (
        added instanceof HTMLElement &&
        added.localName.startsWith('dag-') &&
        added.dataset.dagUi === ''
      )
        added.remove();

    const el = record.target instanceof Element ? record.target : record.target.parentElement;
    if (el?.closest('[data-dag-ui],.cdk-describedby-message-container,.cdk-live-announcer-element'))
      continue;
    // A send button can change labels in place both when generation starts and when it ends.
    const ordinaryLabel =
      record.attributeName === 'aria-label' &&
      !stopLabels.includes(record.oldValue ?? '') &&
      !el?.matches(stopSelector);
    if (
      (record.type !== 'attributes' || ordinaryLabel) &&
      draft.canSkipMutation(record.target, record)
    )
      continue;

    const relevant =
      record.type !== 'childList' ||
      [...record.addedNodes, ...record.removedNodes].some(
        (n) => !(n instanceof HTMLElement && n.hasAttribute('data-dag-ui')),
      );
    if (!relevant) continue;

    hostChanged = true;
    if (structuralDirty) continue;

    const responseHost = el?.closest<HTMLElement>(answerSelector) ?? null;
    if (
      !responseHost ||
      record.attributeName === 'data-turn-id' ||
      record.attributeName === 'data-message-id' ||
      record.attributeName === 'data-email'
    ) {
      structuralDirty = true;
      dirtyStreamingTurn = null;
    } else if (!dirtyStreamingTurn || responseHost.contains(dirtyStreamingTurn)) {
      // A single answer may mutate both model-response and its inner response-container.
      dirtyStreamingTurn = responseHost;
    } else if (!dirtyStreamingTurn.contains(responseHost)) {
      structuralDirty = true;
      dirtyStreamingTurn = null;
    }
  }
  if (hostChanged) {
    syncModelImmediate();
    schedule();
  }
});

observer.observe(document.body, {
  subtree: true,
  childList: true,
  characterData: true,
  attributes: true,
  attributeOldValue: true,
  attributeFilter: [
    'aria-label',
    'aria-expanded',
    'data-email',
    'href',
    'datetime',
    'data-timestamp',
    'data-message-timestamp',
    'data-turn-id',
    'data-message-id',
  ],
});

const titleObserver = new MutationObserver((records) => {
  for (const record of records) {
    const el = record.target instanceof Element ? record.target : record.target.parentElement;
    if (
      el?.localName === 'title' ||
      [...record.addedNodes, ...record.removedNodes].some(
        (n) => n instanceof Element && n.localName === 'title',
      )
    ) {
      schedule(true);
      break;
    }
  }
});
if (document.head) {
  titleObserver.observe(document.head, {
    subtree: true,
    childList: true,
    characterData: true,
  });
}

watchTheme(signal);
const onRouteChange = () => {
  if (prefsReady) draft.sync();
  syncModelImmediate();
  schedule(true);
};
window.addEventListener('popstate', onRouteChange, { signal });
window.addEventListener('pageshow', onRouteChange, { signal });
window.navigation?.addEventListener('currententrychange', onRouteChange, { signal });

function applyLanguage(value: unknown) {
  const previous = uiLanguage();
  setLanguagePreference(value);
  if (previous === uiLanguage()) return;
  sidebar.render();
  usage.render();
  inline?.el.remove();
  inline = undefined;
  diagram?.stopDiagrams();
}

const settingsChanged = new Set<string>();
const changed = (c: Record<string, chrome.storage.StorageChange>, area: string) => {
  // Reading controls, stars and the sidebar have their own listeners. Draft writes and
  // changes from other sites also leave the mounted conversation untouched.
  if (area !== 'local' || (!c[languageKey] && !featureKeys.some((k) => c[k]))) return;
  if (c[languageKey]) {
    settingsChanged.add(languageKey);
    applyLanguage(c[languageKey].newValue);
  }
  for (const k of featureKeys)
    if (c[k]) {
      settingsChanged.add(k);
      flags[k] = resolveFeatureFlag(k, c[k].newValue);
    }
  schedule(true);
};
chrome.storage.onChanged.addListener(changed);
void chrome.storage.local.get([...featureKeys, languageKey]).then((v) => {
  if (signal.aborted) return;
  if (!settingsChanged.has(languageKey)) applyLanguage(v[languageKey]);
  for (const k of featureKeys) if (!settingsChanged.has(k)) flags[k] = resolveFeatureFlag(k, v[k]);
  prefsReady = true;
  structuralDirty = true;
  sync();
});

const actions: Record<string, () => unknown> = {
  ping: () => true,
  status: async () => {
    const acct = personal();
    let preferredModel: string | null = null;
    if (acct) {
      const key = acct + ':model';
      const saved = (await chrome.storage.local.get(key))[key];
      preferredModel = formatModelSummary(saved);
    }
    return {
      account: accountEmail(document),
      accountKey: acct,
      inChat: chatPage(),
      preferredModel,
    };
  },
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
  titleObserver.disconnect();
  clearTimeout(scheduled);
  lifetime.abort();
  if (chrome.runtime?.id) {
    stopReading();
    chrome.storage.onChanged.removeListener(changed);
    chrome.runtime.onMessage.removeListener(listener);
  }
  document.documentElement.removeAttribute('data-dag-formula-off');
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
