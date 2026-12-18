import { browser } from 'wxt/browser';
import { runEngine } from '../engines';
import { resetGoogleChannelCooldowns } from '../engines/google';
import { resetMicrosoftChannelCooldowns, warmupMicrosoftAuth } from '../engines/microsoft';
import type { BackgroundRequest } from '../shared/messages';
import { getSettings } from '../shared/storage';
import type { EngineTestResult } from '../shared/types';
import { clearCache, getCacheStats } from './cache';
import { resetAllCooldowns } from './cooldown';
import { lookupDictionary } from './dict';
import { scheduleTranslation } from './scheduler';
import {
  handleOffscreenTtsState,
  handleTabRemovedForTts,
  startTtsPlayback,
  stopTtsPlayback,
} from './ttsManager';

async function handleBackgroundMessage(
  message: BackgroundRequest,
  senderTabId?: number,
  senderUrl?: string,
): Promise<unknown> {
  switch (message.type) {
    case 'TRANSLATE_TEXT': {
      return scheduleTranslation({
        text: message.text,
        targetLang: message.targetLang,
        preferredEngine: message.preferredEngine,
        forceRefresh: message.forceRefresh,
        exactEngineCache: message.exactEngineCache,
        immediate: message.immediate,
      });
    }
    case 'LOOKUP_DICT': {
      return lookupDictionary(message.word, message.targetLang);
    }
    case 'TTS_PLAY': {
      return startTtsPlayback({
        tabId: senderTabId,
        senderUrl,
        playbackId: message.playbackId,
        text: message.text,
        lang: message.lang,
        rate: message.rate,
      });
    }
    case 'TTS_STOP': {
      return stopTtsPlayback(message.playbackId);
    }
    case 'OFFSCREEN_TTS_STATE': {
      handleOffscreenTtsState(
        message.playbackId,
        message.state,
        message.channel,
        message.degraded,
        message.fallbackReason,
        message.error,
      );
      return { ok: true };
    }
    case 'TEST_ENGINE': {
      const settings = await getSettings();
      const targetLang = message.targetLang ?? settings.targetLang;
      const sample = targetLang === 'en' ? '你好，世界' : 'Hello, world!';
      const started = performance.now();
      try {
        const res = await runEngine(message.engine, [sample], targetLang);
        const latencyMs = Math.round(performance.now() - started);
        const out = res.translations[0] ?? '';
        const result: EngineTestResult = {
          engine: message.engine,
          ok: out.length > 0,
          latencyMs,
          sampleOutput: out,
        };
        return result;
      } catch (err) {
        const latencyMs = Math.round(performance.now() - started);
        const result: EngineTestResult = {
          engine: message.engine,
          ok: false,
          latencyMs,
          error: err instanceof Error ? err.message : String(err),
        };
        return result;
      }
    }
    case 'GET_CACHE_STATS': {
      return getCacheStats();
    }
    case 'CLEAR_CACHE': {
      await clearCache();
      return { ok: true };
    }
    case 'RESET_COOLDOWNS': {
      await resetAllCooldowns();
      resetGoogleChannelCooldowns();
      resetMicrosoftChannelCooldowns();
      return { ok: true };
    }
    case 'WARMUP_ENGINES': {
      void warmupMicrosoftAuth();
      return { ok: true };
    }
  }
}

export function initBackground(): void {
  void warmupMicrosoftAuth();

  browser.tabs.onRemoved.addListener((tabId) => {
    handleTabRemovedForTts(tabId);
  });

  browser.runtime.onMessage.addListener((rawMessage, sender, sendResponse) => {
    const message = rawMessage as BackgroundRequest | undefined;
    if (!message || typeof message.type !== 'string') return false;
    const handledTypes = new Set([
      'TRANSLATE_TEXT',
      'LOOKUP_DICT',
      'TTS_PLAY',
      'TTS_STOP',
      'OFFSCREEN_TTS_STATE',
      'TEST_ENGINE',
      'GET_CACHE_STATS',
      'CLEAR_CACHE',
      'RESET_COOLDOWNS',
      'WARMUP_ENGINES',
    ]);
    if (!handledTypes.has(message.type)) return false;

    void handleBackgroundMessage(message, sender.tab?.id, sender.url)
      .then((res) => sendResponse(res))
      .catch((err) => {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      });

    return true;
  });
}
