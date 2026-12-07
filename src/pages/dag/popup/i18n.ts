import type { FeatureKey } from '../feature-flags';
import type { ReadingSetting } from '../reading';

export type UiLang = 'en' | 'zh-CN';
export type LangPref = 'auto' | 'en' | 'zh-CN';
export type ReadingPresetId = 'compact' | 'standard' | 'wide';

export type StatusNotice =
  | { kind: 'reading-reset'; tone: 'info' }
  | { kind: 'model-saved'; tone: 'info'; model: string }
  | { kind: 'model-cleared'; tone: 'info' }
  | { kind: 'notify-denied'; tone: 'error' }
  | { kind: 'open-gemini-first'; tone: 'error' }
  | { kind: 'connect-failed'; tone: 'error' }
  | { kind: 'raw'; tone: 'info' | 'error'; message: string };

interface Copy {
  language: string;
  notGeminiTitle: string;
  notGeminiDesc: string;
  openGemini: string;
  connectionErrorTitle: string;
  retry: string;
  quickActionsAria: string;
  addToFolder: string;
  exportContent: string;
  defaultModel: string;
  modelNotSet: string;
  useCurrentModel: string;
  clearModelTitle: string;
  readingHeading: string;
  fineTune: string;
  hideFineTune: string;
  resetReading: string;
  customPreset: string;
  presets: Record<ReadingPresetId, string>;
  readingLabels: Record<ReadingSetting, string>;
  featuresHeading: string;
  features: Record<FeatureKey, { label: string; hint?: string }>;
  batchDelete: string;
  notices: {
    readingReset: string;
    modelSavedPrefix: string;
    modelCleared: string;
    notifyDenied: string;
    openGeminiFirst: string;
    connectFailed: string;
  };
}

const en: Copy = {
  language: 'Language',
  notGeminiTitle: 'Open Gemini for chat actions',
  notGeminiDesc: 'Reading & feature settings below stay synced.',
  openGemini: 'Open Gemini',
  connectionErrorTitle: 'Cannot connect to Gemini tab',
  retry: 'Retry',
  quickActionsAria: 'Quick actions',
  addToFolder: 'Add to folder',
  exportContent: 'Export content',
  defaultModel: 'Default model',
  modelNotSet: 'Not set',
  useCurrentModel: 'Use current',
  clearModelTitle: 'Clear default model',
  readingHeading: 'Reading',
  fineTune: 'Fine-tune',
  hideFineTune: 'Done',
  resetReading: 'Reset',
  customPreset: 'Custom',
  presets: {
    compact: 'Compact',
    standard: 'Standard',
    wide: 'Wide',
  },
  readingLabels: {
    width: 'Text width',
    body: 'Font size',
    heading: 'Largest heading',
    line: 'Line spacing',
  },
  featuresHeading: 'Features & alerts',
  features: {
    dagUsage: { label: 'Usage widget' },
    dagOutline: { label: 'Question outline' },
    dagTime: { label: 'Message timestamps' },
    dagFormula: { label: 'Click formula to copy' },
    dagMermaid: { label: 'Mermaid diagrams' },
    dagNotify: {
      label: 'Reply notifications',
      hint: 'Notify when a reply finishes in a background tab',
    },
  },
  batchDelete: 'Delete multiple chats',
  notices: {
    readingReset: 'Default reading settings restored',
    modelSavedPrefix: 'Default model saved · ',
    modelCleared: 'Default model cleared',
    notifyDenied: 'Chrome did not grant notification permission',
    openGeminiFirst: 'Open a Gemini chat first',
    connectFailed: 'DaG could not connect to this tab',
  },
};

const zhCN: Copy = {
  language: '界面语言',
  notGeminiTitle: '打开 Gemini 使用会话操作',
  notGeminiDesc: '下方排版与功能开关仍会实时同步',
  openGemini: '打开 Gemini',
  connectionErrorTitle: '无法连接当前 Gemini 标签页',
  retry: '重试',
  quickActionsAria: '快捷操作',
  addToFolder: '加入文件夹',
  exportContent: '导出内容',
  defaultModel: '默认模型',
  modelNotSet: '未设置',
  useCurrentModel: '设为当前',
  clearModelTitle: '清除默认模型',
  readingHeading: '阅读排版',
  fineTune: '微调',
  hideFineTune: '收起',
  resetReading: '恢复默认',
  customPreset: '自定义',
  presets: {
    compact: '紧凑',
    standard: '标准',
    wide: '宽屏',
  },
  readingLabels: {
    width: '正文宽度',
    body: '正文字号',
    heading: '最大标题',
    line: '正文行距',
  },
  featuresHeading: '功能与提醒',
  features: {
    dagUsage: { label: '额度悬浮窗' },
    dagOutline: { label: '右侧提问目录' },
    dagTime: { label: '显示消息时间' },
    dagFormula: { label: '点击公式复制' },
    dagMermaid: { label: 'Mermaid 图表渲染' },
    dagNotify: {
      label: '后台回答完成通知',
      hint: '后台标签页中的回答完成时发送系统通知',
    },
  },
  batchDelete: '批量删除对话',
  notices: {
    readingReset: '已恢复默认阅读排版',
    modelSavedPrefix: '已记住默认模型 · ',
    modelCleared: '已清除默认模型',
    notifyDenied: 'Chrome 未授予通知权限',
    openGeminiFirst: '请先打开 Gemini 对话',
    connectFailed: 'DaG 无法连接当前标签页',
  },
};

export function getCopy(lang: UiLang): Copy {
  return lang === 'zh-CN' ? zhCN : en;
}

export function formatNotice(notice: StatusNotice, lang: UiLang): string {
  const { notices } = getCopy(lang);
  switch (notice.kind) {
    case 'reading-reset':
      return notices.readingReset;
    case 'model-saved':
      return notices.modelSavedPrefix + notice.model;
    case 'model-cleared':
      return notices.modelCleared;
    case 'notify-denied':
      return notices.notifyDenied;
    case 'open-gemini-first':
      return notices.openGeminiFirst;
    case 'connect-failed':
      return notices.connectFailed;
    case 'raw':
      return notice.message;
  }
}
