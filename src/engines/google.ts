import { normalizeNewlines } from '../shared/format';
import type { TargetLang } from '../shared/types';
import { joinBatch, splitBatch } from './batchSplitter';
import { EngineError, fetchWithTimeout, mapWithConcurrency, type EngineErrorCode } from './errors';

export interface EngineTranslateResult {
  translations: string[];
  detectedLang?: string;
}

type GoogleChannel = 'gtx' | 'clients5' | 'mobile';

const CHANNEL_ORDER: GoogleChannel[] = ['gtx', 'clients5', 'mobile'];
const channelCooldownUntil: Record<GoogleChannel, number> = {
  gtx: 0,
  clients5: 0,
  mobile: 0,
};

export function resetGoogleChannelCooldowns(): void {
  channelCooldownUntil.gtx = 0;
  channelCooldownUntil.clients5 = 0;
  channelCooldownUntil.mobile = 0;
}

function mapGoogleLang(lang: TargetLang): string {
  return lang;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)));
}

function checkGoogleHttpStatus(resp: Response, channelLabel: string): void {
  if (resp.status === 429 || resp.status === 503) {
    throw new EngineError(
      'google',
      'RATE_LIMIT',
      `Google ${channelLabel} rate limited (${resp.status})`,
      resp.status,
    );
  }
  if (resp.status === 403) {
    throw new EngineError(
      'google',
      'BLOCKED',
      `Google ${channelLabel} blocked (${resp.status})`,
      resp.status,
    );
  }
  if (!resp.ok) {
    throw new EngineError(
      'google',
      'NETWORK',
      `Google ${channelLabel} HTTP ${resp.status}`,
      resp.status,
    );
  }
}

async function translateSingleGtx(
  text: string,
  tl: string,
): Promise<{ text: string; detectedLang?: string }> {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(tl)}&dt=t`;
  const resp = await fetchWithTimeout('google', url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
    },
    body: `q=${encodeURIComponent(text)}`,
  });

  checkGoogleHttpStatus(resp, 'gtx');

  let data: unknown;
  try {
    data = await resp.json();
  } catch {
    throw new EngineError('google', 'PARSE', 'Google gtx returned invalid JSON');
  }

  if (!Array.isArray(data) || !Array.isArray(data[0])) {
    throw new EngineError('google', 'PARSE', 'Google gtx unexpected response shape');
  }

  let out = '';
  for (const seg of data[0] as unknown[]) {
    if (Array.isArray(seg) && typeof seg[0] === 'string') {
      out += seg[0];
    }
  }
  const detectedLang = typeof data[2] === 'string' ? data[2] : undefined;
  return { text: normalizeNewlines(out), detectedLang };
}

async function translateViaGtx(
  texts: string[],
  tl: string,
): Promise<EngineTranslateResult> {
  if (texts.length === 1) {
    const single = await translateSingleGtx(texts[0], tl);
    return { translations: [single.text], detectedLang: single.detectedLang };
  }

  const joined = joinBatch(texts);
  const batchRes = await translateSingleGtx(joined, tl);
  const split = splitBatch(batchRes.text, texts.length);
  if (split) {
    return { translations: split, detectedLang: batchRes.detectedLang };
  }

  const singles = await mapWithConcurrency(texts, 3, (t) => translateSingleGtx(t, tl));
  return {
    translations: singles.map((s) => s.text),
    detectedLang: singles[0]?.detectedLang,
  };
}

function parseClients5Response(data: unknown): { text: string; detectedLang?: string } {
  if (Array.isArray(data)) {
    // Shape 1: [["translated text", "en"]] or [["seg1", "en"], ["seg2", "en"]]
    if (Array.isArray(data[0])) {
      let out = '';
      let detectedLang: string | undefined;
      for (const item of data as unknown[]) {
        if (Array.isArray(item) && typeof item[0] === 'string') {
          out += item[0];
          if (!detectedLang && typeof item[1] === 'string') {
            detectedLang = item[1];
          }
        }
      }
      if (out.trim().length > 0) {
        return { text: normalizeNewlines(out), detectedLang };
      }
    }

    // Shape 2: ["translated text"]
    if (typeof data[0] === 'string') {
      const joined = (data as unknown[])
        .filter((s): s is string => typeof s === 'string')
        .join('');
      if (joined.trim().length > 0) {
        return { text: normalizeNewlines(joined) };
      }
    }
  }

  // Shape 3: { sentences: [{ trans?: string }], src?: string }
  if (data && typeof data === 'object') {
    const obj = data as { sentences?: Array<{ trans?: string }>; src?: string };
    if (Array.isArray(obj.sentences)) {
      const out = obj.sentences.map((s) => s?.trans ?? '').join('');
      if (out.trim().length > 0) {
        return { text: normalizeNewlines(out), detectedLang: typeof obj.src === 'string' ? obj.src : undefined };
      }
    }
  }

  throw new EngineError('google', 'PARSE', 'Google clients5 unexpected response shape');
}

async function translateSingleClients5(
  text: string,
  tl: string,
): Promise<{ text: string; detectedLang?: string }> {
  const encoded = encodeURIComponent(text);
  const baseUrl = `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=${encodeURIComponent(tl)}`;

  const resp =
    encoded.length <= 1500
      ? await fetchWithTimeout('google', `${baseUrl}&q=${encoded}`, { method: 'GET' })
      : await fetchWithTimeout('google', baseUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          },
          body: `q=${encoded}`,
        });

  checkGoogleHttpStatus(resp, 'clients5');

  let data: unknown;
  try {
    data = await resp.json();
  } catch {
    throw new EngineError('google', 'PARSE', 'Google clients5 returned invalid JSON');
  }

  return parseClients5Response(data);
}

async function translateViaClients5(
  texts: string[],
  tl: string,
): Promise<EngineTranslateResult> {
  if (texts.length === 1) {
    const single = await translateSingleClients5(texts[0], tl);
    return { translations: [single.text], detectedLang: single.detectedLang };
  }

  const joined = joinBatch(texts);
  const batchRes = await translateSingleClients5(joined, tl);
  const split = splitBatch(batchRes.text, texts.length);
  if (split) {
    return { translations: split, detectedLang: batchRes.detectedLang };
  }

  const singles = await mapWithConcurrency(texts, 3, (t) => translateSingleClients5(t, tl));
  return {
    translations: singles.map((s) => s.text),
    detectedLang: singles[0]?.detectedLang,
  };
}

async function translateSingleMobile(text: string, tl: string): Promise<string> {
  const url = `https://translate.google.com/m?sl=auto&tl=${encodeURIComponent(tl)}&q=${encodeURIComponent(text)}`;
  const resp = await fetchWithTimeout('google', url, { method: 'GET' });

  checkGoogleHttpStatus(resp, 'mobile');

  const html = await resp.text();
  const match =
    /<div[^>]*class=["'][^"']*result-container[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(html) ??
    /<div[^>]*class=["'][^"']*\bt0\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(html);

  if (!match) {
    throw new EngineError('google', 'PARSE', 'Google mobile result-container missing');
  }
  return normalizeNewlines(decodeHtmlEntities(match[1].replace(/<[^>]+>/g, '')));
}

async function translateViaMobile(
  texts: string[],
  tl: string,
): Promise<EngineTranslateResult> {
  if (texts.length === 1) {
    const single = await translateSingleMobile(texts[0], tl);
    return { translations: [single] };
  }

  const joined = joinBatch(texts);
  if (encodeURIComponent(joined).length <= 1500) {
    const merged = await translateSingleMobile(joined, tl);
    const split = splitBatch(merged, texts.length);
    if (split) {
      return { translations: split };
    }
  }

  const singles = await mapWithConcurrency(texts, 2, (t) => translateSingleMobile(t, tl));
  return { translations: singles };
}

function runGoogleChannel(
  channel: GoogleChannel,
  texts: string[],
  tl: string,
): Promise<EngineTranslateResult> {
  switch (channel) {
    case 'gtx':
      return translateViaGtx(texts, tl);
    case 'clients5':
      return translateViaClients5(texts, tl);
    case 'mobile':
      return translateViaMobile(texts, tl);
  }
}

export async function translateGoogle(
  texts: string[],
  targetLang: TargetLang,
): Promise<EngineTranslateResult> {
  const tl = mapGoogleLang(targetLang);
  const now = Date.now();
  const available: GoogleChannel[] = [];
  const cooled: GoogleChannel[] = [];

  for (const ch of CHANNEL_ORDER) {
    if (now < channelCooldownUntil[ch]) {
      cooled.push(ch);
    } else {
      available.push(ch);
    }
  }

  const orderedChannels = [...available, ...cooled];
  const errors: string[] = [];
  let lastCode: EngineErrorCode = 'NETWORK';

  for (const ch of orderedChannels) {
    try {
      const res = await runGoogleChannel(ch, texts, tl);
      channelCooldownUntil[ch] = 0;
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`${ch}: ${msg}`);
      if (err instanceof EngineError) {
        lastCode = err.code;
        const cooldownMs =
          err.code === 'RATE_LIMIT' || err.code === 'BLOCKED' || err.code === 'TIMEOUT'
            ? 60_000
            : 30_000;
        channelCooldownUntil[ch] = Date.now() + cooldownMs;
      } else {
        channelCooldownUntil[ch] = Date.now() + 30_000;
      }
    }
  }

  throw new EngineError(
    'google',
    lastCode,
    `Google 所有通道均失败 (${errors.join(' | ')})`,
  );
}
