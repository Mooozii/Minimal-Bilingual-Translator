import { browser } from 'wxt/browser';
import type {
  CacheStats,
  EngineId,
  EngineTestResult,
  PageState,
  TargetLang,
  TranslateItemResult,
} from './types';

export type BackgroundRequest =
  | {
      type: 'TRANSLATE_TEXT';
      text: string;
      targetLang: TargetLang;
      preferredEngine: EngineId;
      forceRefresh?: boolean;
    }
  | { type: 'TEST_ENGINE'; engine: EngineId; targetLang?: TargetLang }
  | { type: 'GET_CACHE_STATS' }
  | { type: 'CLEAR_CACHE' }
  | { type: 'RESET_COOLDOWNS' }
  | { type: 'WARMUP_ENGINES' };

export type ContentRequest =
  | { type: 'GET_PAGE_STATE' }
  | { type: 'TRANSLATE_PAGE' }
  | { type: 'CLEAR_PAGE' }
  | { type: 'APPLY_SETTINGS' };

export type TranslateResponse = TranslateItemResult;
export type TestEngineResponse = EngineTestResult;
export type CacheStatsResponse = CacheStats;
export type ClearCacheResponse = { ok: true };
export type ResetCooldownsResponse = { ok: true };
export type PageStateResponse = PageState;
export type SimpleOkResponse = { ok: boolean; error?: string };

export async function sendBackgroundMessage<T>(message: BackgroundRequest): Promise<T> {
  return browser.runtime.sendMessage(message) as Promise<T>;
}

export async function sendTabMessage<T>(
  tabId: number,
  message: ContentRequest,
): Promise<T | null> {
  try {
    return (await browser.tabs.sendMessage(tabId, message)) as T;
  } catch {
    return null;
  }
}
