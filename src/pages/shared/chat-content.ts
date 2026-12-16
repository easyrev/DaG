import { featureDefaults, resolveFeatureFlag } from '../dag/feature-flags';
import { languageKey } from '../dag/language-setting';
import { setLanguagePreference, uiText } from '../dag/locale';
import { watchTheme } from '../dag/ui';
import { readingSettings, watchReading } from '../dag/reading';
import type { ChatAdapter, ChatTurn } from './chat';
import { chatMutations } from './chat-mutations';
import { chatOutline } from './chat-outline';
import { chatTimestamps } from './chat-timestamps';
import { extensionApi, sites } from './sites';

const replaced = 'dag:content-replaced';

export function startChat(
  site: ChatAdapter,
  openDialog: () => Promise<void>,
  onReady?: (signal: AbortSignal) => void,
) {
  window.dispatchEvent(new Event(replaced));
  for (const el of document.querySelectorAll('[data-dag-ui]'))
    if (el.localName.startsWith('dag-')) el.remove();
  const browser = extensionApi();
  const { name, prefix } = sites[site.id];
  const { chatPath, mountedTurns } = site;
  const lifetime = new AbortController();
  const outline = chatOutline(site);
  const timestamps = chatTimestamps(site, browser.storage, refreshTimes, lifetime.signal);
  const mutations = chatMutations(site);
  watchTheme(lifetime.signal);
  let path: string | null = null;
  let turns: ChatTurn[] = [];
  let frame = 0;
  let ready = false;
  let exporting = false;
  const flags = {
    dagOutline: Boolean(featureDefaults.dagOutline),
    dagTime: Boolean(featureDefaults.dagTime),
  };

  const stopReading = watchReading(
    (setting, value) => {
      const props = {
        width: ['--dag-' + site.id + '-width', value + 'px'],
        body: ['--dag-body', value + 'px'],
        line: ['--dag-line', String(value / 100)],
        heading: ['--dag-heading', String(value / 100)],
      };
      document.documentElement.style.setProperty(props[setting][0], props[setting][1]);
      outline.schedule();
    },
    readingSettings,
    browser.storage,
    prefix,
  );

  function refreshTimes() {
    if (ready && !exporting && !frame && path === chatPath() && flags.dagTime)
      timestamps(path, turns, true);
  }

  function sync() {
    frame = 0;
    if (!ready || exporting) return;
    path = chatPath();
    turns = path && (flags.dagOutline || flags.dagTime) ? mountedTurns() : [];
    mutations.track(turns, flags.dagTime);
    outline.sync(path, turns, flags.dagOutline);
    timestamps(path, turns, flags.dagTime);
  }

  function schedule() {
    if (!frame && !lifetime.signal.aborted) frame = requestAnimationFrame(sync);
  }

  const observer = new MutationObserver((records) => {
    if (!ready || exporting || (!flags.dagOutline && !flags.dagTime)) return;
    // SPA navigation can replace the URL before it replaces the old rows.
    if (chatPath() === path && !records.some((record) => mutations.relevant(record, flags.dagTime)))
      return;
    // Firefox suspends animation frames in background tabs. Observe both sides
    // of short streams even if generation ends before the next frame.
    if (
      flags.dagTime &&
      (document.hidden || records.some((record) => record.attributeName === 'data-is-streaming'))
    ) {
      cancelAnimationFrame(frame);
      sync();
    } else schedule();
  });
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeOldValue: true,
    attributeFilter: [
      ...site.attributes,
      'data-is-streaming',
      'datetime',
      'data-message-timestamp',
      'data-timestamp',
      'data-created-at',
      'hidden',
      'aria-hidden',
      'inert',
    ],
  });
  window.navigation?.addEventListener('currententrychange', schedule, { signal: lifetime.signal });
  window.addEventListener('popstate', schedule, { signal: lifetime.signal });
  window.addEventListener('pageshow', schedule, { signal: lifetime.signal });

  const keys = ['dagOutline', 'dagTime'] as const;
  const changed = new Set<string>();
  const settingsChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area !== 'local') return;
    if (changes[languageKey]) {
      changed.add(languageKey);
      setLanguagePreference(changes[languageKey].newValue);
      outline.render();
      refreshTimes();
    }
    for (const key of keys) {
      if (changes[prefix + key]) {
        changed.add(key);
        flags[key] = resolveFeatureFlag(key, changes[prefix + key].newValue);
        schedule();
      }
    }
  };
  browser.storage.onChanged.addListener(settingsChanged);
  const initialized = browser.storage.local
    .get([languageKey, ...keys.map((key) => prefix + key)])
    .then((stored) => {
      if (!changed.has(languageKey)) setLanguagePreference(stored[languageKey]);
      for (const key of keys)
        if (!changed.has(key)) flags[key] = resolveFeatureFlag(key, stored[prefix + key]);
    })
    .catch(() => {})
    .finally(() => {
      if (lifetime.signal.aborted) return;
      ready = true;
      onReady?.(lifetime.signal);
      cancelAnimationFrame(frame);
      sync();
    });

  function dispose() {
    if (lifetime.signal.aborted) return;
    lifetime.abort();
    observer.disconnect();
    cancelAnimationFrame(frame);
    stopReading();
    outline.dispose();
    try {
      browser.storage.onChanged.removeListener(settingsChanged);
      browser.runtime.onMessage.removeListener?.(onMessage);
    } catch {
      /* Extension context invalidated after reload. */
    }
  }

  window.addEventListener(replaced, dispose, { signal: lifetime.signal });
  window.addEventListener(
    'pagehide',
    (event) => {
      if (!event.persisted) dispose();
    },
    { signal: lifetime.signal },
  );

  async function openExport() {
    if (!chatPath())
      return {
        ok: false,
        error: uiText('Open a ' + name + ' conversation.', '请打开一个 ' + name + ' 对话。'),
      };
    if (exporting)
      return {
        ok: false,
        error: uiText('An export is already in progress.', '当前对话正在导出。'),
      };
    exporting = true;
    try {
      await openDialog();
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        error:
          error instanceof Error
            ? error.message
            : uiText('Export failed. Try again.', '导出失败，请重试。'),
      };
    } finally {
      exporting = false;
      schedule();
    }
  }

  // Use sendResponse for Chrome versions that do not await promise-returning listeners.
  const onMessage = (
    message: { type?: string } | undefined,
    _sender: chrome.runtime.MessageSender,
    respond: (response?: unknown) => void,
  ) => {
    if (message?.type === 'dag:' + site.id + ':status') {
      const conversation = !!chatPath();
      const current = !frame && path === chatPath() && (flags.dagOutline || flags.dagTime);
      respond({
        conversation,
        hasMessages: conversation && (current ? turns : mountedTurns()).length > 0,
      });
    }
    if (message?.type === 'dag:' + site.id + ':export') {
      void openExport().then(respond);
      return true;
    }
  };
  browser.runtime.onMessage.addListener(onMessage);
  return initialized;
}
