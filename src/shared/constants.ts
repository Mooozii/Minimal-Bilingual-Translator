import type { EngineId, ExtensionSettings, TargetLang, TtsSlowRate } from './types';

export const TTS_SLOW_RATES: TtsSlowRate[] = [0.7, 0.75, 0.8];

export const ENGINE_LABELS: Record<EngineId, string> = {
  youdao: '有道翻译',
  google: 'Google 翻译',
  microsoft: '微软翻译 (Edge)',
};

export const ENGINE_SHORT_LABELS: Record<EngineId, string> = {
  youdao: 'Y',
  google: 'G',
  microsoft: 'M',
};

export const TARGET_LANGUAGES: Array<{ code: TargetLang; label: string }> = [
  { code: 'zh-CN', label: '简体中文' },
  { code: 'zh-TW', label: '繁體中文' },
  { code: 'en', label: 'English' },
  { code: 'ja', label: '日本語' },
  { code: 'ko', label: '한국어' },
  { code: 'fr', label: 'Français' },
  { code: 'de', label: 'Deutsch' },
  { code: 'es', label: 'Español' },
  { code: 'ru', label: 'Русский' },
];

export const DEFAULT_SKIP_WORDS: string[] = [
  'ok',
  'okay',
  'yes',
  'no',
  'lol',
  'lmao',
  'rofl',
  'gg',
  'wp',
  'thx',
  'ty',
  'tysm',
  'np',
  'omg',
  'wtf',
  'brb',
  'afk',
  'imo',
  'imho',
  'fyi',
  'pls',
  'plz',
  'xd',
  'idk',
  'rip',
  'gm',
  'gn',
  'hi',
  'hey',
  'bye',
  'cool',
  'nice',
  'wow',
  'true',
  'same',
  'this',
  'based',
  'fr',
  'w',
  'l',
  '+1',
];

export const MAX_BATCH_ITEMS = 12;
export const MAX_BATCH_CHARS = 3000;
export const REQUEST_TIMEOUT_MS = 12_000;
export const COOLDOWN_MS = 60_000;
export const MAX_CACHE_ENTRIES = 10_000;

export const DEFAULT_SETTINGS: ExtensionSettings = {
  engine: 'youdao',
  fallbackOrder: ['youdao', 'google', 'microsoft'],
  targetLang: 'zh-CN',
  defaultMode: 'auto',
  dwellDelayMs: 300,
  batchWindowMs: 200,
  crossEngineCache: true,
  siteModes: {},
  disabledBuiltinRules: [],
  customRules: [],
  skipWords: DEFAULT_SKIP_WORDS,
  uiTheme: 'system',
  fontSizeMode: 'match',
  customFontSizePx: 15,
  fontColorMode: 'match',
  customFontColor: '#2563eb',
  skipSimplifiedChinese: true,
  skipTraditionalChinese: true,
  filterUrls: true,
  showEngineBadge: false,
  hideInFullscreen: true,
  replaceMode: false,
  compressCache: true,
  clickToToggleCollapse: false,
  autoExpandXLongTweet: true,
  enableSelectionTranslate: true,
  ttsSlowRate: 0.75,
};
