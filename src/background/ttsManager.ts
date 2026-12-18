import { browser } from 'wxt/browser';
import { sendTabMessage, type ContentRequest, type OffscreenRequest } from '../shared/messages';
import type { TtsChannel, TtsPlaybackState } from '../shared/types';

interface ChromeOffscreenApi {
  createDocument(options: {
    url: string;
    reasons: string[];
    justification: string;
  }): Promise<void>;
  hasDocument?: () => Promise<boolean>;
}

interface ChromeRuntimeGetContexts {
  getContexts?: (filter: {
    contextTypes?: string[];
    documentUrls?: string[];
  }) => Promise<Array<{ contextType: string; documentUrl?: string }>>;
}

const OFFSCREEN_PATH = 'offscreen.html';

let creatingOffscreen: Promise<void> | null = null;
let activeTabId: number | null = null;
let activeIsExtensionPage = false;
let activePlaybackId: string | null = null;

function getChromeOffscreen(): ChromeOffscreenApi | undefined {
  const g = globalThis as unknown as { chrome?: { offscreen?: ChromeOffscreenApi } };
  return g.chrome?.offscreen;
}

function getExtensionUrl(path: string): string {
  const g = globalThis as unknown as {
    chrome?: { runtime?: { getURL?: (p: string) => string } };
  };
  if (g.chrome?.runtime?.getURL) {
    return g.chrome.runtime.getURL(path);
  }
  return browser.runtime.getURL(`/${path}` as never);
}

function getOffscreenUrl(): string {
  return getExtensionUrl(OFFSCREEN_PATH);
}

async function hasOffscreenDocument(): Promise<boolean> {
  const offscreenUrl = getOffscreenUrl();
  const runtime = (globalThis as unknown as { chrome?: { runtime?: ChromeRuntimeGetContexts } })
    .chrome?.runtime;
  if (runtime?.getContexts) {
    try {
      const contexts = await runtime.getContexts({
        contextTypes: ['OFFSCREEN_DOCUMENT'],
        documentUrls: [offscreenUrl],
      });
      return contexts.length > 0;
    } catch {
      // Fall through to legacy check
    }
  }

  const offscreen = getChromeOffscreen();
  if (offscreen?.hasDocument) {
    try {
      return await offscreen.hasDocument();
    } catch {
      return false;
    }
  }
  return false;
}

async function ensureOffscreenDocument(): Promise<void> {
  if (await hasOffscreenDocument()) return;

  if (creatingOffscreen) {
    await creatingOffscreen;
    return;
  }

  const offscreen = getChromeOffscreen();
  if (!offscreen) {
    throw new Error('Offscreen API unavailable in this browser');
  }

  creatingOffscreen = offscreen
    .createDocument({
      url: OFFSCREEN_PATH,
      reasons: ['AUDIO_PLAYBACK'],
      justification: 'Play free TTS audio without webpage CSP restrictions',
    })
    .catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.toLowerCase().includes('single offscreen document')) {
        throw err;
      }
    })
    .finally(() => {
      creatingOffscreen = null;
    });

  await creatingOffscreen;
}

export function detectTtsLanguage(text: string, hint?: string): string {
  const normalizedHint = hint?.trim();
  if (normalizedHint) {
    if (normalizedHint === 'en') return 'en-US';
    return normalizedHint;
  }

  const hanCount = (text.match(/[\u4e00-\u9fff\u3400-\u34bf]/g) ?? []).length;
  const kanaCount = (text.match(/[\u3040-\u309f\u30a0-\u30ff]/g) ?? []).length;
  const hangulCount = (text.match(/[\uac00-\ud7af\u1100-\u11ff]/g) ?? []).length;
  const cyrillicCount = (text.match(/[\u0400-\u04ff]/g) ?? []).length;
  const latinCount = (text.match(/[A-Za-zÀ-ÖØ-öø-ÿ]/g) ?? []).length;

  const total = hanCount + kanaCount + hangulCount + cyrillicCount + latinCount;
  if (total === 0) return 'en-US';
  if (kanaCount >= 1) return 'ja';
  if (hangulCount >= 1 && hangulCount / total >= 0.3) return 'ko';
  if (hanCount >= 1 && hanCount / total >= 0.35) return 'zh-CN';
  if (cyrillicCount >= 1 && cyrillicCount / total >= 0.4) return 'ru';
  return 'en-US';
}

async function sendToOffscreen(msg: OffscreenRequest): Promise<void> {
  try {
    await browser.runtime.sendMessage(msg);
  } catch (err) {
    const text = err instanceof Error ? err.message : String(err);
    if (text.includes('Receiving end does not exist')) {
      await new Promise((r) => setTimeout(r, 80));
      await browser.runtime.sendMessage(msg);
      return;
    }
    throw err;
  }
}

function dispatchTtsState(
  tabId: number | null,
  isExtensionPage: boolean,
  payload: Extract<ContentRequest, { type: 'TTS_STATE_UPDATE' }>,
): void {
  if (isExtensionPage) {
    void browser.runtime.sendMessage(payload).catch(() => {});
  } else if (tabId !== null) {
    void sendTabMessage(tabId, payload);
  }
}

export async function startTtsPlayback(params: {
  tabId?: number;
  senderUrl?: string;
  playbackId: string;
  text: string;
  lang?: string;
  rate?: number;
}): Promise<{ ok: boolean; error?: string }> {
  const trimmed = params.text.trim();
  if (!trimmed) {
    return { ok: false, error: 'Empty text' };
  }

  const extPrefix = getExtensionUrl('');
  const isExtensionPage =
    params.tabId === undefined ||
    Boolean(params.senderUrl && params.senderUrl.startsWith(extPrefix));

  // Notify previous listener if another playback was active
  if (
    activePlaybackId !== null &&
    (activePlaybackId !== params.playbackId ||
      activeTabId !== (params.tabId ?? null) ||
      activeIsExtensionPage !== isExtensionPage)
  ) {
    dispatchTtsState(activeTabId, activeIsExtensionPage, {
      type: 'TTS_STATE_UPDATE',
      playbackId: activePlaybackId,
      state: 'ended',
    });
  }

  activeTabId = params.tabId ?? null;
  activeIsExtensionPage = isExtensionPage;
  activePlaybackId = params.playbackId;

  try {
    await ensureOffscreenDocument();
    const resolvedLang = detectTtsLanguage(trimmed, params.lang);
    const rate = Math.min(2.0, Math.max(0.5, Number(params.rate) || 1.0));

    await sendToOffscreen({
      type: 'OFFSCREEN_TTS_PLAY',
      playbackId: params.playbackId,
      text: trimmed,
      lang: resolvedLang,
      rate,
    });
    return { ok: true };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    if (activePlaybackId === params.playbackId) {
      dispatchTtsState(activeTabId, activeIsExtensionPage, {
        type: 'TTS_STATE_UPDATE',
        playbackId: params.playbackId,
        state: 'error',
        error,
      });
      activePlaybackId = null;
      activeTabId = null;
      activeIsExtensionPage = false;
    }
    return { ok: false, error };
  }
}

export async function stopTtsPlayback(playbackId?: string): Promise<{ ok: boolean }> {
  if (playbackId && activePlaybackId && playbackId !== activePlaybackId) {
    return { ok: true };
  }

  const prevTabId = activeTabId;
  const prevIsExt = activeIsExtensionPage;
  const prevPlaybackId = activePlaybackId;
  activePlaybackId = null;
  activeTabId = null;
  activeIsExtensionPage = false;

  if (await hasOffscreenDocument()) {
    try {
      await sendToOffscreen({ type: 'OFFSCREEN_TTS_STOP' });
    } catch {
      // Offscreen might already be closed
    }
  }

  if (prevPlaybackId !== null) {
    dispatchTtsState(prevTabId, prevIsExt, {
      type: 'TTS_STATE_UPDATE',
      playbackId: prevPlaybackId,
      state: 'ended',
    });
  }

  return { ok: true };
}

export function handleOffscreenTtsState(
  playbackId: string,
  state: TtsPlaybackState,
  channel?: TtsChannel,
  degraded?: boolean,
  fallbackReason?: string,
  error?: string,
): void {
  if (activePlaybackId !== playbackId) return;
  const targetTabId = activeTabId;
  const targetIsExt = activeIsExtensionPage;

  if (degraded && fallbackReason && state === 'playing') {
    console.warn(`[MT-TTS Background] 音源降级至 ${channel ?? 'unknown'}：${fallbackReason}`);
  }

  if (state === 'ended' || state === 'error') {
    activePlaybackId = null;
    activeTabId = null;
    activeIsExtensionPage = false;
  }

  dispatchTtsState(targetTabId, targetIsExt, {
    type: 'TTS_STATE_UPDATE',
    playbackId,
    state,
    ...(channel ? { channel } : {}),
    ...(typeof degraded === 'boolean' ? { degraded } : {}),
    ...(fallbackReason ? { fallbackReason } : {}),
    ...(error ? { error } : {}),
  });
}

export function handleTabRemovedForTts(tabId: number): void {
  if (activeTabId === tabId) {
    void stopTtsPlayback();
  }
}
