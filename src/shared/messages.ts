import { browser } from 'wxt/browser';
import type {
  CacheStats,
  DictLookupResult,
  EngineId,
  EngineTestResult,
  PageState,
  TargetLang,
  TranslateItemResult,
  TtsChannel,
  TtsPlaybackState,
} from './types';

export type BackgroundRequest =
  | {
      type: 'TRANSLATE_TEXT';
      text: string;
      targetLang: TargetLang;
      preferredEngine: EngineId;
      forceRefresh?: boolean;
      exactEngineCache?: boolean;
      immediate?: boolean;
    }
  | { type: 'LOOKUP_DICT'; word: string; targetLang: TargetLang }
  | {
      type: 'TTS_PLAY';
      playbackId: string;
      text: string;
      lang?: string;
      rate?: number;
    }
  | { type: 'TTS_STOP'; playbackId?: string }
  | {
      type: 'OFFSCREEN_TTS_STATE';
      playbackId: string;
      state: TtsPlaybackState;
      channel?: TtsChannel;
      degraded?: boolean;
      fallbackReason?: string;
      error?: string;
    }
  | { type: 'TEST_ENGINE'; engine: EngineId; targetLang?: TargetLang }
  | { type: 'GET_CACHE_STATS' }
  | { type: 'CLEAR_CACHE' }
  | { type: 'RESET_COOLDOWNS' }
  | { type: 'WARMUP_ENGINES' };

export type OffscreenRequest =
  | {
      type: 'OFFSCREEN_TTS_PLAY';
      playbackId: string;
      text: string;
      lang: string;
      rate: number;
    }
  | { type: 'OFFSCREEN_TTS_STOP' };

export type ContentRequest =
  | { type: 'GET_PAGE_STATE' }
  | { type: 'TRANSLATE_PAGE' }
  | { type: 'CLEAR_PAGE' }
  | { type: 'APPLY_SETTINGS' }
  | {
      type: 'TTS_STATE_UPDATE';
      playbackId: string;
      state: TtsPlaybackState;
      channel?: TtsChannel;
      degraded?: boolean;
      fallbackReason?: string;
      error?: string;
    };

export type TranslateResponse = TranslateItemResult;
export type DictLookupResponse = DictLookupResult;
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
