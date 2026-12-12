import { browser } from 'wxt/browser';
import { normalizeNewlines } from '../shared/format';
import type { TargetLang } from '../shared/types';
import { joinBatch, splitBatch } from './batchSplitter';
import { EngineError, fetchWithTimeout, mapWithConcurrency } from './errors';
import type { EngineTranslateResult } from './google';
import { md5Bytes, md5Hex } from './md5';

const SESSION_YOUDAO_KEY = 'mt_youdao_keys';
const KEY_GETTER_SECRET = 'asdjnjfenknafdfsdfsd';
const KEY_TTL_MS = 30 * 60_000;

interface YoudaoKeys {
  secretKey: string;
  aesKey: string;
  aesIv: string;
  expiresAt: number;
}

let memoryKeys: YoudaoKeys | null = null;
let inFlightKeyPromise: Promise<YoudaoKeys> | null = null;

function mapYoudaoLang(lang: TargetLang): string {
  if (lang === 'zh-CN') return 'zh-CHS';
  if (lang === 'zh-TW') return 'zh-CHT';
  return lang;
}

function isKeysFresh(keys: YoudaoKeys | null): keys is YoudaoKeys {
  return Boolean(keys && keys.secretKey && keys.aesKey && keys.aesIv && Date.now() < keys.expiresAt);
}

async function clearYoudaoKeys(): Promise<void> {
  memoryKeys = null;
  try {
    await browser.storage.session.remove(SESSION_YOUDAO_KEY);
  } catch {
    // ignore storage.session errors
  }
}

async function fetchYoudaoKeys(): Promise<YoudaoKeys> {
  if (inFlightKeyPromise) return inFlightKeyPromise;

  inFlightKeyPromise = (async () => {
    const ts = String(Date.now());
    const sign = md5Hex(
      `client=fanyideskweb&mysticTime=${ts}&product=webfanyi&key=${KEY_GETTER_SECRET}`,
    );
    const url =
      `https://dict.youdao.com/webtranslate/key` +
      `?keyid=webfanyi-key-getter&client=fanyideskweb&product=webfanyi` +
      `&appVersion=1.0.0&vendor=web&pointParam=client,mysticTime,product` +
      `&mysticTime=${ts}&keyfrom=fanyi.web&sign=${sign}`;

    const resp = await fetchWithTimeout('youdao', url, { method: 'GET' });
    if (resp.status === 429) {
      throw new EngineError('youdao', 'RATE_LIMIT', 'Youdao key endpoint rate limited', 429);
    }
    if (!resp.ok) {
      throw new EngineError('youdao', 'AUTH', `Youdao key HTTP ${resp.status}`, resp.status);
    }

    let json: { code?: number; data?: { secretKey?: string; aesKey?: string; aesIv?: string } };
    try {
      json = (await resp.json()) as typeof json;
    } catch {
      throw new EngineError('youdao', 'PARSE', 'Youdao key endpoint returned invalid JSON');
    }

    const d = json.data;
    if (!d?.secretKey || !d?.aesKey || !d?.aesIv) {
      throw new EngineError('youdao', 'AUTH', 'Youdao key payload incomplete');
    }

    const keys: YoudaoKeys = {
      secretKey: d.secretKey,
      aesKey: d.aesKey,
      aesIv: d.aesIv,
      expiresAt: Date.now() + KEY_TTL_MS,
    };
    memoryKeys = keys;
    try {
      await browser.storage.session.set({ [SESSION_YOUDAO_KEY]: keys });
    } catch {
      // ignore storage.session errors
    }
    return keys;
  })();

  try {
    return await inFlightKeyPromise;
  } finally {
    inFlightKeyPromise = null;
  }
}

async function getYoudaoKeys(forceRefresh = false): Promise<YoudaoKeys> {
  if (!forceRefresh && isKeysFresh(memoryKeys)) {
    return memoryKeys;
  }
  if (!forceRefresh) {
    try {
      const stored = await browser.storage.session.get(SESSION_YOUDAO_KEY);
      const candidate = stored[SESSION_YOUDAO_KEY] as YoudaoKeys | undefined;
      if (isKeysFresh(candidate ?? null)) {
        memoryKeys = candidate!;
        return memoryKeys;
      }
    } catch {
      // ignore storage.session errors
    }
  }
  return fetchYoudaoKeys();
}

function base64UrlToBytes(b64url: string): Uint8Array {
  const b64 = b64url.trim().replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

async function decryptYoudaoResponse(
  encryptedBase64Url: string,
  aesKey: string,
  aesIv: string,
): Promise<string> {
  const keyBytes = md5Bytes(aesKey);
  const ivBytes = md5Bytes(aesIv);
  const cipherBytes = base64UrlToBytes(encryptedBase64Url);

  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyBytes.buffer as ArrayBuffer,
    { name: 'AES-CBC' },
    false,
    ['decrypt'],
  );
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-CBC', iv: ivBytes.buffer as ArrayBuffer },
    cryptoKey,
    cipherBytes.buffer as ArrayBuffer,
  );
  return new TextDecoder().decode(plainBuf);
}

interface YoudaoDecryptedPayload {
  code?: number;
  type?: string;
  translateResult?: Array<Array<{ tgt?: string; src?: string }>>;
}

async function requestYoudaoOnce(
  text: string,
  to: string,
  keys: YoudaoKeys,
): Promise<{ text: string; detectedLang?: string }> {
  const ts = String(Date.now());
  const sign = md5Hex(
    `client=fanyideskweb&mysticTime=${ts}&product=webfanyi&key=${keys.secretKey}`,
  );

  const body = new URLSearchParams({
    i: text,
    from: 'auto',
    to,
    useTerm: 'false',
    domain: '0',
    dictResult: 'false',
    keyid: 'webfanyi',
    sign,
    client: 'fanyideskweb',
    product: 'webfanyi',
    appVersion: '1.0.0',
    vendor: 'web',
    pointParam: 'client,mysticTime,product',
    mysticTime: ts,
    keyfrom: 'fanyi.web',
    mid: '1',
    screen: '1',
    model: '1',
    network: 'wifi',
    abtest: '0',
    yduuid: 'mt_ext',
  });

  const resp = await fetchWithTimeout('youdao', 'https://dict.youdao.com/webtranslate', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
    },
    body: body.toString(),
  });

  if (resp.status === 429 || resp.status === 503) {
    throw new EngineError('youdao', 'RATE_LIMIT', `Youdao rate limited (${resp.status})`, resp.status);
  }
  if (!resp.ok) {
    throw new EngineError('youdao', 'NETWORK', `Youdao HTTP ${resp.status}`, resp.status);
  }

  const raw = (await resp.text()).trim();
  if (!raw || raw.startsWith('{')) {
    try {
      const errJson = JSON.parse(raw) as { code?: number; msg?: string };
      throw new EngineError(
        'youdao',
        errJson.code === 50 ? 'AUTH' : 'PARSE',
        `Youdao error code=${errJson.code ?? 'unknown'}`,
      );
    } catch (e) {
      if (e instanceof EngineError) throw e;
      throw new EngineError('youdao', 'PARSE', 'Youdao returned empty/invalid payload');
    }
  }

  let decryptedStr: string;
  try {
    decryptedStr = await decryptYoudaoResponse(raw, keys.aesKey, keys.aesIv);
  } catch {
    throw new EngineError('youdao', 'AUTH', 'Youdao response decryption failed');
  }

  let parsed: YoudaoDecryptedPayload;
  try {
    parsed = JSON.parse(decryptedStr) as YoudaoDecryptedPayload;
  } catch {
    throw new EngineError('youdao', 'PARSE', 'Youdao decrypted payload is not valid JSON');
  }

  if (parsed.code !== 0 || !Array.isArray(parsed.translateResult)) {
    throw new EngineError('youdao', 'PARSE', `Youdao unexpected code=${parsed.code}`);
  }

  const paragraphs = parsed.translateResult.map((para) =>
    para.map((seg) => (seg.tgt ?? '').replace(/[\r\n]+$/, '')).join(''),
  );
  const detectedLang = typeof parsed.type === 'string' ? parsed.type.split('2')[0] : undefined;
  return {
    text: normalizeNewlines(paragraphs.join('\n')),
    detectedLang,
  };
}

async function translateSingleYoudao(
  text: string,
  to: string,
): Promise<{ text: string; detectedLang?: string }> {
  let keys = await getYoudaoKeys(false);
  try {
    return await requestYoudaoOnce(text, to, keys);
  } catch (err) {
    if (err instanceof EngineError && err.code === 'AUTH') {
      await clearYoudaoKeys();
      keys = await getYoudaoKeys(true);
      return requestYoudaoOnce(text, to, keys);
    }
    throw err;
  }
}

export async function translateYoudao(
  texts: string[],
  targetLang: TargetLang,
): Promise<EngineTranslateResult> {
  const to = mapYoudaoLang(targetLang);

  if (texts.length === 1) {
    const single = await translateSingleYoudao(texts[0], to);
    return { translations: [single.text], detectedLang: single.detectedLang };
  }

  const joined = joinBatch(texts);
  const merged = await translateSingleYoudao(joined, to);
  const split = splitBatch(merged.text, texts.length);
  if (split) {
    return { translations: split, detectedLang: merged.detectedLang };
  }

  const singles = await mapWithConcurrency(texts, 2, (t) => translateSingleYoudao(t, to));
  return {
    translations: singles.map((s) => s.text),
    detectedLang: singles[0]?.detectedLang,
  };
}
