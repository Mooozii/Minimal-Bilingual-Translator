export type EngineId = 'youdao' | 'google' | 'microsoft';

export type TargetLang =
  | 'zh-CN'
  | 'zh-TW'
  | 'en'
  | 'ja'
  | 'ko'
  | 'fr'
  | 'de'
  | 'es'
  | 'ru';

export type SiteMode = 'auto' | 'manual' | 'disabled';

export type UiTheme = 'system' | 'light' | 'dark';
export type FontSizeMode = 'match' | 'custom';
export type FontColorMode = 'match' | 'muted' | 'custom';
export type TtsSlowRate = 0.7 | 0.75 | 0.8;
export type TtsChannel = 'google' | 'speechSynthesis';

export interface SiteRule {
  id: string;
  name: string;
  hosts: string[];
  pathPattern?: string;
  observeRoots: string[];
  selectors: string[];
  excludeSelectors: string[];
  builtin: boolean;
}

export interface CustomSiteRule {
  id: string;
  name: string;
  host: string;
  selector: string;
  excludeSelector?: string;
  enabled: boolean;
}

export interface ExtensionSettings {
  engine: EngineId;
  fallbackOrder: EngineId[];
  targetLang: TargetLang;
  defaultMode: Exclude<SiteMode, 'disabled'>;
  dwellDelayMs: number;
  batchWindowMs: number;
  crossEngineCache: boolean;
  siteModes: Record<string, SiteMode>;
  disabledBuiltinRules: string[];
  customRules: CustomSiteRule[];
  skipWords: string[];
  // UI & Appearance
  uiTheme: UiTheme;
  fontSizeMode: FontSizeMode;
  customFontSizePx: number;
  fontColorMode: FontColorMode;
  customFontColor: string;
  // Behavior & Filter toggles
  skipSimplifiedChinese: boolean;
  skipTraditionalChinese: boolean;
  filterUrls: boolean;
  showEngineBadge: boolean;
  hideInFullscreen: boolean;
  replaceMode: boolean;
  compressCache: boolean;
  clickToToggleCollapse: boolean;
  autoExpandXLongTweet: boolean;
  enableSelectionTranslate: boolean;
  ttsSlowRate: TtsSlowRate;
}

export interface DictLookupResult {
  ok: boolean;
  word: string;
  usPhonetic?: string;
  definitions?: string[];
}

export type TtsPlaybackState = 'loading' | 'playing' | 'ended' | 'error';

export interface TranslateItemResult {
  ok: boolean;
  translatedText?: string;
  usedEngine?: EngineId;
  degraded?: boolean;
  fromCache?: boolean;
  detectedLang?: string;
  error?: string;
}

export interface EngineTestResult {
  engine: EngineId;
  ok: boolean;
  latencyMs: number;
  sampleOutput?: string;
  error?: string;
}

export interface CacheStats {
  count: number;
  estimatedBytes: number;
}

export interface PageState {
  hostname: string;
  matchedRuleName: string | null;
  effectiveMode: SiteMode;
  translatedCount: number;
  genericActive: boolean;
}
