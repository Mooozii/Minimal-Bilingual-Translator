import { runEngine } from '../engines';
import { MAX_BATCH_CHARS, MAX_BATCH_ITEMS } from '../shared/constants';
import { alignParagraphNewlines } from '../shared/format';
import { getSettings } from '../shared/storage';
import type { EngineId, TargetLang, TranslateItemResult } from '../shared/types';
import { getCachedTranslation, putCachedTranslations } from './cache';
import { isInCooldown, recordEngineFailure, recordEngineSuccess } from './cooldown';

interface Waiter {
  resolve: (result: TranslateItemResult) => void;
}

interface BatchBucket {
  key: string;
  preferredEngine: EngineId;
  targetLang: TargetLang;
  preferEvenIfCooled?: boolean;
  items: Map<string, Waiter[]>;
  totalChars: number;
  timer: ReturnType<typeof setTimeout> | null;
}

const buckets = new Map<string, BatchBucket>();

export async function scheduleTranslation(params: {
  text: string;
  targetLang: TargetLang;
  preferredEngine: EngineId;
  forceRefresh?: boolean;
  exactEngineCache?: boolean;
  immediate?: boolean;
}): Promise<TranslateItemResult> {
  const { text, targetLang, preferredEngine, forceRefresh, exactEngineCache, immediate } = params;
  const settings = await getSettings();

  if (!forceRefresh) {
    const cached = await getCachedTranslation(
      preferredEngine,
      targetLang,
      text,
      exactEngineCache ? false : settings.crossEngineCache,
    );
    if (cached) {
      return {
        ok: true,
        translatedText: cached.text,
        usedEngine: cached.engine,
        degraded: cached.engine !== preferredEngine,
        fromCache: true,
        detectedLang: cached.detectedLang,
      };
    }
  }

  const key = exactEngineCache
    ? `${preferredEngine}:${targetLang}:exact`
    : `${preferredEngine}:${targetLang}`;
  let bucket = buckets.get(key);
  if (!bucket) {
    bucket = {
      key,
      preferredEngine,
      targetLang,
      preferEvenIfCooled: Boolean(exactEngineCache),
      items: new Map(),
      totalChars: 0,
      timer: null,
    };
    buckets.set(key, bucket);
  }

  return new Promise<TranslateItemResult>((resolve) => {
    const existing = bucket!.items.get(text);
    if (existing) {
      existing.push({ resolve });
    } else {
      bucket!.items.set(text, [{ resolve }]);
      bucket!.totalChars += text.length;
    }

    if (
      immediate ||
      bucket!.items.size >= MAX_BATCH_ITEMS ||
      bucket!.totalChars >= MAX_BATCH_CHARS
    ) {
      flushBucket(bucket!);
      return;
    }

    if (bucket!.timer === null) {
      bucket!.timer = setTimeout(() => {
        flushBucket(bucket!);
      }, settings.batchWindowMs);
    }
  });
}

function flushBucket(bucket: BatchBucket): void {
  if (bucket.timer !== null) {
    clearTimeout(bucket.timer);
    bucket.timer = null;
  }
  buckets.delete(bucket.key);

  const uniqueTexts = Array.from(bucket.items.keys());
  if (uniqueTexts.length === 0) return;

  void executeBatch(bucket, uniqueTexts);
}

async function buildEngineOrder(
  preferred: EngineId,
  preferEvenIfCooled = false,
): Promise<EngineId[]> {
  const settings = await getSettings();
  const deduped: EngineId[] = [];
  for (const eng of [preferred, ...settings.fallbackOrder]) {
    if (!deduped.includes(eng)) deduped.push(eng);
  }

  const active: EngineId[] = [];
  const cooled: EngineId[] = [];
  for (const eng of deduped) {
    if (preferEvenIfCooled && eng === preferred) {
      active.unshift(eng);
    } else if (await isInCooldown(eng)) {
      cooled.push(eng);
    } else {
      active.push(eng);
    }
  }
  return [...active, ...cooled];
}

async function executeBatch(bucket: BatchBucket, uniqueTexts: string[]): Promise<void> {
  const settings = await getSettings();
  const engines = await buildEngineOrder(bucket.preferredEngine, bucket.preferEvenIfCooled);
  let lastErrorMsg = 'All translation engines failed';

  for (const engine of engines) {
    try {
      const res = await runEngine(engine, uniqueTexts, bucket.targetLang);
      await recordEngineSuccess(engine);

      const normalizedTranslations = uniqueTexts.map((sourceText, idx) =>
        alignParagraphNewlines(res.translations[idx] ?? '', sourceText),
      );

      const cacheItems = uniqueTexts.map((sourceText, idx) => ({
        engine,
        targetLang: bucket.targetLang,
        sourceText,
        translatedText: normalizedTranslations[idx],
        detectedLang: res.detectedLang,
      }));
      void putCachedTranslations(cacheItems, settings.compressCache);

      uniqueTexts.forEach((sourceText, idx) => {
        const waiters = bucket.items.get(sourceText) ?? [];
        const payload: TranslateItemResult = {
          ok: true,
          translatedText: normalizedTranslations[idx],
          usedEngine: engine,
          degraded: engine !== bucket.preferredEngine,
          fromCache: false,
          detectedLang: res.detectedLang,
        };
        for (const w of waiters) {
          w.resolve(payload);
        }
      });
      return;
    } catch (err) {
      await recordEngineFailure(engine, err);
      lastErrorMsg = err instanceof Error ? err.message : String(err);
    }
  }

  for (const sourceText of uniqueTexts) {
    const waiters = bucket.items.get(sourceText) ?? [];
    for (const w of waiters) {
      w.resolve({ ok: false, error: lastErrorMsg });
    }
  }
}
