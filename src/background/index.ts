import { browser } from 'wxt/browser';
import { runEngine } from '../engines';
import { resetGoogleChannelCooldowns } from '../engines/google';
import { resetMicrosoftChannelCooldowns, warmupMicrosoftAuth } from '../engines/microsoft';
import type { BackgroundRequest } from '../shared/messages';
import { getSettings } from '../shared/storage';
import type { EngineTestResult } from '../shared/types';
import { clearCache, getCacheStats } from './cache';
import { resetAllCooldowns } from './cooldown';
import { scheduleTranslation } from './scheduler';

async function handleBackgroundMessage(message: BackgroundRequest): Promise<unknown> {
  switch (message.type) {
    case 'TRANSLATE_TEXT': {
      return scheduleTranslation({
        text: message.text,
        targetLang: message.targetLang,
        preferredEngine: message.preferredEngine,
        forceRefresh: message.forceRefresh,
      });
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

  browser.runtime.onMessage.addListener((rawMessage, _sender, sendResponse) => {
    const message = rawMessage as BackgroundRequest | undefined;
    if (!message || typeof message.type !== 'string') return false;
    const handledTypes = new Set([
      'TRANSLATE_TEXT',
      'TEST_ENGINE',
      'GET_CACHE_STATS',
      'CLEAR_CACHE',
      'RESET_COOLDOWNS',
      'WARMUP_ENGINES',
    ]);
    if (!handledTypes.has(message.type)) return false;

    void handleBackgroundMessage(message)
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
