import { startTransition, useEffect, useOptimistic, useState, type ComponentType } from 'react';
import { resolveFeatureFlag } from '../dag/feature-flags';
import { languageKey } from '../dag/language-setting';
import { FeatureCard, PopupFrame, QuickActions } from '../dag/popup/PopupFrame';
import { getCopy, type ReadingPresetId } from '../dag/popup/i18n';
import { ReadingCard } from '../dag/popup/ReadingCard';
import { readingPresetPatch, type ReadingValues } from '../dag/popup/reading-presets';
import { readingControls, readingSettings, readingValue } from '../dag/reading';

import { extensionApi, sites, type ChatId } from './sites';

const features = ['dagOutline', 'dagTime'] as const;
const keys = [
  languageKey,
  ...readingSettings.map((setting) => readingControls[setting].key),
  ...features,
];
// Language follows the extension. Reading and features follow the site.
function storageKey(prefix: string, key: string) {
  return key === languageKey ? key : prefix + key;
}

function words(name: string, host: string) {
  return {
    en: {
      export: 'Export conversation',
      openChat: `Open a ${name} conversation.`,
      reload: `Allow access to ${host}, reload the conversation, then reopen this popup.`,
      noAccess: `Open a ${name} conversation. If one is open, allow access to ${host} and reload.`,
      empty: 'No messages to export yet. Try again once messages appear.',
      preparing: 'Reading conversation…',
      readFailed: 'Could not read saved settings.',
      saveFailed: 'Could not save settings. Try again.',
    },
    'zh-CN': {
      export: '导出对话',
      openChat: `请打开一个 ${name} 对话。`,
      reload: `请确认扩展可以访问 ${host}，然后刷新当前对话并重新打开弹窗。`,
      noAccess: `请打开一个 ${name} 对话。如果已经打开，请允许扩展访问 ${host} 并刷新页面。`,
      empty: '当前没有可导出的消息。消息显示后即可导出。',
      preparing: '正在读取对话…',
      readFailed: '无法读取已保存的设置。',
      saveFailed: '未能保存设置，请重试。',
    },
  };
}
const translations = {
  claude: words(sites.claude.name, sites.claude.host),
  chatgpt: words(sites.chatgpt.name, sites.chatgpt.host),
};

type ChatStatus = 'openChat' | 'reload' | 'noAccess' | 'empty' | 'preparing' | { error: string };

export function PopupRouter({
  Gemini,
  connectTab,
}: {
  Gemini?: ComponentType;
  connectTab?: (tabId: number) => Promise<unknown>;
}) {
  const [tab, setTab] = useState<chrome.tabs.Tab | null>();
  useEffect(() => {
    void extensionApi()
      .tabs.query({ active: true, currentWindow: true })
      .then(
        ([active]) => setTab(active ?? null),
        () => setTab(null),
      );
  }, []);
  if (tab === undefined) return null;
  if (tab?.url?.startsWith('https://chatgpt.com/'))
    return <ChatPopup site="chatgpt" tab={tab} connectTab={connectTab} />;
  return Gemini ? <Gemini /> : <ChatPopup site="claude" tab={tab} />;
}

function ChatPopup({
  site,
  tab,
  connectTab,
}: {
  site: ChatId;
  tab: chrome.tabs.Tab | null;
  connectTab?: (tabId: number) => Promise<unknown>;
}) {
  const browser = extensionApi();
  const { name, host, prefix } = sites[site];
  const [saved, setPrefs] = useState<Record<string, unknown>>({});
  const [prefs, preview] = useOptimistic(saved, (current, patch: Record<string, unknown>) => ({
    ...current,
    ...patch,
  }));
  const preference = prefs[languageKey];
  const langPref = preference === 'en' || preference === 'zh-CN' ? preference : 'auto';
  const lang =
    langPref === 'auto'
      ? browser.i18n.getUILanguage().startsWith('zh')
        ? 'zh-CN'
        : 'en'
      : langPref;
  const copy = translations[site][lang];
  const [settingsStatus, setSettingsStatus] = useState<'readFailed' | 'saveFailed' | 'reset'>();
  const [tabId, setTabId] = useState<number>();
  const [status, setStatus] = useState<ChatStatus>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  useEffect(() => {
    if (settingsStatus !== 'reset') return;
    const timer = window.setTimeout(() => setSettingsStatus(undefined), 3200);
    return () => clearTimeout(timer);
  }, [settingsStatus]);

  useEffect(() => {
    let active = true;
    const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area !== 'local') return;
      const patch: Record<string, unknown> = {};
      for (const key of keys) {
        const change = changes[storageKey(prefix, key)];
        if (change) patch[key] = change.newValue;
      }
      if (Object.keys(patch).length) setPrefs((current) => ({ ...current, ...patch }));
    };
    browser.storage.onChanged.addListener(listener);
    void browser.storage.local.get(keys.map((key) => storageKey(prefix, key))).then(
      (snapshot) => {
        // A change observed while opening the popup takes precedence over the initial read.
        if (active)
          setPrefs((current) => ({
            ...Object.fromEntries(keys.map((key) => [key, snapshot[storageKey(prefix, key)]])),
            ...current,
          }));
      },
      () => {
        if (active) setSettingsStatus('readFailed');
      },
    );
    return () => {
      active = false;
      browser.storage.onChanged.removeListener(listener);
    };
  }, [browser, prefix]);

  useEffect(() => {
    let active = true;
    async function readStatus(id: number) {
      return (await browser.tabs.sendMessage(id, { type: 'dag:' + site + ':status' })) as
        | { conversation?: boolean; hasMessages?: boolean }
        | undefined;
    }
    async function connect() {
      const url = tab?.url;
      if (tab?.id == null || (url && !url.startsWith('https://' + host + '/'))) {
        setStatus('openChat');
        return;
      }
      let reply: { conversation?: boolean; hasMessages?: boolean } | undefined;
      try {
        reply = await readStatus(tab.id);
      } catch {
        reply = undefined;
      }
      if (typeof reply?.conversation !== 'boolean' && connectTab) {
        try {
          await connectTab(tab.id);
          reply = await readStatus(tab.id);
        } catch (error) {
          if (!active) return;
          const message = error instanceof Error ? error.message.trim() : '';
          setStatus(
            message && !/Cannot access|Extension manifest must request permission/i.test(message)
              ? { error: message }
              : url
                ? 'reload'
                : 'noAccess',
          );
          return;
        }
      }
      if (!active) return;
      if (reply?.conversation === true) {
        setTabId(tab.id);
        if (reply.hasMessages === false) setStatus('empty');
      } else {
        setStatus(reply?.conversation === false ? 'openChat' : url ? 'reload' : 'noAccess');
      }
    }
    void connect();
    return () => {
      active = false;
    };
  }, [browser, connectTab, site, host, tab]);

  function save(patch: Record<string, number | boolean | string>, reset = false) {
    setSettingsStatus(reset ? 'reset' : undefined);
    // Keep the slider under the pointer while the extension writes settings.
    startTransition(async () => {
      preview(patch);
      try {
        await browser.storage.local.set(
          Object.fromEntries(
            Object.entries(patch).map(([key, value]) => [storageKey(prefix, key), value]),
          ),
        );
      } catch {
        setSettingsStatus('saveFailed');
      }
    });
  }

  const reading = {} as ReadingValues;
  for (const setting of readingSettings) {
    reading[setting] = readingValue(setting, prefs[readingControls[setting].key]);
  }

  function applyPreset(preset: ReadingPresetId) {
    save(readingPresetPatch(preset));
  }

  async function openExport() {
    if (tabId == null || busy) return;
    setBusy(true);
    setStatus('preparing');
    try {
      const reply = await browser.tabs.sendMessage(tabId, { type: 'dag:' + site + ':export' });
      if (reply?.ok === true) window.close();
      else if (reply?.ok === false)
        setStatus(
          typeof reply.error === 'string' && reply.error.trim() ? { error: reply.error } : 'empty',
        );
      else setStatus('reload');
    } catch {
      setStatus('reload');
    } finally {
      setBusy(false);
    }
  }

  return (
    <PopupFrame
      site={name}
      lang={lang}
      langPref={langPref}
      setLanguage={(next) => save({ [languageKey]: next })}
    >
      <QuickActions
        lang={lang}
        disabled={tabId == null || busy}
        onExport={() => void openExport()}
        exportLabel={copy.export}
      >
        {status && (
          <p id="export-status" role="status" className="mt-2 text-xs text-muted-foreground">
            {typeof status === 'string' ? copy[status] : status.error}
          </p>
        )}
      </QuickActions>
      <ReadingCard
        lang={lang}
        values={reading}
        onChange={(setting, value) =>
          save({ [readingControls[setting].key]: readingValue(setting, value) })
        }
        onPreset={applyPreset}
        onReset={() => save(readingPresetPatch('standard'), true)}
      />
      <FeatureCard
        lang={lang}
        rows={features}
        checked={(key) => resolveFeatureFlag(key, prefs[key])}
        onChange={(key, value) => save({ [key]: value })}
      />
      {settingsStatus === 'reset' ? (
        <output
          role="status"
          className="rounded-lg border bg-card px-3 py-2 text-[12px] leading-snug text-foreground/90"
        >
          {getCopy(lang).notices.readingReset}
        </output>
      ) : (
        settingsStatus && (
          <p
            role="alert"
            className="rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-[12px] leading-snug text-destructive"
          >
            {copy[settingsStatus]}
          </p>
        )
      )}
    </PopupFrame>
  );
}
