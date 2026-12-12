import { browser } from 'wxt/browser';
import { normalizeNewlines } from '../shared/format';
import type { TargetLang } from '../shared/types';
import { joinBatch, splitBatch } from './batchSplitter';
import { EngineError, fetchWithTimeout, mapWithConcurrency } from './errors';
import type { EngineTranslateResult } from './google';

const SESSION_EDGE_KEY = 'mt_edge_jwt';
const EDGE_AUTH_URL = 'https://edge.microsoft.com/translate/auth';
const EDGE_TRANSLATE_URL = 'https://api-edge.cognitive.microsofttranslator.com/translate';

const SESSION_BING_KEY = 'mt_bing_auth';
const BING_TRANSLATOR_HOSTS = [
  'https://www.bing.com/translator',
  'https://cn.bing.com/translator',
];

interface EdgeTokenCache {
  token: string;
  expiresAt: number;
}

interface BingAuth {
  origin: string;
  ig: string;
  iid: string;
  key: string;
  token: string;
  expiresAt: number;
}

let memoryEdgeToken: EdgeTokenCache | null = null;
let inFlightEdgePromise: Promise<string> | null = null;
let edgeCooldownUntil = 0;

let memoryBingAuth: BingAuth | null = null;
let inFlightBingPromise: Promise<BingAuth> | null = null;

export function resetMicrosoftChannelCooldowns(): void {
  edgeCooldownUntil = 0;
}

function mapMicrosoftLang(lang: TargetLang): string {
  if (lang === 'zh-CN') return 'zh-Hans';
  if (lang === 'zh-TW') return 'zh-Hant';
  return lang;
}

function parseJwtExpiryMs(jwt: string): number {
  const parts = jwt.split('.');
  if (parts.length !== 3) {
    return Date.now() + 8 * 60_000;
  }
  try {
    let b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4 !== 0) {
      b64 += '=';
    }
    const payload = JSON.parse(atob(b64)) as { exp?: number };
    if (typeof payload.exp === 'number' && Number.isFinite(payload.exp)) {
      return payload.exp * 1000;
    }
  } catch {
    // Fallback below
  }
  return Date.now() + 8 * 60_000;
}

function isEdgeTokenFresh(cache: EdgeTokenCache | null): cache is EdgeTokenCache {
  return Boolean(cache && cache.token && Date.now() < cache.expiresAt - 60_000);
}

async function clearEdgeToken(): Promise<void> {
  memoryEdgeToken = null;
  try {
    await browser.storage.session.remove(SESSION_EDGE_KEY);
  } catch {
    // ignore storage.session errors
  }
}

async function fetchEdgeToken(): Promise<string> {
  if (inFlightEdgePromise) return inFlightEdgePromise;

  inFlightEdgePromise = (async () => {
    const resp = await fetchWithTimeout('microsoft', EDGE_AUTH_URL, {
      method: 'GET',
    });

    if (resp.status === 429 || resp.status === 503) {
      throw new EngineError(
        'microsoft',
        'RATE_LIMIT',
        `Edge auth rate limited (${resp.status})`,
        resp.status,
      );
    }
    if (!resp.ok) {
      throw new EngineError('microsoft', 'AUTH', `Edge auth HTTP ${resp.status}`, resp.status);
    }

    const token = (await resp.text()).trim();
    if (!token || token.split('.').length < 3) {
      throw new EngineError('microsoft', 'AUTH', 'Edge auth returned invalid JWT');
    }

    const cache: EdgeTokenCache = {
      token,
      expiresAt: parseJwtExpiryMs(token),
    };
    memoryEdgeToken = cache;
    try {
      await browser.storage.session.set({ [SESSION_EDGE_KEY]: cache });
    } catch {
      // ignore storage.session errors
    }
    return token;
  })();

  try {
    return await inFlightEdgePromise;
  } finally {
    inFlightEdgePromise = null;
  }
}

async function getEdgeToken(forceRefresh = false): Promise<string> {
  if (!forceRefresh && isEdgeTokenFresh(memoryEdgeToken)) {
    return memoryEdgeToken.token;
  }

  if (!forceRefresh) {
    try {
      const stored = await browser.storage.session.get(SESSION_EDGE_KEY);
      const candidate = stored[SESSION_EDGE_KEY] as EdgeTokenCache | undefined;
      if (isEdgeTokenFresh(candidate ?? null)) {
        memoryEdgeToken = candidate!;
        return memoryEdgeToken.token;
      }
    } catch {
      // ignore storage.session errors
    }
  }

  return fetchEdgeToken();
}

interface MicrosoftTranslateItem {
  detectedLanguage?: { language?: string };
  translations?: Array<{ text?: string }>;
}

async function postEdgeTranslate(
  texts: string[],
  to: string,
  token: string,
): Promise<EngineTranslateResult> {
  const url = `${EDGE_TRANSLATE_URL}?api-version=3.0&to=${encodeURIComponent(to)}`;
  const resp = await fetchWithTimeout('microsoft', url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(texts.map((Text) => ({ Text }))),
  });

  if (resp.status === 401) {
    throw new EngineError('microsoft', 'AUTH', 'Edge JWT unauthorized (401)', 401);
  }
  if (resp.status === 429 || resp.status === 503) {
    throw new EngineError(
      'microsoft',
      'RATE_LIMIT',
      `Edge translate rate limited (${resp.status})`,
      resp.status,
    );
  }
  if (!resp.ok) {
    throw new EngineError(
      'microsoft',
      'NETWORK',
      `Edge translate HTTP ${resp.status}`,
      resp.status,
    );
  }

  let data: unknown;
  try {
    data = await resp.json();
  } catch {
    throw new EngineError('microsoft', 'PARSE', 'Edge translate returned invalid JSON');
  }

  if (!Array.isArray(data) || data.length !== texts.length) {
    throw new EngineError('microsoft', 'PARSE', 'Edge translate response length mismatch');
  }

  const items = data as MicrosoftTranslateItem[];
  const translations = items.map((item) => {
    const out = item?.translations?.[0]?.text;
    if (typeof out !== 'string') {
      throw new EngineError('microsoft', 'PARSE', 'Edge translate item missing text');
    }
    return normalizeNewlines(out);
  });

  return {
    translations,
    detectedLang: items[0]?.detectedLanguage?.language,
  };
}

async function translateViaEdge(
  texts: string[],
  to: string,
): Promise<EngineTranslateResult> {
  let token = await getEdgeToken(false);
  try {
    return await postEdgeTranslate(texts, to, token);
  } catch (err) {
    if (err instanceof EngineError && err.code === 'AUTH') {
      await clearEdgeToken();
      token = await getEdgeToken(true);
      return postEdgeTranslate(texts, to, token);
    }
    throw err;
  }
}

// --- Cached Bing Web Translator internal fallback ---

function isBingAuthFresh(auth: BingAuth | null): auth is BingAuth {
  return Boolean(auth && auth.token && auth.ig && Date.now() < auth.expiresAt - 60_000);
}

async function clearBingAuth(): Promise<void> {
  memoryBingAuth = null;
  try {
    await browser.storage.session.remove(SESSION_BING_KEY);
  } catch {
    // ignore storage.session errors
  }
}

async function fetchBingAuth(): Promise<BingAuth> {
  if (inFlightBingPromise) return inFlightBingPromise;

  inFlightBingPromise = (async () => {
    let lastErr: unknown;

    for (const url of BING_TRANSLATOR_HOSTS) {
      try {
        const resp = await fetchWithTimeout('microsoft', url, {
          method: 'GET',
          credentials: 'include',
        });
        if (!resp.ok) {
          throw new EngineError('microsoft', 'AUTH', `Bing page HTTP ${resp.status}`, resp.status);
        }

        const origin = new URL(resp.url || url).origin;
        const html = await resp.text();
        const ig = /IG\s*:\s*"([A-Za-z0-9]+)"/.exec(html)?.[1];
        const iid = /data-iid\s*=\s*"([^"]+)"/.exec(html)?.[1] ?? 'translator.5023';
        const abuse =
          /params_AbusePreventionHelper\s*=\s*\[\s*(\d+)\s*,\s*"([^"]+)"(?:\s*,\s*(\d+))?/.exec(
            html,
          );

        if (!ig || !abuse) {
          throw new EngineError('microsoft', 'AUTH', 'Failed to parse Bing session tokens');
        }

        const ttlMs = abuse[3] ? Math.min(Number(abuse[3]), 30 * 60_000) : 15 * 60_000;
        const auth: BingAuth = {
          origin,
          ig,
          iid,
          key: abuse[1],
          token: abuse[2],
          expiresAt: Date.now() + ttlMs,
        };

        memoryBingAuth = auth;
        try {
          await browser.storage.session.set({ [SESSION_BING_KEY]: auth });
        } catch {
          // ignore storage.session errors
        }
        return auth;
      } catch (err) {
        lastErr = err;
      }
    }

    throw lastErr instanceof Error
      ? lastErr
      : new EngineError('microsoft', 'AUTH', 'Bing auth failed');
  })();

  try {
    return await inFlightBingPromise;
  } finally {
    inFlightBingPromise = null;
  }
}

async function getBingAuth(forceRefresh = false): Promise<BingAuth> {
  if (!forceRefresh && isBingAuthFresh(memoryBingAuth)) {
    return memoryBingAuth;
  }

  if (!forceRefresh) {
    try {
      const stored = await browser.storage.session.get(SESSION_BING_KEY);
      const candidate = stored[SESSION_BING_KEY] as BingAuth | undefined;
      if (isBingAuthFresh(candidate ?? null)) {
        memoryBingAuth = candidate!;
        return memoryBingAuth;
      }
    } catch {
      // ignore storage.session errors
    }
  }

  return fetchBingAuth();
}

async function postBingTranslate(
  text: string,
  to: string,
  auth: BingAuth,
): Promise<{ text: string; detectedLang?: string }> {
  const url = `${auth.origin}/ttranslatev3?isVertical=1&IG=${encodeURIComponent(auth.ig)}&IID=${encodeURIComponent(auth.iid)}`;
  const body = new URLSearchParams({
    fromLang: 'auto-detect',
    to,
    text,
    token: auth.token,
    key: auth.key,
    tryFetchingGenderDebiasedTranslations: 'true',
  });

  const resp = await fetchWithTimeout('microsoft', url, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
    },
    body: body.toString(),
  });

  if (resp.status === 429 || resp.status === 503) {
    throw new EngineError('microsoft', 'RATE_LIMIT', `Bing rate limited (${resp.status})`, resp.status);
  }
  if (resp.status === 401 || resp.status === 403) {
    throw new EngineError('microsoft', 'AUTH', `Bing auth rejected (${resp.status})`, resp.status);
  }
  if (!resp.ok) {
    throw new EngineError('microsoft', 'NETWORK', `Bing HTTP ${resp.status}`, resp.status);
  }

  let data: unknown;
  try {
    data = await resp.json();
  } catch {
    throw new EngineError('microsoft', 'PARSE', 'Bing returned invalid JSON');
  }

  if (!Array.isArray(data)) {
    const obj = data as { statusCode?: number; errorMessage?: string } | null;
    if (obj?.statusCode === 400 || obj?.statusCode === 205) {
      throw new EngineError('microsoft', 'AUTH', `Bing token expired (${obj.statusCode})`);
    }
    throw new EngineError(
      'microsoft',
      'PARSE',
      obj?.errorMessage ?? 'Bing returned unexpected payload',
    );
  }

  const item = (data as MicrosoftTranslateItem[])[0];
  const translated = item?.translations?.[0]?.text;
  if (typeof translated !== 'string') {
    throw new EngineError('microsoft', 'PARSE', 'Bing response missing translation text');
  }
  return {
    text: normalizeNewlines(translated),
    detectedLang: item?.detectedLanguage?.language,
  };
}

async function translateSingleBing(
  text: string,
  to: string,
): Promise<{ text: string; detectedLang?: string }> {
  let auth = await getBingAuth(false);
  try {
    return await postBingTranslate(text, to, auth);
  } catch (err) {
    if (err instanceof EngineError && (err.code === 'AUTH' || err.code === 'PARSE')) {
      await clearBingAuth();
      auth = await getBingAuth(true);
      return postBingTranslate(text, to, auth);
    }
    throw err;
  }
}

async function translateViaBing(
  texts: string[],
  to: string,
): Promise<EngineTranslateResult> {
  if (texts.length === 1) {
    const single = await translateSingleBing(texts[0], to);
    return { translations: [single.text], detectedLang: single.detectedLang };
  }

  const joined = joinBatch(texts);
  if (joined.length <= 900) {
    const merged = await translateSingleBing(joined, to);
    const split = splitBatch(merged.text, texts.length);
    if (split) {
      return { translations: split, detectedLang: merged.detectedLang };
    }
  }

  const singles = await mapWithConcurrency(texts, 3, (t) => translateSingleBing(t, to));
  return {
    translations: singles.map((s) => s.text),
    detectedLang: singles[0]?.detectedLang,
  };
}

function markEdgeCooldown(err: unknown): void {
  const isNotFound = err instanceof EngineError && err.status === 404;
  edgeCooldownUntil = Date.now() + (isNotFound ? 5 * 60_000 : 60_000);
}

export async function warmupMicrosoftAuth(): Promise<void> {
  if (Date.now() < edgeCooldownUntil) {
    try {
      await getBingAuth(false);
    } catch {
      // ignore warmup errors
    }
    return;
  }

  try {
    await getEdgeToken(false);
    edgeCooldownUntil = 0;
  } catch (err) {
    markEdgeCooldown(err);
    try {
      await getBingAuth(false);
    } catch {
      // ignore warmup errors
    }
  }
}

export async function translateMicrosoft(
  texts: string[],
  targetLang: TargetLang,
): Promise<EngineTranslateResult> {
  const to = mapMicrosoftLang(targetLang);

  if (Date.now() >= edgeCooldownUntil) {
    try {
      const res = await translateViaEdge(texts, to);
      edgeCooldownUntil = 0;
      return res;
    } catch (edgeErr) {
      markEdgeCooldown(edgeErr);
      try {
        return await translateViaBing(texts, to);
      } catch {
        throw edgeErr;
      }
    }
  }

  return translateViaBing(texts, to);
}
