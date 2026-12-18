import { browser } from 'wxt/browser';
import { DEFAULT_SETTINGS } from './constants';
import type { EngineId, ExtensionSettings, SiteMode, TtsSlowRate } from './types';

const SETTINGS_KEY = 'mt_settings_v1';
const MIGRATED_YOUDAO_KEY = 'mt_migrated_youdao_default_v1';
const VALID_ENGINES: EngineId[] = ['youdao', 'google', 'microsoft'];
const VALID_TTS_SLOW_RATES: TtsSlowRate[] = [0.7, 0.75, 0.8];

function normalizeFallbackOrder(order: unknown): EngineId[] {
  if (!Array.isArray(order)) return [...DEFAULT_SETTINGS.fallbackOrder];
  const seen = new Set<EngineId>();
  const result: EngineId[] = [];
  for (const item of order) {
    if (VALID_ENGINES.includes(item as EngineId) && !seen.has(item as EngineId)) {
      seen.add(item as EngineId);
      result.push(item as EngineId);
    }
  }
  for (const eng of VALID_ENGINES) {
    if (!seen.has(eng)) result.push(eng);
  }
  return result;
}

export function normalizeSettings(raw: Partial<ExtensionSettings> | undefined): ExtensionSettings {
  const merged: ExtensionSettings = {
    ...DEFAULT_SETTINGS,
    ...(raw ?? {}),
    siteModes: {
      ...DEFAULT_SETTINGS.siteModes,
      ...(raw?.siteModes ?? {}),
    },
    disabledBuiltinRules: Array.isArray(raw?.disabledBuiltinRules)
      ? raw.disabledBuiltinRules
      : [...DEFAULT_SETTINGS.disabledBuiltinRules],
    customRules: Array.isArray(raw?.customRules)
      ? raw.customRules
      : [...DEFAULT_SETTINGS.customRules],
    skipWords: Array.isArray(raw?.skipWords)
      ? raw.skipWords
      : [...DEFAULT_SETTINGS.skipWords],
  };

  if (!VALID_ENGINES.includes(merged.engine)) {
    merged.engine = 'youdao';
  }
  merged.fallbackOrder = normalizeFallbackOrder(raw?.fallbackOrder);
  merged.dwellDelayMs = Math.min(600, Math.max(150, Number(merged.dwellDelayMs) || 300));
  merged.batchWindowMs = Math.min(600, Math.max(50, Number(merged.batchWindowMs) || 200));
  merged.customFontSizePx = Math.min(
    24,
    Math.max(12, Number(merged.customFontSizePx) || 15),
  );
  merged.clickToToggleCollapse = Boolean(merged.clickToToggleCollapse);
  merged.autoExpandXLongTweet = merged.autoExpandXLongTweet !== false;
  merged.enableSelectionTranslate = merged.enableSelectionTranslate !== false;
  const parsedSlowRate = Number(merged.ttsSlowRate) as TtsSlowRate;
  merged.ttsSlowRate = VALID_TTS_SLOW_RATES.includes(parsedSlowRate) ? parsedSlowRate : 0.75;

  return merged;
}

export async function getSettings(): Promise<ExtensionSettings> {
  const data = await browser.storage.local.get([SETTINGS_KEY, MIGRATED_YOUDAO_KEY]);
  const raw = data[SETTINGS_KEY] as Partial<ExtensionSettings> | undefined;
  let normalized = normalizeSettings(raw);
  let shouldPersistCleaned = false;

  if (raw) {
    const rawEngine = raw.engine as string | undefined;
    const rawOrder = raw.fallbackOrder as string[] | undefined;
    if (
      rawEngine === 'baidu' ||
      (Array.isArray(rawOrder) && rawOrder.includes('baidu'))
    ) {
      shouldPersistCleaned = true;
    }
  }

  if (!data[MIGRATED_YOUDAO_KEY]) {
    if (
      raw &&
      raw.engine === 'google' &&
      Array.isArray(raw.fallbackOrder) &&
      raw.fallbackOrder[0] === 'google'
    ) {
      normalized = normalizeSettings({
        ...normalized,
        engine: 'youdao',
        fallbackOrder: ['youdao', ...normalized.fallbackOrder.filter((id) => id !== 'youdao')],
      });
      shouldPersistCleaned = true;
    }
    await browser.storage.local.set({
      ...(shouldPersistCleaned ? { [SETTINGS_KEY]: normalized } : {}),
      [MIGRATED_YOUDAO_KEY]: true,
    });
  } else if (shouldPersistCleaned) {
    await browser.storage.local.set({ [SETTINGS_KEY]: normalized });
  }

  return normalized;
}

export async function saveSettings(
  partial: Partial<ExtensionSettings>,
): Promise<ExtensionSettings> {
  const current = await getSettings();
  const next = normalizeSettings({
    ...current,
    ...partial,
  });
  await browser.storage.local.set({ [SETTINGS_KEY]: next });
  return next;
}

export function getEffectiveSiteMode(
  settings: ExtensionSettings,
  hostname: string,
  hasMatchedRule: boolean,
): SiteMode {
  const host = hostname.toLowerCase();
  const override = settings.siteModes[host];
  if (override) return override;
  if (hasMatchedRule) return settings.defaultMode;
  return 'manual';
}
