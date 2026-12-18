import type { DictLookupResult, TargetLang } from '../shared/types';

const DICT_TIMEOUT_MS = 5000;
const MAX_DICT_CACHE = 300;
const dictCache = new Map<string, DictLookupResult>();

const POS_SHORT_MAP: Record<string, string> = {
  noun: 'n.',
  verb: 'v.',
  adjective: 'adj.',
  adverb: 'adv.',
  preposition: 'prep.',
  conjunction: 'conj.',
  pronoun: 'pron.',
  interjection: 'int.',
  determiner: 'det.',
  article: 'art.',
  abbreviation: 'abbr.',
  exclamation: 'excl.',
  auxiliary: 'aux.',
};

interface PartialDictInfo {
  usPhonetic?: string;
  definitions: string[];
}

async function fetchJsonWithTimeout(url: string, timeoutMs = DICT_TIMEOUT_MS): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
    });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function cleanPhonetic(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw.trim().replace(/^[/[]+|[/\]]+$/g, '').trim();
  return cleaned.length > 0 ? cleaned : undefined;
}

function dedupeAndTrimDefs(defs: string[], maxItems = 4): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of defs) {
    const line = raw.replace(/\s+/g, ' ').trim();
    if (!line || seen.has(line)) continue;
    seen.add(line);
    out.push(line);
    if (out.length >= maxItems) break;
  }
  return out;
}

async function queryYoudaoDict(word: string): Promise<PartialDictInfo> {
  const url = `https://dict.youdao.com/jsonapi?q=${encodeURIComponent(word)}&dicts=${encodeURIComponent(
    JSON.stringify({ count: 2, dicts: [['ec', 'simple']] }),
  )}`;
  const data = (await fetchJsonWithTimeout(url)) as Record<string, unknown> | null;
  if (!data || typeof data !== 'object') {
    return { definitions: [] };
  }

  let usPhonetic: string | undefined;
  const definitions: string[] = [];

  // Check simple.word[0]
  const simple = data.simple as { word?: Array<Record<string, unknown>> } | undefined;
  const simpleWord = Array.isArray(simple?.word) ? simple.word[0] : undefined;
  if (simpleWord) {
    usPhonetic =
      cleanPhonetic(simpleWord.usphone) ??
      cleanPhonetic(simpleWord.phone) ??
      cleanPhonetic(simpleWord.ukphone);
  }

  // Check ec.word[0]
  const ec = data.ec as {
    word?: Array<{
      usphone?: string;
      ukphone?: string;
      phone?: string;
      trs?: Array<{
        tr?: Array<{
          l?: {
            i?: string[];
          };
        }>;
      }>;
    }>;
  } | undefined;
  const ecWord = Array.isArray(ec?.word) ? ec.word[0] : undefined;
  if (ecWord) {
    usPhonetic =
      cleanPhonetic(ecWord.usphone) ??
      usPhonetic ??
      cleanPhonetic(ecWord.phone) ??
      cleanPhonetic(ecWord.ukphone);

    if (Array.isArray(ecWord.trs)) {
      for (const trGroup of ecWord.trs) {
        const items = trGroup?.tr;
        if (!Array.isArray(items)) continue;
        for (const item of items) {
          const lines = item?.l?.i;
          if (!Array.isArray(lines)) continue;
          for (const line of lines) {
            if (typeof line === 'string' && line.trim()) {
              definitions.push(line.trim());
            }
          }
        }
      }
    }
  }

  return {
    usPhonetic,
    definitions: dedupeAndTrimDefs(definitions, 4),
  };
}

async function queryGoogleDict(word: string, targetLang: TargetLang): Promise<PartialDictInfo> {
  const tl = targetLang === 'en' ? 'zh-CN' : targetLang;
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=${encodeURIComponent(
    tl,
  )}&dt=bd&dt=rm&q=${encodeURIComponent(word)}`;
  const data = await fetchJsonWithTimeout(url);
  if (!Array.isArray(data)) {
    return { definitions: [] };
  }

  let usPhonetic: string | undefined;
  const definitions: string[] = [];

  // Extract optional transliteration/phonetic from dt=rm
  if (Array.isArray(data[0])) {
    for (const seg of data[0] as unknown[]) {
      if (Array.isArray(seg) && seg[0] === null && typeof seg[3] === 'string') {
        const candidate = cleanPhonetic(seg[3]);
        // Only accept if it looks like phonetic notation rather than echoing the plain ASCII word
        if (candidate && candidate.toLowerCase() !== word.toLowerCase()) {
          usPhonetic = candidate;
          break;
        }
      }
    }
  }

  // Extract concise POS definitions from dt=bd
  if (Array.isArray(data[1])) {
    for (const posEntry of data[1] as unknown[]) {
      if (!Array.isArray(posEntry)) continue;
      const rawPos = typeof posEntry[0] === 'string' ? posEntry[0].toLowerCase().trim() : '';
      const words = Array.isArray(posEntry[1])
        ? (posEntry[1] as unknown[]).filter((w): w is string => typeof w === 'string' && w.trim().length > 0)
        : [];
      if (words.length === 0) continue;
      const posLabel = POS_SHORT_MAP[rawPos] ?? (rawPos ? `${rawPos}.` : '');
      const joined = words.slice(0, 4).join('，');
      definitions.push(posLabel ? `${posLabel} ${joined}` : joined);
    }
  }

  return {
    usPhonetic,
    definitions: dedupeAndTrimDefs(definitions, 4),
  };
}

function cachePut(key: string, value: DictLookupResult): void {
  if (dictCache.size >= MAX_DICT_CACHE) {
    const oldestKey = dictCache.keys().next().value;
    if (oldestKey !== undefined) {
      dictCache.delete(oldestKey);
    }
  }
  dictCache.set(key, value);
}

export async function lookupDictionary(
  rawWord: string,
  targetLang: TargetLang,
): Promise<DictLookupResult> {
  const word = rawWord.replace(/\s+/g, ' ').trim();
  if (!word || word.length > 48) {
    return { ok: true, word };
  }

  const cacheKey = `${word.toLowerCase()}:${targetLang}`;
  const cached = dictCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const [youdaoRes, googleRes] = await Promise.allSettled([
    queryYoudaoDict(word),
    queryGoogleDict(word, targetLang),
  ]);

  const youdao = youdaoRes.status === 'fulfilled' ? youdaoRes.value : { definitions: [] };
  const google = googleRes.status === 'fulfilled' ? googleRes.value : { definitions: [] };

  const usPhonetic = youdao.usPhonetic ?? google.usPhonetic;

  const isChineseTarget = targetLang === 'zh-CN' || targetLang === 'zh-TW';
  const definitions = isChineseTarget
    ? youdao.definitions.length > 0
      ? youdao.definitions
      : google.definitions
    : google.definitions.length > 0
      ? google.definitions
      : youdao.definitions;

  const result: DictLookupResult = {
    ok: true,
    word,
    ...(usPhonetic ? { usPhonetic } : {}),
    ...(definitions.length > 0 ? { definitions } : {}),
  };

  if (usPhonetic || definitions.length > 0) {
    cachePut(cacheKey, result);
  }

  return result;
}
