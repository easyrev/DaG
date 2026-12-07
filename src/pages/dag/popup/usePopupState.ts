import { useCallback, useEffect, useRef, useState } from 'react';
import {
  featureDefaults,
  featureKeys,
  resolveFeatureFlag,
  type FeatureKey,
} from '../feature-flags';
import { languageKey } from '../language-setting';
import { languagePreference, setLanguagePreference, uiLanguage } from '../locale';
import { readingControls, readingSettings, readingValue, type ReadingSetting } from '../reading';
import { inspectActiveTab } from '../runtime';
import type { LangPref, ReadingPresetId, StatusNotice, UiLang } from './i18n';

export type ReadingValues = Record<ReadingSetting, number>;

export const READING_PRESETS: Record<ReadingPresetId, ReadingValues> = {
  compact: { width: 680, body: 15, heading: 120, line: 150 },
  standard: {
    width: readingControls.width.initial,
    body: readingControls.body.initial,
    heading: readingControls.heading.initial,
    line: readingControls.line.initial,
  },
  wide: { width: 1080, body: 16, heading: 125, line: 165 },
};

export function matchReadingPreset(values: ReadingValues): ReadingPresetId | null {
  for (const id of ['compact', 'standard', 'wide'] as const) {
    const preset = READING_PRESETS[id];
    if (readingSettings.every((key) => values[key] === preset[key])) return id;
  }
  return null;
}

export function formatReadingValue(setting: ReadingSetting, value: number): string {
  if (setting === 'line') {
    return (value / 100).toFixed(2).replace(/\.?0+$/, '') + '×';
  }
  return value + readingControls[setting].unit;
}

export interface PageStatus {
  account: string | null;
  accountKey: string | null;
  inChat: boolean;
  preferredModel: string | null;
}

export type TabConnection =
  | { kind: 'loading' }
  | { kind: 'connected'; tabId: number; page: PageStatus }
  | { kind: 'not-gemini' }
  | { kind: 'error'; error: string };

const DEFAULT_PAGE: PageStatus = {
  account: null,
  accountKey: null,
  inChat: false,
  preferredModel: null,
};

export type PopupAction = 'move' | 'export' | 'remember' | 'forget' | 'batch';

export function usePopupState() {
  const [langPref, setLangPrefState] = useState<LangPref>(() => languagePreference());
  const [lang, setLang] = useState<UiLang>(() => uiLanguage());
  const [reading, setReading] = useState<ReadingValues>(() => ({ ...READING_PRESETS.standard }));
  const [features, setFeatures] = useState<Record<FeatureKey, boolean>>(() => ({
    ...featureDefaults,
  }));
  const [connection, setConnection] = useState<TabConnection>({ kind: 'loading' });
  const [busyAction, setBusyAction] = useState<PopupAction | null>(null);
  const [notice, setNotice] = useState<StatusNotice | null>(null);

  const touchedKeysRef = useRef(new Set<string>());
  const accountKeyRef = useRef<string | null>(null);
  const noticeTimerRef = useRef<number | undefined>(undefined);

  const showNotice = useCallback((next: StatusNotice | null) => {
    window.clearTimeout(noticeTimerRef.current);
    setNotice(next);
    if (next && next.tone === 'info') {
      noticeTimerRef.current = window.setTimeout(() => {
        setNotice((current) => (current === next ? null : current));
      }, 3200);
    }
  }, []);

  useEffect(() => {
    return () => window.clearTimeout(noticeTimerRef.current);
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const applyLanguageValue = useCallback((value: unknown) => {
    setLanguagePreference(value);
    setLangPrefState(languagePreference());
    setLang(uiLanguage());
  }, []);

  // Hydrate & subscribe to chrome.storage.local
  useEffect(() => {
    let active = true;
    const touched = touchedKeysRef.current;

    const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area !== 'local' || !active) return;

      if (changes[languageKey]) {
        touched.add(languageKey);
        applyLanguageValue(changes[languageKey].newValue);
      }

      const readingPatch: Partial<ReadingValues> = {};
      let readingChanged = false;
      for (const setting of readingSettings) {
        const storageKey = readingControls[setting].key;
        if (changes[storageKey]) {
          touched.add(storageKey);
          readingPatch[setting] = readingValue(setting, changes[storageKey].newValue);
          readingChanged = true;
        }
      }
      if (readingChanged) {
        setReading((prev) => ({ ...prev, ...readingPatch }));
      }

      const featurePatch: Partial<Record<FeatureKey, boolean>> = {};
      let featureChanged = false;
      for (const key of featureKeys) {
        if (changes[key]) {
          touched.add(key);
          featurePatch[key] = resolveFeatureFlag(key, changes[key].newValue);
          featureChanged = true;
        }
      }
      if (featureChanged) {
        setFeatures((prev) => ({ ...prev, ...featurePatch }));
      }

      const modelKey = accountKeyRef.current ? `${accountKeyRef.current}:model` : null;
      if (modelKey && changes[modelKey]) {
        const nextVal = changes[modelKey].newValue as { label?: string } | undefined;
        const label = typeof nextVal?.label === 'string' && nextVal.label ? nextVal.label : null;
        setConnection((prev) =>
          prev.kind === 'connected'
            ? { ...prev, page: { ...prev.page, preferredModel: label } }
            : prev,
        );
      }
    };

    chrome.storage?.onChanged?.addListener(listener);

    const keys = [
      languageKey,
      ...readingSettings.map((s) => readingControls[s].key),
      ...featureKeys,
    ];
    void chrome.storage?.local?.get(keys).then((stored) => {
      if (!active || !stored) return;
      if (!touched.has(languageKey)) {
        applyLanguageValue(stored[languageKey]);
      }
      setReading((prev) => {
        const next = { ...prev };
        for (const setting of readingSettings) {
          const storageKey = readingControls[setting].key;
          if (!touched.has(storageKey)) {
            next[setting] = readingValue(setting, stored[storageKey]);
          }
        }
        return next;
      });
      setFeatures((prev) => {
        const next = { ...prev };
        for (const key of featureKeys) {
          if (!touched.has(key)) {
            next[key] = resolveFeatureFlag(key, stored[key]);
          }
        }
        return next;
      });
    });

    return () => {
      active = false;
      chrome.storage?.onChanged?.removeListener(listener);
    };
  }, [applyLanguageValue]);

  const connect = useCallback(async () => {
    setConnection({ kind: 'loading' });
    const result = await inspectActiveTab();
    if (result.kind === 'not-gemini') {
      accountKeyRef.current = null;
      setConnection({ kind: 'not-gemini' });
      return;
    }
    if (result.kind === 'error') {
      accountKeyRef.current = null;
      setConnection({ kind: 'error', error: result.error });
      return;
    }

    let page: PageStatus = DEFAULT_PAGE;
    try {
      const reply = (await chrome.tabs.sendMessage(
        result.tabId,
        { dagAction: 'status' },
        { frameId: 0 },
      )) as { ok?: boolean; value?: Partial<PageStatus> } | undefined;
      if (reply?.ok && reply.value) {
        page = {
          account: reply.value.account ?? null,
          accountKey: reply.value.accountKey ?? null,
          inChat: reply.value.inChat === true,
          preferredModel: reply.value.preferredModel ?? null,
        };
      }
    } catch {
      /* Older content script without status action: keep actions available. */
    }
    accountKeyRef.current = page.accountKey;
    setConnection({ kind: 'connected', tabId: result.tabId, page });
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void connect();
    }, 20);
    return () => window.clearTimeout(timer);
  }, [connect]);

  const setLanguage = useCallback(
    async (next: LangPref) => {
      touchedKeysRef.current.add(languageKey);
      applyLanguageValue(next);
      try {
        await chrome.storage.local.set({ [languageKey]: next });
      } catch (error) {
        showNotice({ kind: 'raw', tone: 'error', message: String(error) });
      }
    },
    [applyLanguageValue, showNotice],
  );

  const setReadingSetting = useCallback((setting: ReadingSetting, value: number) => {
    const key = readingControls[setting].key;
    const clamped = readingValue(setting, value);
    touchedKeysRef.current.add(key);
    setReading((prev) => (prev[setting] === clamped ? prev : { ...prev, [setting]: clamped }));
    void chrome.storage.local.set({ [key]: clamped });
  }, []);

  const applyReadingPreset = useCallback((presetId: ReadingPresetId) => {
    const values = READING_PRESETS[presetId];
    const patch: Record<string, number> = {};
    for (const setting of readingSettings) {
      const key = readingControls[setting].key;
      touchedKeysRef.current.add(key);
      patch[key] = values[setting];
    }
    setReading({ ...values });
    void chrome.storage.local.set(patch);
  }, []);

  const resetReading = useCallback(() => {
    applyReadingPreset('standard');
    showNotice({ kind: 'reading-reset', tone: 'info' });
  }, [applyReadingPreset, showNotice]);

  const setFeature = useCallback(
    async (key: FeatureKey, checked: boolean) => {
      touchedKeysRef.current.add(key);
      if (key === 'dagNotify' && checked) {
        const granted = await chrome.permissions?.request?.({ permissions: ['notifications'] });
        if (!granted) {
          setFeatures((prev) => ({ ...prev, [key]: false }));
          showNotice({ kind: 'notify-denied', tone: 'error' });
          return;
        }
      }
      setFeatures((prev) => ({ ...prev, [key]: checked }));
      await chrome.storage.local.set({ [key]: checked });
    },
    [showNotice],
  );

  const runAction = useCallback(
    async (action: PopupAction) => {
      if (connection.kind !== 'connected' || busyAction) return;
      showNotice(null);
      setBusyAction(action);
      try {
        const reply = (await chrome.tabs.sendMessage(
          connection.tabId,
          { dagAction: action },
          { frameId: 0 },
        )) as { ok?: boolean; value?: string; error?: string } | undefined;

        if (!reply?.ok) {
          if (reply?.error) {
            showNotice({ kind: 'raw', tone: 'error', message: reply.error });
          } else {
            showNotice({ kind: 'open-gemini-first', tone: 'error' });
          }
          return;
        }

        if (action === 'move' || action === 'export' || action === 'batch') {
          window.close();
          return;
        }

        if (action === 'remember') {
          const modelName = reply.value ?? '';
          setConnection((prev) =>
            prev.kind === 'connected'
              ? {
                  ...prev,
                  page: { ...prev.page, preferredModel: modelName || prev.page.preferredModel },
                }
              : prev,
          );
          showNotice({ kind: 'model-saved', tone: 'info', model: modelName });
        } else if (action === 'forget') {
          setConnection((prev) =>
            prev.kind === 'connected'
              ? { ...prev, page: { ...prev.page, preferredModel: null } }
              : prev,
          );
          showNotice({ kind: 'model-cleared', tone: 'info' });
        }
      } catch (error) {
        showNotice(
          error instanceof Error
            ? { kind: 'raw', tone: 'error', message: error.message }
            : { kind: 'connect-failed', tone: 'error' },
        );
      } finally {
        setBusyAction(null);
      }
    },
    [busyAction, connection, showNotice],
  );

  const openGemini = useCallback(() => {
    void chrome.tabs.create({ url: 'https://gemini.google.com/app' });
    window.close();
  }, []);

  return {
    langPref,
    lang,
    reading,
    features,
    connection,
    busyAction,
    notice,
    setLanguage,
    setReadingSetting,
    applyReadingPreset,
    resetReading,
    setFeature,
    runAction,
    openGemini,
    retryConnect: connect,
  };
}
