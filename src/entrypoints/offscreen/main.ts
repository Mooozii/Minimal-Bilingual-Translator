import { browser } from 'wxt/browser';
import type { OffscreenRequest } from '../../shared/messages';
import type { TtsChannel, TtsPlaybackState } from '../../shared/types';

const FETCH_TIMEOUT_MS = 6000;
const MAX_CHUNK_CHARS = 160;

type FetchAudioResult =
  | { ok: true; blobUrl: string }
  | { ok: false; reason: string };

let currentSessionId = 0;
let currentPlaybackId: string | null = null;
let currentAudio: HTMLAudioElement | null = null;
const activeControllers = new Set<AbortController>();
const activeObjectUrls = new Set<string>();
const activeTimers = new Set<number>();

function notifyState(
  playbackId: string,
  state: TtsPlaybackState,
  channel?: TtsChannel,
  degraded?: boolean,
  fallbackReason?: string,
  error?: string,
): void {
  void browser.runtime
    .sendMessage({
      type: 'OFFSCREEN_TTS_STATE',
      playbackId,
      state,
      ...(channel ? { channel } : {}),
      ...(typeof degraded === 'boolean' ? { degraded } : {}),
      ...(fallbackReason ? { fallbackReason } : {}),
      ...(error ? { error } : {}),
    })
    .catch(() => {});
}

function trackObjectUrl(url: string): string {
  activeObjectUrls.add(url);
  return url;
}

function revokeObjectUrl(url: string | null | undefined): void {
  if (!url) return;
  if (activeObjectUrls.has(url)) {
    activeObjectUrls.delete(url);
  }
  try {
    URL.revokeObjectURL(url);
  } catch {
    // ignore
  }
}

function stopCurrentPlayback(): void {
  currentSessionId += 1;
  currentPlaybackId = null;

  for (const timer of activeTimers) {
    window.clearTimeout(timer);
  }
  activeTimers.clear();

  for (const ctrl of activeControllers) {
    try {
      ctrl.abort();
    } catch {
      // ignore
    }
  }
  activeControllers.clear();

  if (currentAudio) {
    try {
      currentAudio.pause();
      currentAudio.onended = null;
      currentAudio.onerror = null;
      currentAudio.onloadedmetadata = null;
      currentAudio.removeAttribute('src');
      currentAudio.load();
    } catch {
      // ignore
    }
    currentAudio = null;
  }

  for (const url of activeObjectUrls) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
  }
  activeObjectUrls.clear();

  try {
    window.speechSynthesis?.cancel();
  } catch {
    // ignore
  }
}

function hardSplitText(text: string, maxChars: number): string[] {
  const out: string[] = [];
  let remaining = text.trim();

  while (remaining.length > maxChars) {
    const slice = remaining.slice(0, maxChars);
    const lastSpace = slice.lastIndexOf(' ');
    const cut = lastSpace >= Math.floor(maxChars * 0.45) ? lastSpace : maxChars;
    const part = remaining.slice(0, cut).trim();
    if (part) out.push(part);
    remaining = remaining.slice(cut).trim();
  }

  if (remaining) out.push(remaining);
  return out;
}

function splitByPattern(text: string, regex: RegExp): string[] {
  const parts: string[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    const end = match.index + match[0].length;
    const seg = text.slice(lastIndex, end).trim();
    if (seg) parts.push(seg);
    lastIndex = end;
  }

  const tail = text.slice(lastIndex).trim();
  if (tail) parts.push(tail);
  return parts;
}

export function splitTextForTts(rawText: string, maxChars = MAX_CHUNK_CHARS): string[] {
  const normalized = rawText
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();

  if (!normalized) return [];
  if (normalized.length <= maxChars) return [normalized];

  const sentences = splitByPattern(normalized, /(?:[.!?。！？;；]+["'”’)\]]*|\n+)/g);

  const atomicPieces: string[] = [];
  for (const sentence of sentences) {
    if (sentence.length <= maxChars) {
      atomicPieces.push(sentence);
      continue;
    }
    const clauses = splitByPattern(sentence, /[,，、:：—–\-]+/g);
    for (const clause of clauses) {
      if (clause.length <= maxChars) {
        atomicPieces.push(clause);
      } else {
        atomicPieces.push(...hardSplitText(clause, maxChars));
      }
    }
  }

  const chunks: string[] = [];
  let buffer = '';
  for (const piece of atomicPieces) {
    if (!buffer) {
      buffer = piece;
      continue;
    }
    const sep = /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]$/.test(buffer) ? '' : ' ';
    if (buffer.length + sep.length + piece.length <= maxChars) {
      buffer = `${buffer}${sep}${piece}`;
    } else {
      chunks.push(buffer);
      buffer = piece;
    }
  }
  if (buffer) chunks.push(buffer);

  return chunks;
}

function mapGoogleTtsLang(lang: string): string {
  const lower = lang.toLowerCase();
  if (lower.startsWith('en')) return 'en-US';
  if (lower === 'zh-tw' || lower === 'zh-hk') return 'zh-TW';
  if (lower.startsWith('zh')) return 'zh-CN';
  if (lower.startsWith('ja')) return 'ja';
  if (lower.startsWith('ko')) return 'ko';
  if (lower.startsWith('fr')) return 'fr';
  if (lower.startsWith('de')) return 'de';
  if (lower.startsWith('es')) return 'es';
  if (lower.startsWith('ru')) return 'ru';
  return 'en-US';
}

function detectTextErrorPayload(bytes: Uint8Array): string | null {
  let start = 0;
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    start = 3;
  }
  while (
    start < bytes.length &&
    start < 32 &&
    (bytes[start] === 0x20 ||
      bytes[start] === 0x09 ||
      bytes[start] === 0x0a ||
      bytes[start] === 0x0d)
  ) {
    start++;
  }
  if (start >= bytes.length) return '空响应体';

  const sample = bytes.subarray(start, Math.min(bytes.length, start + 32));
  let head = '';
  for (let i = 0; i < sample.length; i++) {
    head += String.fromCharCode(sample[i]);
  }
  const lower = head.toLowerCase();
  if (lower.startsWith('<!doctype') || lower.startsWith('<html') || lower.startsWith('<?xml')) {
    return '返回HTML报错页';
  }
  if (lower.startsWith('{')) {
    return '返回JSON错误';
  }
  return null;
}

async function fetchGoogleAudio(
  chunk: string,
  lang: string,
  sessionId: number,
): Promise<FetchAudioResult> {
  if (sessionId !== currentSessionId) {
    return { ok: false, reason: '已中止' };
  }

  const tl = mapGoogleTtsLang(lang);
  const url = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(
    tl,
  )}&q=${encodeURIComponent(chunk)}`;

  const controller = new AbortController();
  activeControllers.add(controller);
  let timedOut = false;
  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, FETCH_TIMEOUT_MS);
  activeTimers.add(timer);

  try {
    const resp = await fetch(url, {
      method: 'GET',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    });

    if (sessionId !== currentSessionId) {
      return { ok: false, reason: '已中止' };
    }

    if (!resp.ok) {
      return { ok: false, reason: `HTTP ${resp.status}` };
    }

    const mimeBase = (resp.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    const isAllowedMime =
      mimeBase === '' ||
      mimeBase.startsWith('audio/') ||
      mimeBase === 'application/octet-stream';

    if (!isAllowedMime) {
      return { ok: false, reason: `Content-Type=${mimeBase}` };
    }

    const buffer = await resp.arrayBuffer();
    if (sessionId !== currentSessionId) {
      return { ok: false, reason: '已中止' };
    }

    if (buffer.byteLength <= 200) {
      return { ok: false, reason: `响应体过小(${buffer.byteLength}B)` };
    }

    const textErr = detectTextErrorPayload(new Uint8Array(buffer));
    if (textErr) {
      return { ok: false, reason: textErr };
    }

    const blobType = mimeBase.startsWith('audio/') ? mimeBase : 'audio/mpeg';
    const blob = new Blob([buffer], { type: blobType });
    return {
      ok: true,
      blobUrl: trackObjectUrl(URL.createObjectURL(blob)),
    };
  } catch (err) {
    if (timedOut) {
      return { ok: false, reason: `请求超时(${FETCH_TIMEOUT_MS / 1000}s)` };
    }
    if (sessionId !== currentSessionId) {
      return { ok: false, reason: '已中止' };
    }
    return {
      ok: false,
      reason: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
    };
  } finally {
    window.clearTimeout(timer);
    activeTimers.delete(timer);
    activeControllers.delete(controller);
  }
}

function formatMediaError(audio: HTMLAudioElement): string {
  const code = audio.error?.code;
  switch (code) {
    case 1:
      return 'MEDIA_ERR_ABORTED';
    case 2:
      return 'MEDIA_ERR_NETWORK';
    case 3:
      return 'MEDIA_ERR_DECODE';
    case 4:
      return 'MEDIA_ERR_SRC_NOT_SUPPORTED';
    default:
      return audio.error?.message || '音频解码或加载失败';
  }
}

function playBlobAudio(
  blobUrl: string,
  rate: number,
  sessionId: number,
): Promise<{ ok: boolean; reason?: string }> {
  return new Promise((resolve) => {
    if (sessionId !== currentSessionId) {
      resolve({ ok: false, reason: '已中止' });
      return;
    }

    const audio = new Audio();
    currentAudio = audio;
    audio.preload = 'auto';
    audio.preservesPitch = true;

    let settled = false;
    const finish = (ok: boolean, reason?: string): void => {
      if (settled) return;
      settled = true;
      audio.onended = null;
      audio.onerror = null;
      audio.onloadedmetadata = null;
      if (currentAudio === audio) {
        currentAudio = null;
      }
      resolve({ ok, reason });
    };

    const applyRate = (): void => {
      try {
        audio.preservesPitch = true;
        audio.playbackRate = rate;
      } catch {
        // ignore
      }
    };

    audio.onloadedmetadata = applyRate;
    audio.onended = () => finish(true);
    audio.onerror = () => finish(false, formatMediaError(audio));

    audio.src = blobUrl;
    applyRate();

    const playPromise = audio.play();
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise
        .then(() => {
          applyRate();
        })
        .catch((err) => {
          finish(false, err instanceof Error ? err.message : String(err));
        });
    }
  });
}

function selectSpeechVoice(lang: string): SpeechSynthesisVoice | null {
  try {
    const voices = window.speechSynthesis?.getVoices() ?? [];
    if (voices.length === 0) return null;
    const normalized = lang.toLowerCase();
    const exact = voices.find((v) => v.lang.toLowerCase() === normalized);
    if (exact) return exact;
    const prefix = normalized.split('-')[0];
    return voices.find((v) => v.lang.toLowerCase().startsWith(prefix)) ?? null;
  } catch {
    return null;
  }
}

function playWithSpeechSynthesis(
  chunk: string,
  lang: string,
  rate: number,
  sessionId: number,
): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    if (sessionId !== currentSessionId || typeof window.speechSynthesis === 'undefined') {
      resolve(false);
      return;
    }

    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(chunk);
      const bcp47 = mapGoogleTtsLang(lang);
      utterance.lang = bcp47;
      utterance.rate = rate;

      const voice = selectSpeechVoice(bcp47);
      if (voice) {
        utterance.voice = voice;
      }

      let settled = false;
      const timeoutMs = Math.max(12_000, chunk.length * 220);
      const safetyTimer = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          try {
            window.speechSynthesis.cancel();
          } catch {
            // ignore
          }
          resolve(false);
        }
      }, timeoutMs);
      activeTimers.add(safetyTimer);

      const finish = (ok: boolean): void => {
        if (settled) return;
        settled = true;
        window.clearTimeout(safetyTimer);
        activeTimers.delete(safetyTimer);
        resolve(ok);
      };

      utterance.onend = () => finish(true);
      utterance.onerror = () => finish(false);

      window.speechSynthesis.speak(utterance);
    } catch {
      resolve(false);
    }
  });
}

async function runPlayback(
  playbackId: string,
  text: string,
  lang: string,
  rate: number,
): Promise<void> {
  stopCurrentPlayback();
  const sessionId = currentSessionId;
  currentPlaybackId = playbackId;

  const chunks = splitTextForTts(text);
  if (chunks.length === 0) {
    notifyState(playbackId, 'ended');
    return;
  }

  notifyState(playbackId, 'loading');

  let lastAnnouncedChannel: TtsChannel | null = null;
  let lastFallbackReason: string | undefined;

  const announcePlaying = (channel: TtsChannel, fallbackReason?: string): void => {
    const degraded = channel !== 'google';
    if (fallbackReason) {
      lastFallbackReason = fallbackReason;
    }
    if (lastAnnouncedChannel !== channel) {
      lastAnnouncedChannel = channel;
      notifyState(
        playbackId,
        'playing',
        channel,
        degraded,
        degraded ? lastFallbackReason : undefined,
      );
    }
  };

  let nextFetch: Promise<FetchAudioResult> | null = fetchGoogleAudio(chunks[0], lang, sessionId);

  for (let i = 0; i < chunks.length; i++) {
    if (sessionId !== currentSessionId) return;

    const fetchRes = await (nextFetch ?? fetchGoogleAudio(chunks[i], lang, sessionId));
    if (sessionId !== currentSessionId) {
      if (fetchRes.ok) revokeObjectUrl(fetchRes.blobUrl);
      return;
    }

    if (i + 1 < chunks.length) {
      nextFetch = fetchGoogleAudio(chunks[i + 1], lang, sessionId);
    } else {
      nextFetch = null;
    }

    let played = false;
    let failureReason: string | undefined;

    if (fetchRes.ok) {
      announcePlaying('google');
      const playRes = await playBlobAudio(fetchRes.blobUrl, rate, sessionId);
      revokeObjectUrl(fetchRes.blobUrl);

      if (sessionId !== currentSessionId) return;

      if (playRes.ok) {
        played = true;
      } else {
        failureReason = `Google TTS 失败: ${playRes.reason || '音频播放失败'}`;
        console.warn('[MT-TTS Offscreen]', failureReason);
      }
    } else {
      failureReason = `Google TTS 失败: ${fetchRes.reason}`;
      console.warn('[MT-TTS Offscreen]', failureReason);
    }

    if (!played) {
      announcePlaying('speechSynthesis', failureReason);
      await playWithSpeechSynthesis(chunks[i], lang, rate, sessionId);
    }

    if (sessionId !== currentSessionId) return;
  }

  if (sessionId === currentSessionId && currentPlaybackId === playbackId) {
    currentPlaybackId = null;
    const degraded = lastAnnouncedChannel === 'speechSynthesis';
    notifyState(
      playbackId,
      'ended',
      lastAnnouncedChannel ?? undefined,
      degraded,
      degraded ? lastFallbackReason : undefined,
    );
  }
}

browser.runtime.onMessage.addListener((rawMessage, _sender, sendResponse) => {
  const message = rawMessage as OffscreenRequest | undefined;
  if (!message || typeof message.type !== 'string') return false;

  if (message.type === 'OFFSCREEN_TTS_PLAY') {
    void runPlayback(message.playbackId, message.text, message.lang, message.rate);
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'OFFSCREEN_TTS_STOP') {
    stopCurrentPlayback();
    sendResponse({ ok: true });
    return false;
  }

  return false;
});
