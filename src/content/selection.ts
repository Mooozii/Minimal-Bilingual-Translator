import { ENGINE_LABELS, ENGINE_SHORT_LABELS } from '../shared/constants';
import { alignParagraphNewlines } from '../shared/format';
import {
  sendBackgroundMessage,
  type DictLookupResponse,
  type TranslateResponse,
} from '../shared/messages';
import { getSettings } from '../shared/storage';
import type {
  DictLookupResult,
  EngineId,
  ExtensionSettings,
  TargetLang,
  TtsPlaybackState,
} from '../shared/types';
import {
  isDictionaryCandidate,
  isValidSelectionText,
  prepareTranslationPayload,
  resolveSelectionTargetLang,
  restoreTranslatedText,
} from './filter';
import { OWN_ATTR } from './injector';

export const SELECTION_HOST_ATTR = 'data-mt-selection-host';

const ENGINES: EngineId[] = ['youdao', 'google', 'microsoft'];
const VIEWPORT_MARGIN = 10;
const SCROLL_DISMISS_THRESHOLD = 24;
const DEFAULT_SLOW_TTS_RATE = 0.75;

type TtsSlot = 'pill' | 'src-normal' | 'src-slow' | 'dst-normal' | 'dst-slow';

interface AnchorRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

interface ActiveTtsInfo {
  playbackId: string;
  slot: TtsSlot;
  state: 'loading' | 'playing';
}

const SVG_LOGO = `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true"><rect x="1.5" y="1.5" width="17" height="17" rx="4.5" fill="currentColor" opacity="0.14"/><path d="M5.5 6.5h9M10 4.8v1.7M7.2 6.5c.3 2.5 1.8 4.9 4.5 6.2M12.6 6.5c-.6 2.7-2.6 5.2-6.1 6.7M10.4 10.6l3.9 4.1" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

const SVG_TRANSLATE = `<svg viewBox="0 0 20 20" width="15" height="15" fill="none" aria-hidden="true"><path d="M3.5 5.5h8.5M7.75 3.5v2M5.2 5.5c.45 2.4 1.8 4.6 4.1 5.8M10.4 5.5c-.55 2.5-2.3 4.8-5.4 6.2M11 16.5l2.75-7 2.75 7M12 14h3.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

const SVG_SPEAKER = `<svg viewBox="0 0 20 20" width="14" height="14" fill="none" aria-hidden="true"><path d="M3.5 7.8v4.4h3l3.8 3.2V4.6L6.5 7.8h-3Z" stroke="currentColor" stroke-width="1.55" stroke-linejoin="round"/><path d="M13.2 7.2a3.8 3.8 0 0 1 0 5.6M15.4 5a6.8 6.8 0 0 1 0 10" stroke="currentColor" stroke-width="1.55" stroke-linecap="round"/></svg>`;

const SVG_WAVE = `<svg viewBox="0 0 20 20" width="14" height="14" fill="none" aria-hidden="true"><rect class="mt-bar mt-bar-1" x="4" y="6" width="2.2" height="8" rx="1.1" fill="currentColor"/><rect class="mt-bar mt-bar-2" x="8.9" y="3.5" width="2.2" height="13" rx="1.1" fill="currentColor"/><rect class="mt-bar mt-bar-3" x="13.8" y="6" width="2.2" height="8" rx="1.1" fill="currentColor"/></svg>`;

const SVG_SLOW = `<svg viewBox="0 0 20 20" width="13" height="13" fill="none" aria-hidden="true"><circle cx="10" cy="10.5" r="6.5" stroke="currentColor" stroke-width="1.55"/><path d="M10 7.2v3.6l2.3 1.4M7.8 2.8h4.4" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

const SVG_COPY = `<svg viewBox="0 0 20 20" width="13.5" height="13.5" fill="none" aria-hidden="true"><rect x="7" y="7" width="9" height="9.5" rx="1.8" stroke="currentColor" stroke-width="1.55"/><path d="M13 7V5.3A1.8 1.8 0 0 0 11.2 3.5H5.8A1.8 1.8 0 0 0 4 5.3v5.9A1.8 1.8 0 0 0 5.8 13H7" stroke="currentColor" stroke-width="1.55" stroke-linecap="round"/></svg>`;

const SVG_CHECK = `<svg viewBox="0 0 20 20" width="13.5" height="13.5" fill="none" aria-hidden="true"><path d="M4.5 10.5 8.2 14.2 15.8 6.4" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

const SVG_PIN = `<svg viewBox="0 0 20 20" width="14" height="14" fill="none" aria-hidden="true"><path d="M12.2 3.6 16.4 7.8l-1.5 1.5-1-.3-2.6 2.6.5 2-1.2 1.2-2.8-2.8-3.8 3.8-.8-.8 3.8-3.8-2.8-2.8 1.2-1.2 2 .5 2.6-2.6-.3-1 1.5-1.5Z" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round"/></svg>`;

const SVG_CLOSE = `<svg viewBox="0 0 20 20" width="14" height="14" fill="none" aria-hidden="true"><path d="M5.5 5.5 14.5 14.5M14.5 5.5 5.5 14.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`;

const SHADOW_STYLES = `
:host {
  all: initial;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  -webkit-font-smoothing: antialiased;
  --mt-bg: #ffffff;
  --mt-bg-subtle: #f8fafc;
  --mt-bg-hover: #f1f5f9;
  --mt-border: rgba(15, 23, 42, 0.11);
  --mt-divider: rgba(15, 23, 42, 0.08);
  --mt-text: #0f172a;
  --mt-text-secondary: #475569;
  --mt-text-muted: #64748b;
  --mt-accent: #2563eb;
  --mt-accent-soft: rgba(37, 99, 235, 0.11);
  --mt-accent-border: rgba(37, 99, 235, 0.3);
  --mt-success: #059669;
  --mt-danger: #dc2626;
  --mt-shadow-pill: 0 6px 20px -4px rgba(15, 23, 42, 0.18), 0 2px 6px -1px rgba(15, 23, 42, 0.08);
  --mt-shadow-card: 0 18px 42px -12px rgba(15, 23, 42, 0.24), 0 6px 16px -6px rgba(15, 23, 42, 0.1);
  --mt-skeleton: rgba(148, 163, 184, 0.22);
  --mt-skeleton-hi: rgba(148, 163, 184, 0.42);
}

:host([data-theme="dark"]) {
  --mt-bg: #111827;
  --mt-bg-subtle: #1e293b;
  --mt-bg-hover: #273449;
  --mt-border: rgba(148, 163, 184, 0.18);
  --mt-divider: rgba(148, 163, 184, 0.13);
  --mt-text: #f1f5f9;
  --mt-text-secondary: #cbd5e1;
  --mt-text-muted: #94a3b8;
  --mt-accent: #38bdf8;
  --mt-accent-soft: rgba(56, 189, 248, 0.16);
  --mt-accent-border: rgba(56, 189, 248, 0.35);
  --mt-success: #34d399;
  --mt-danger: #f87171;
  --mt-shadow-pill: 0 8px 24px -4px rgba(0, 0, 0, 0.55), 0 2px 8px -2px rgba(0, 0, 0, 0.35);
  --mt-shadow-card: 0 22px 48px -12px rgba(0, 0, 0, 0.65), 0 8px 20px -6px rgba(0, 0, 0, 0.4);
  --mt-skeleton: rgba(148, 163, 184, 0.15);
  --mt-skeleton-hi: rgba(148, 163, 184, 0.3);
}

* {
  box-sizing: border-box;
}

.mt-sel-root {
  position: fixed;
  inset: 0;
  pointer-events: none;
  font-size: 14px;
  line-height: 1.5;
  color: var(--mt-text);
}

/* ---- Confirmation Pill ---- */
.mt-sel-pill {
  position: fixed;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 4px;
  border-radius: 9999px;
  background: var(--mt-bg);
  border: 1px solid var(--mt-border);
  box-shadow: var(--mt-shadow-pill);
  pointer-events: auto;
  opacity: 0;
  transform: translateY(3px) scale(0.96);
  transition: opacity 0.12s ease, transform 0.12s ease;
  user-select: none;
}

.mt-sel-pill.is-visible {
  opacity: 1;
  transform: translateY(0) scale(1);
}

.mt-sel-pill[hidden] {
  display: none !important;
}

.mt-pill-btn {
  appearance: none;
  border: none;
  background: transparent;
  color: var(--mt-text-secondary);
  width: 28px;
  height: 28px;
  border-radius: 9999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  padding: 0;
  transition: background-color 0.14s ease, color 0.14s ease, transform 0.1s ease;
}

.mt-pill-btn:hover {
  background: var(--mt-bg-hover);
  color: var(--mt-accent);
}

.mt-pill-btn:active {
  transform: scale(0.94);
}

.mt-pill-btn.is-playing {
  background: var(--mt-accent-soft);
  color: var(--mt-accent);
}

.mt-pill-divider {
  width: 1px;
  height: 14px;
  background: var(--mt-divider);
  margin: 0 1px;
}

/* ---- Translation Card ---- */
.mt-sel-card {
  position: fixed;
  width: min(400px, calc(100vw - 20px));
  min-width: 290px;
  max-height: min(520px, calc(100vh - 24px));
  display: flex;
  flex-direction: column;
  background: var(--mt-bg);
  border: 1px solid var(--mt-border);
  border-radius: 14px;
  box-shadow: var(--mt-shadow-card);
  pointer-events: auto;
  overflow: hidden;
  opacity: 0;
  transform: translateY(4px) scale(0.98);
  transition: opacity 0.14s ease, transform 0.14s ease;
}

.mt-sel-card.is-visible {
  opacity: 1;
  transform: translateY(0) scale(1);
}

.mt-sel-card.is-dragging {
  transition: none;
  user-select: none;
}

.mt-sel-card[hidden] {
  display: none !important;
}

.mt-card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 9px 11px 9px 13px;
  background: var(--mt-bg-subtle);
  border-bottom: 1px solid var(--mt-divider);
  flex-shrink: 0;
  user-select: none;
}

.mt-card-header.is-draggable {
  cursor: move;
}

.mt-card-brand {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--mt-accent);
  font-size: 12.5px;
  font-weight: 600;
  letter-spacing: 0.01em;
  min-width: 0;
}

.mt-brand-name {
  color: var(--mt-text);
  font-weight: 600;
}

.mt-lang-chip {
  font-size: 10.5px;
  font-weight: 500;
  color: var(--mt-text-muted);
  background: var(--mt-bg-hover);
  border-radius: 999px;
  padding: 1px 6px;
  line-height: 1.4;
}

.mt-lang-chip[hidden] {
  display: none !important;
}

.mt-card-controls {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
}

.mt-engine-group {
  display: inline-flex;
  align-items: center;
  background: var(--mt-bg);
  border: 1px solid var(--mt-border);
  border-radius: 7px;
  padding: 2px;
  gap: 2px;
}

.mt-engine-btn {
  appearance: none;
  border: none;
  background: transparent;
  color: var(--mt-text-muted);
  font-family: inherit;
  font-size: 11px;
  font-weight: 600;
  width: 22px;
  height: 20px;
  border-radius: 5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  padding: 0;
  transition: background-color 0.14s ease, color 0.14s ease;
}

.mt-engine-btn:hover {
  background: var(--mt-bg-hover);
  color: var(--mt-text);
}

.mt-engine-btn.is-active {
  background: var(--mt-accent);
  color: #ffffff;
}

:host([data-theme="dark"]) .mt-engine-btn.is-active {
  color: #0f172a;
}

.mt-icon-btn {
  appearance: none;
  border: 1px solid transparent;
  background: transparent;
  color: var(--mt-text-muted);
  width: 26px;
  height: 26px;
  border-radius: 7px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  padding: 0;
  transition: background-color 0.14s ease, color 0.14s ease, border-color 0.14s ease;
}

.mt-icon-btn:hover {
  background: var(--mt-bg-hover);
  color: var(--mt-text);
}

.mt-icon-btn.is-pinned {
  background: var(--mt-accent-soft);
  color: var(--mt-accent);
  border-color: var(--mt-accent-border);
}

/* ---- Card Body ---- */
.mt-card-body {
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 12px 14px 13px;
  display: flex;
  flex-direction: column;
  gap: 11px;
}

.mt-card-body::-webkit-scrollbar {
  width: 6px;
}

.mt-card-body::-webkit-scrollbar-thumb {
  background: var(--mt-border);
  border-radius: 999px;
}

.mt-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.mt-source-text {
  font-size: 13.5px;
  line-height: 1.55;
  color: var(--mt-text-secondary);
  white-space: pre-wrap;
  word-break: break-word;
  user-select: text;
}

.mt-phonetic-row {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  color: var(--mt-text-muted);
  font-family: "Segoe UI", "SF Pro Text", system-ui, sans-serif;
  user-select: text;
}

.mt-phonetic-row[hidden] {
  display: none !important;
}

.mt-phonetic-tag {
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.03em;
  color: var(--mt-accent);
  background: var(--mt-accent-soft);
  padding: 1px 5px;
  border-radius: 4px;
}

.mt-divider {
  height: 1px;
  background: var(--mt-divider);
  flex-shrink: 0;
}

.mt-dict-defs {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 7px 9px;
  border-radius: 8px;
  background: var(--mt-bg-subtle);
  border: 1px solid var(--mt-divider);
  font-size: 12.5px;
  line-height: 1.48;
  color: var(--mt-text-secondary);
  user-select: text;
}

.mt-dict-defs[hidden] {
  display: none !important;
}

.mt-dict-line {
  word-break: break-word;
}

.mt-target-text {
  font-size: 14.5px;
  line-height: 1.62;
  color: var(--mt-text);
  white-space: pre-wrap;
  word-break: break-word;
  user-select: text;
}

.mt-target-text[hidden] {
  display: none !important;
}

/* ---- Skeleton Loading ---- */
.mt-loading-box {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 3px 0;
}

.mt-loading-box[hidden] {
  display: none !important;
}

.mt-skel-line {
  height: 13px;
  border-radius: 6px;
  background: linear-gradient(90deg, var(--mt-skeleton) 25%, var(--mt-skeleton-hi) 50%, var(--mt-skeleton) 75%);
  background-size: 200% 100%;
  animation: mt-shimmer 1.15s infinite linear;
}

.mt-skel-line.is-short {
  width: 68%;
}

/* ---- Error Box ---- */
.mt-error-box {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border-radius: 8px;
  background: rgba(220, 38, 38, 0.08);
  border: 1px solid rgba(220, 38, 38, 0.22);
  color: var(--mt-danger);
  font-size: 12.5px;
}

.mt-error-box[hidden] {
  display: none !important;
}

.mt-retry-btn {
  appearance: none;
  border: 1px solid currentColor;
  background: transparent;
  color: inherit;
  border-radius: 6px;
  padding: 2px 9px;
  font-size: 11.5px;
  font-family: inherit;
  font-weight: 500;
  cursor: pointer;
  flex-shrink: 0;
}

.mt-retry-btn:hover {
  background: rgba(220, 38, 38, 0.12);
}

/* ---- Action Bar ---- */
.mt-action-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  margin-top: 2px;
}

.mt-action-bar[hidden] {
  display: none !important;
}

.mt-action-left {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.mt-action-btn {
  appearance: none;
  border: 1px solid transparent;
  background: transparent;
  color: var(--mt-text-muted);
  height: 26px;
  padding: 0 7px;
  border-radius: 6px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  user-select: none;
  transition: background-color 0.14s ease, color 0.14s ease, border-color 0.14s ease;
}

.mt-action-btn:hover {
  background: var(--mt-bg-hover);
  color: var(--mt-text);
}

.mt-action-btn.is-playing {
  background: var(--mt-accent-soft);
  color: var(--mt-accent);
  border-color: var(--mt-accent-border);
}

.mt-action-btn.is-copied {
  color: var(--mt-success);
}

.mt-meta-note {
  font-size: 11px;
  color: var(--mt-text-muted);
  user-select: none;
}

/* ---- Wave Animation ---- */
.mt-bar {
  transform-origin: center;
  animation: mt-wave-pulse 0.85s ease-in-out infinite;
}
.mt-bar-2 {
  animation-delay: 0.15s;
}
.mt-bar-3 {
  animation-delay: 0.3s;
}

@keyframes mt-wave-pulse {
  0%, 100% {
    transform: scaleY(0.5);
    opacity: 0.7;
  }
  50% {
    transform: scaleY(1);
    opacity: 1;
  }
}

@keyframes mt-shimmer {
  0% {
    background-position: 200% 0;
  }
  100% {
    background-position: -200% 0;
  }
}
`;

function clamp(val: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(max, Math.max(min, val));
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.left = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

export class SelectionTranslator {
  private settings: ExtensionSettings | null = null;
  private darkMq: MediaQueryList | null = null;
  private darkMqListener: (() => void) | null = null;

  // Singleton Shadow DOM elements (lazily mounted on first use)
  private host: HTMLDivElement | null = null;
  private shadow: ShadowRoot | null = null;
  private pillEl: HTMLDivElement | null = null;
  private pillSpeakBtn: HTMLButtonElement | null = null;

  private cardEl: HTMLDivElement | null = null;
  private cardHeaderEl: HTMLDivElement | null = null;
  private langChipEl: HTMLSpanElement | null = null;
  private engineBtns = new Map<EngineId, HTMLButtonElement>();
  private pinBtn: HTMLButtonElement | null = null;

  private sourceTextEl: HTMLDivElement | null = null;
  private phoneticRowEl: HTMLDivElement | null = null;
  private phoneticValueEl: HTMLSpanElement | null = null;
  private srcSpeakBtn: HTMLButtonElement | null = null;
  private srcSlowBtn: HTMLButtonElement | null = null;
  private srcCopyBtn: HTMLButtonElement | null = null;

  private dictDefsEl: HTMLDivElement | null = null;
  private loadingBoxEl: HTMLDivElement | null = null;
  private errorBoxEl: HTMLDivElement | null = null;
  private errorTextEl: HTMLSpanElement | null = null;
  private targetTextEl: HTMLDivElement | null = null;
  private dstActionBarEl: HTMLDivElement | null = null;
  private dstSpeakBtn: HTMLButtonElement | null = null;
  private dstSlowBtn: HTMLButtonElement | null = null;
  private dstCopyBtn: HTMLButtonElement | null = null;
  private metaNoteEl: HTMLSpanElement | null = null;

  // Interactive state
  private pillVisible = false;
  private pillText = '';
  private pillAnchor: AnchorRect | null = null;
  private pillScrollOriginX = 0;
  private pillScrollOriginY = 0;
  private pillRange: Range | null = null;
  private pillInitialRangeTop = 0;

  private cardVisible = false;
  private isPinned = false;
  private cardSourceText = '';
  private cardTranslatedText = '';
  private cardTargetLang: TargetLang = 'zh-CN';
  private cardEngine: EngineId = 'youdao';
  private cardTranslateSeq = 0;
  private cardDictSeq = 0;

  // Dragging state (when pinned)
  private isDragging = false;
  private dragOffsetX = 0;
  private dragOffsetY = 0;

  // TTS state
  private ttsSeq = 0;
  private activeTts: ActiveTtsInfo | null = null;

  // Copy feedback timers
  private srcCopyTimer: number | null = null;
  private dstCopyTimer: number | null = null;
  private selectionCheckTimer: number | null = null;

  // Bound event listeners
  private onMouseUpBound = (e: MouseEvent) => this.handleMouseUp(e);
  private onMouseDownBound = (e: MouseEvent) => this.handleDocumentMouseDown(e);
  private onKeyDownBound = (e: KeyboardEvent) => this.handleKeyDown(e);
  private onScrollBound = () => this.handleScroll();
  private onResizeBound = () => this.handleResize();
  private onDragMoveBound = (e: MouseEvent) => this.handleDragMove(e);
  private onDragEndBound = () => this.handleDragEnd();
  private onPageHideBound = () => this.stopTts();

  async init(): Promise<void> {
    this.settings = await getSettings();
    this.setupThemeWatcher();
    this.attachGlobalListeners();
  }

  async reloadSettings(): Promise<void> {
    this.settings = await getSettings();
    this.applyTheme();
    this.syncTtsButtonStates();
    if (!this.settings.enableSelectionTranslate) {
      this.hidePill(true);
      if (!this.isPinned) {
        this.hideCard(true);
      }
    }
  }

  private getSlowRate(): number {
    return this.settings?.ttsSlowRate ?? DEFAULT_SLOW_TTS_RATE;
  }

  handleTtsStateUpdate(playbackId: string, state: TtsPlaybackState): void {
    if (!this.activeTts || this.activeTts.playbackId !== playbackId) return;
    if (state === 'ended' || state === 'error') {
      this.activeTts = null;
    } else {
      this.activeTts.state = state;
    }
    this.syncTtsButtonStates();
  }

  destroy(): void {
    this.detachGlobalListeners();
    this.teardownThemeWatcher();
    this.stopTts();
    if (this.selectionCheckTimer !== null) {
      window.clearTimeout(this.selectionCheckTimer);
      this.selectionCheckTimer = null;
    }
    if (this.srcCopyTimer !== null) {
      window.clearTimeout(this.srcCopyTimer);
      this.srcCopyTimer = null;
    }
    if (this.dstCopyTimer !== null) {
      window.clearTimeout(this.dstCopyTimer);
      this.dstCopyTimer = null;
    }
    this.pillRange = null;
    if (this.host) {
      this.host.remove();
      this.host = null;
      this.shadow = null;
    }
  }

  private setupThemeWatcher(): void {
    if (!this.darkMq && typeof window.matchMedia === 'function') {
      this.darkMq = window.matchMedia('(prefers-color-scheme: dark)');
      this.darkMqListener = () => this.applyTheme();
      this.darkMq.addEventListener('change', this.darkMqListener);
    }
  }

  private teardownThemeWatcher(): void {
    if (this.darkMq && this.darkMqListener) {
      this.darkMq.removeEventListener('change', this.darkMqListener);
    }
    this.darkMq = null;
    this.darkMqListener = null;
  }

  private applyTheme(): void {
    if (!this.host) return;
    const pref = this.settings?.uiTheme ?? 'system';
    const isDark = pref === 'dark' || (pref === 'system' && Boolean(this.darkMq?.matches));
    this.host.setAttribute('data-theme', isDark ? 'dark' : 'light');
  }

  private attachGlobalListeners(): void {
    document.addEventListener('mouseup', this.onMouseUpBound, true);
    document.addEventListener('mousedown', this.onMouseDownBound, true);
    document.addEventListener('keydown', this.onKeyDownBound, true);
    window.addEventListener('scroll', this.onScrollBound, true);
    window.addEventListener('resize', this.onResizeBound, { passive: true });
    window.addEventListener('pagehide', this.onPageHideBound);
  }

  private detachGlobalListeners(): void {
    document.removeEventListener('mouseup', this.onMouseUpBound, true);
    document.removeEventListener('mousedown', this.onMouseDownBound, true);
    document.removeEventListener('keydown', this.onKeyDownBound, true);
    window.removeEventListener('scroll', this.onScrollBound, true);
    window.removeEventListener('resize', this.onResizeBound);
    window.removeEventListener('pagehide', this.onPageHideBound);
    window.removeEventListener('mousemove', this.onDragMoveBound, true);
    window.removeEventListener('mouseup', this.onDragEndBound, true);
  }

  private isEventInsideHost(e: Event): boolean {
    if (!this.host) return false;
    if (e.target === this.host) return true;
    const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
    return path.includes(this.host);
  }

  private isEditableNode(node: Node | null): boolean {
    if (!node) return false;
    const el = node instanceof Element ? node : node.parentElement;
    if (!el) return false;
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
      return true;
    }
    if (el instanceof HTMLElement && el.isContentEditable) {
      return true;
    }
    return Boolean(
      el.closest(
        'input, textarea, select, [contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]',
      ),
    );
  }

  private isInsideOwnExtensionNode(node: Node | null): boolean {
    if (!node) return false;
    if (this.host && (node === this.host || this.host.contains(node))) return true;
    const el = node instanceof Element ? node : node.parentElement;
    if (!el) return false;
    return Boolean(
      el.getAttribute(OWN_ATTR) === '1' ||
        el.getAttribute(SELECTION_HOST_ATTR) === '1' ||
        el.closest(`[${OWN_ATTR}="1"], [${SELECTION_HOST_ATTR}="1"]`),
    );
  }

  private handleMouseUp(e: MouseEvent): void {
    if (this.isDragging) return;
    if (!this.settings?.enableSelectionTranslate) return;
    if (e.button !== 0) return;
    if (this.isEventInsideHost(e)) return;

    const releaseX = e.clientX;
    const releaseY = e.clientY;

    if (this.selectionCheckTimer !== null) {
      window.clearTimeout(this.selectionCheckTimer);
    }

    this.selectionCheckTimer = window.setTimeout(() => {
      this.selectionCheckTimer = null;
      this.inspectSelection(releaseX, releaseY);
    }, 12);
  }

  private getDeepActiveElement(): Element | null {
    let active: Element | null = document.activeElement;
    while (active && active.shadowRoot?.activeElement) {
      active = active.shadowRoot.activeElement;
    }
    return active;
  }

  private inspectSelection(releaseX: number, releaseY: number): void {
    if (!this.settings?.enableSelectionTranslate) return;

    const activeEl = this.getDeepActiveElement();
    if (this.isEditableNode(activeEl)) {
      this.hidePill(true);
      return;
    }

    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      return;
    }

    const range = sel.getRangeAt(0);
    if (
      this.isEditableNode(sel.anchorNode) ||
      this.isEditableNode(sel.focusNode) ||
      this.isEditableNode(range.commonAncestorContainer)
    ) {
      this.hidePill(true);
      return;
    }

    if (
      this.isInsideOwnExtensionNode(sel.anchorNode) ||
      this.isInsideOwnExtensionNode(sel.focusNode) ||
      this.isInsideOwnExtensionNode(range.commonAncestorContainer)
    ) {
      this.hidePill(true);
      return;
    }

    const rawText = sel.toString().replace(/\r\n?/g, '\n').trim();
    if (!isValidSelectionText(rawText)) {
      this.hidePill(true);
      return;
    }

    const anchor = this.computeAnchorRect(range, releaseX, releaseY);
    this.showPill(rawText, anchor, range);
  }

  private computeAnchorRect(range: Range, fallbackX: number, fallbackY: number): AnchorRect {
    const rects = range.getClientRects();
    for (let i = rects.length - 1; i >= 0; i--) {
      const r = rects[i];
      if (r.width > 0 || r.height > 0) {
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
      }
    }
    const bounding = range.getBoundingClientRect();
    if (bounding.width > 0 || bounding.height > 0) {
      return {
        left: bounding.left,
        right: bounding.right,
        top: bounding.top,
        bottom: bounding.bottom,
      };
    }
    return {
      left: fallbackX,
      right: fallbackX,
      top: fallbackY,
      bottom: fallbackY,
    };
  }

  private handleDocumentMouseDown(e: MouseEvent): void {
    if (this.isEventInsideHost(e)) return;

    if (this.pillVisible) {
      this.hidePill(true);
    }

    if (this.cardVisible && !this.isPinned) {
      this.hideCard(true);
    }
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (e.key !== 'Escape') return;
    if (this.pillVisible) {
      this.hidePill(true);
    }
    if (this.cardVisible && !this.isPinned) {
      this.hideCard(true);
    }
  }

  private handleScroll(): void {
    if (!this.pillVisible) return;

    const winMoved =
      Math.abs(window.scrollX - this.pillScrollOriginX) > SCROLL_DISMISS_THRESHOLD ||
      Math.abs(window.scrollY - this.pillScrollOriginY) > SCROLL_DISMISS_THRESHOLD;

    let rangeMoved = false;
    if (!winMoved && this.pillRange) {
      try {
        const rect = this.pillRange.getBoundingClientRect();
        if (Math.abs(rect.top - this.pillInitialRangeTop) > SCROLL_DISMISS_THRESHOLD) {
          rangeMoved = true;
        }
      } catch {
        rangeMoved = true;
      }
    }

    if (winMoved || rangeMoved) {
      this.hidePill(true);
    }
  }

  private handleResize(): void {
    if (this.pillVisible && this.pillAnchor) {
      this.positionPill(this.pillAnchor);
    }
    if (this.cardVisible && this.cardEl) {
      const rect = this.cardEl.getBoundingClientRect();
      const clampedLeft = clamp(
        rect.left,
        VIEWPORT_MARGIN,
        window.innerWidth - rect.width - VIEWPORT_MARGIN,
      );
      const clampedTop = clamp(
        rect.top,
        VIEWPORT_MARGIN,
        window.innerHeight - Math.min(rect.height, 80) - VIEWPORT_MARGIN,
      );
      this.cardEl.style.left = `${clampedLeft}px`;
      this.cardEl.style.top = `${clampedTop}px`;
    }
  }

  // ---- Shadow DOM Construction (Lazy Singleton) ----

  private ensureShadowUi(): void {
    if (this.host && this.host.isConnected && this.shadow) return;

    const host = document.createElement('div');
    host.setAttribute(SELECTION_HOST_ATTR, '1');
    host.setAttribute('translate', 'no');
    host.style.cssText =
      'all: initial; position: fixed; top: 0; left: 0; width: 0; height: 0; z-index: 2147483647; pointer-events: none;';

    const shadow = host.attachShadow({ mode: 'open' });
    const styleEl = document.createElement('style');
    styleEl.textContent = SHADOW_STYLES;

    const root = document.createElement('div');
    root.className = 'mt-sel-root';

    const pill = this.buildPillElement();
    const card = this.buildCardElement();
    root.append(pill, card);

    shadow.append(styleEl, root);
    (document.documentElement ?? document.body).appendChild(host);

    this.host = host;
    this.shadow = shadow;
    this.applyTheme();
  }

  private buildPillElement(): HTMLDivElement {
    const pill = document.createElement('div');
    pill.className = 'mt-sel-pill';
    pill.hidden = true;
    pill.setAttribute('role', 'toolbar');
    pill.setAttribute('aria-label', '划词快捷操作');

    // Prevent clearing webpage selection on mousedown
    pill.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });

    const translateBtn = document.createElement('button');
    translateBtn.type = 'button';
    translateBtn.className = 'mt-pill-btn';
    translateBtn.title = '翻译选中文本';
    translateBtn.setAttribute('aria-label', '翻译选中文本');
    translateBtn.innerHTML = SVG_TRANSLATE;
    translateBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.openCardFromPill();
    });

    const sep = document.createElement('span');
    sep.className = 'mt-pill-divider';

    const speakBtn = document.createElement('button');
    speakBtn.type = 'button';
    speakBtn.className = 'mt-pill-btn';
    speakBtn.title = '朗读选中文本';
    speakBtn.setAttribute('aria-label', '朗读选中文本');
    speakBtn.innerHTML = SVG_SPEAKER;
    speakBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.toggleTts('pill', this.pillText, undefined, 1.0);
    });

    pill.append(translateBtn, sep, speakBtn);
    this.pillEl = pill;
    this.pillSpeakBtn = speakBtn;
    return pill;
  }

  private buildCardElement(): HTMLDivElement {
    const card = document.createElement('div');
    card.className = 'mt-sel-card';
    card.hidden = true;
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', '划词翻译结果');

    // ---- Header ----
    const header = document.createElement('div');
    header.className = 'mt-card-header';
    header.addEventListener('mousedown', (e) => this.handleHeaderMouseDown(e));

    const brand = document.createElement('div');
    brand.className = 'mt-card-brand';
    brand.innerHTML = SVG_LOGO;

    const brandName = document.createElement('span');
    brandName.className = 'mt-brand-name';
    brandName.textContent = '简译';

    const langChip = document.createElement('span');
    langChip.className = 'mt-lang-chip';
    langChip.hidden = true;

    brand.append(brandName, langChip);

    const controls = document.createElement('div');
    controls.className = 'mt-card-controls';

    const engineGroup = document.createElement('div');
    engineGroup.className = 'mt-engine-group';
    engineGroup.setAttribute('role', 'group');
    engineGroup.setAttribute('aria-label', '单次切换翻译引擎');

    this.engineBtns.clear();
    for (const eng of ENGINES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mt-engine-btn';
      btn.textContent = ENGINE_SHORT_LABELS[eng];
      btn.title = `使用${ENGINE_LABELS[eng]}重新翻译（仅本次生效）`;
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.switchSingleEngine(eng);
      });
      this.engineBtns.set(eng, btn);
      engineGroup.appendChild(btn);
    }

    const pinBtn = document.createElement('button');
    pinBtn.type = 'button';
    pinBtn.className = 'mt-icon-btn';
    pinBtn.title = '固定窗口（固定后可拖动位置）';
    pinBtn.setAttribute('aria-label', '固定窗口');
    pinBtn.innerHTML = SVG_PIN;
    pinBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.togglePin();
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'mt-icon-btn';
    closeBtn.title = '关闭';
    closeBtn.setAttribute('aria-label', '关闭');
    closeBtn.innerHTML = SVG_CLOSE;
    closeBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.hideCard(true);
    });

    controls.append(engineGroup, pinBtn, closeBtn);
    header.append(brand, controls);

    // ---- Body ----
    const body = document.createElement('div');
    body.className = 'mt-card-body';

    // Source section
    const sourceSec = document.createElement('div');
    sourceSec.className = 'mt-section';

    const sourceTextEl = document.createElement('div');
    sourceTextEl.className = 'mt-source-text';

    const phoneticRow = document.createElement('div');
    phoneticRow.className = 'mt-phonetic-row';
    phoneticRow.hidden = true;
    const phoneticTag = document.createElement('span');
    phoneticTag.className = 'mt-phonetic-tag';
    phoneticTag.textContent = 'US';
    const phoneticVal = document.createElement('span');
    phoneticRow.append(phoneticTag, phoneticVal);

    const srcActionBar = document.createElement('div');
    srcActionBar.className = 'mt-action-bar';
    const srcLeft = document.createElement('div');
    srcLeft.className = 'mt-action-left';

    const srcSpeakBtn = this.createActionButton(SVG_SPEAKER, '朗读', '常速朗读原文 (1.0x)');
    srcSpeakBtn.addEventListener('click', () => {
      this.toggleTts('src-normal', this.cardSourceText, undefined, 1.0);
    });

    const initSlowLabel = `${this.getSlowRate()}x`;
    const srcSlowBtn = this.createActionButton(
      SVG_SLOW,
      initSlowLabel,
      `慢速朗读原文 (${initSlowLabel})`,
    );
    srcSlowBtn.addEventListener('click', () => {
      this.toggleTts('src-slow', this.cardSourceText, undefined, this.getSlowRate());
    });

    const srcCopyBtn = this.createActionButton(SVG_COPY, '复制', '复制原文');
    srcCopyBtn.addEventListener('click', () => {
      void this.handleCopy('src');
    });

    srcLeft.append(srcSpeakBtn, srcSlowBtn, srcCopyBtn);
    srcActionBar.appendChild(srcLeft);
    sourceSec.append(sourceTextEl, phoneticRow, srcActionBar);

    const divider = document.createElement('div');
    divider.className = 'mt-divider';

    // Target section
    const targetSec = document.createElement('div');
    targetSec.className = 'mt-section';

    const dictDefsEl = document.createElement('div');
    dictDefsEl.className = 'mt-dict-defs';
    dictDefsEl.hidden = true;

    const loadingBox = document.createElement('div');
    loadingBox.className = 'mt-loading-box';
    loadingBox.hidden = true;
    const skel1 = document.createElement('div');
    skel1.className = 'mt-skel-line';
    const skel2 = document.createElement('div');
    skel2.className = 'mt-skel-line is-short';
    loadingBox.append(skel1, skel2);

    const errorBox = document.createElement('div');
    errorBox.className = 'mt-error-box';
    errorBox.hidden = true;
    const errorText = document.createElement('span');
    const retryBtn = document.createElement('button');
    retryBtn.type = 'button';
    retryBtn.className = 'mt-retry-btn';
    retryBtn.textContent = '重试';
    retryBtn.addEventListener('click', () => {
      this.runCardTranslation(this.cardEngine, true);
    });
    errorBox.append(errorText, retryBtn);

    const targetTextEl = document.createElement('div');
    targetTextEl.className = 'mt-target-text';
    targetTextEl.hidden = true;

    const dstActionBar = document.createElement('div');
    dstActionBar.className = 'mt-action-bar';
    dstActionBar.hidden = true;

    const dstLeft = document.createElement('div');
    dstLeft.className = 'mt-action-left';

    const dstSpeakBtn = this.createActionButton(SVG_SPEAKER, '朗读', '常速朗读译文 (1.0x)');
    dstSpeakBtn.addEventListener('click', () => {
      this.toggleTts('dst-normal', this.cardTranslatedText, this.cardTargetLang, 1.0);
    });

    const dstSlowBtn = this.createActionButton(
      SVG_SLOW,
      initSlowLabel,
      `慢速朗读译文 (${initSlowLabel})`,
    );
    dstSlowBtn.addEventListener('click', () => {
      this.toggleTts('dst-slow', this.cardTranslatedText, this.cardTargetLang, this.getSlowRate());
    });

    const dstCopyBtn = this.createActionButton(SVG_COPY, '复制', '复制译文');
    dstCopyBtn.addEventListener('click', () => {
      void this.handleCopy('dst');
    });

    const metaNote = document.createElement('span');
    metaNote.className = 'mt-meta-note';

    dstLeft.append(dstSpeakBtn, dstSlowBtn, dstCopyBtn);
    dstActionBar.append(dstLeft, metaNote);

    targetSec.append(dictDefsEl, loadingBox, errorBox, targetTextEl, dstActionBar);
    body.append(sourceSec, divider, targetSec);

    card.append(header, body);

    this.cardEl = card;
    this.cardHeaderEl = header;
    this.langChipEl = langChip;
    this.pinBtn = pinBtn;
    this.sourceTextEl = sourceTextEl;
    this.phoneticRowEl = phoneticRow;
    this.phoneticValueEl = phoneticVal;
    this.srcSpeakBtn = srcSpeakBtn;
    this.srcSlowBtn = srcSlowBtn;
    this.srcCopyBtn = srcCopyBtn;
    this.dictDefsEl = dictDefsEl;
    this.loadingBoxEl = loadingBox;
    this.errorBoxEl = errorBox;
    this.errorTextEl = errorText;
    this.targetTextEl = targetTextEl;
    this.dstActionBarEl = dstActionBar;
    this.dstSpeakBtn = dstSpeakBtn;
    this.dstSlowBtn = dstSlowBtn;
    this.dstCopyBtn = dstCopyBtn;
    this.metaNoteEl = metaNote;

    return card;
  }

  private createActionButton(svg: string, label: string, title: string): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mt-action-btn';
    btn.title = title;
    const iconSpan = document.createElement('span');
    iconSpan.className = 'mt-btn-icon';
    iconSpan.style.display = 'inline-flex';
    iconSpan.innerHTML = svg;
    const textSpan = document.createElement('span');
    textSpan.className = 'mt-btn-label';
    textSpan.textContent = label;
    btn.append(iconSpan, textSpan);
    return btn;
  }

  // ---- Pill Lifecycle ----

  private showPill(text: string, anchor: AnchorRect, range: Range): void {
    this.ensureShadowUi();
    if (!this.pillEl) return;

    // If an unpinned card is open, close it first
    if (this.cardVisible && !this.isPinned) {
      this.hideCard(true);
    }

    // Stop previous pill speech if selecting new text
    if (this.activeTts?.slot === 'pill') {
      this.stopTts();
    }

    this.pillText = text;
    this.pillAnchor = anchor;
    this.pillScrollOriginX = window.scrollX;
    this.pillScrollOriginY = window.scrollY;
    try {
      this.pillRange = range.cloneRange();
      this.pillInitialRangeTop = this.pillRange.getBoundingClientRect().top;
    } catch {
      this.pillRange = null;
      this.pillInitialRangeTop = anchor.top;
    }

    this.pillEl.hidden = false;
    this.pillVisible = true;
    this.positionPill(anchor);
    this.syncTtsButtonStates();

    requestAnimationFrame(() => {
      if (this.pillVisible && this.pillEl) {
        this.pillEl.classList.add('is-visible');
      }
    });
  }

  private positionPill(anchor: AnchorRect): void {
    if (!this.pillEl) return;
    const pillRect = this.pillEl.getBoundingClientRect();
    const pillW = pillRect.width || 68;
    const pillH = pillRect.height || 36;

    const preferredLeft = anchor.right - pillW / 2;
    const left = clamp(preferredLeft, VIEWPORT_MARGIN, window.innerWidth - pillW - VIEWPORT_MARGIN);

    let top = anchor.bottom + 8;
    if (top + pillH > window.innerHeight - VIEWPORT_MARGIN) {
      const aboveTop = anchor.top - pillH - 8;
      top =
        aboveTop >= VIEWPORT_MARGIN
          ? aboveTop
          : clamp(top, VIEWPORT_MARGIN, window.innerHeight - pillH - VIEWPORT_MARGIN);
    }

    this.pillEl.style.left = `${Math.round(left)}px`;
    this.pillEl.style.top = `${Math.round(top)}px`;
  }

  private hidePill(stopPillAudio: boolean): void {
    if (!this.pillVisible) return;
    this.pillVisible = false;
    this.pillRange = null;
    if (stopPillAudio && this.activeTts?.slot === 'pill') {
      this.stopTts();
    }
    if (this.pillEl) {
      this.pillEl.classList.remove('is-visible');
      this.pillEl.hidden = true;
    }
  }

  // ---- Card Lifecycle ----

  private openCardFromPill(): void {
    const text = this.pillText;
    const anchor = this.pillAnchor;
    if (!text) return;

    this.hidePill(true);
    this.showCard(text, anchor);
  }

  private showCard(sourceText: string, anchor: AnchorRect | null): void {
    this.ensureShadowUi();
    if (!this.cardEl || !this.settings) return;

    // Stop any previous playback when loading new text into the card
    this.stopTts();

    const globalTarget = this.settings.targetLang;
    const resolvedTarget = resolveSelectionTargetLang(sourceText, globalTarget);
    const initialEngine = this.settings.engine;

    this.cardSourceText = sourceText;
    this.cardTranslatedText = '';
    this.cardTargetLang = resolvedTarget;
    this.cardEngine = initialEngine;

    if (this.sourceTextEl) {
      this.sourceTextEl.textContent = sourceText;
    }

    if (this.langChipEl) {
      if (resolvedTarget !== globalTarget && resolvedTarget === 'en') {
        this.langChipEl.textContent = '中 → 英';
        this.langChipEl.hidden = false;
      } else {
        this.langChipEl.hidden = true;
      }
    }

    // Reset phonetic & dict UI
    this.renderDictInfo(null);
    this.resetCopyButtons();
    this.syncEngineButtons(initialEngine);
    this.syncPinState();

    const shouldPosition = !this.cardVisible || !this.isPinned;
    this.cardEl.hidden = false;
    this.cardVisible = true;

    if (shouldPosition && anchor) {
      this.positionCard(anchor);
    }

    requestAnimationFrame(() => {
      if (this.cardVisible && this.cardEl) {
        this.cardEl.classList.add('is-visible');
      }
    });

    // Launch translation + optional dictionary lookup in parallel
    this.runCardTranslation(initialEngine, false);
    if (isDictionaryCandidate(sourceText)) {
      this.runCardDictLookup(sourceText, resolvedTarget);
    }
  }

  private positionCard(anchor: AnchorRect): void {
    if (!this.cardEl) return;
    const rect = this.cardEl.getBoundingClientRect();
    const cardW = rect.width || Math.min(400, window.innerWidth - VIEWPORT_MARGIN * 2);
    const estimatedH = Math.max(rect.height || 210, 220);

    const preferredLeft = anchor.left;
    const left = clamp(preferredLeft, VIEWPORT_MARGIN, window.innerWidth - cardW - VIEWPORT_MARGIN);

    let top = anchor.bottom + 10;
    if (top + estimatedH > window.innerHeight - VIEWPORT_MARGIN) {
      const aboveTop = anchor.top - estimatedH - 10;
      top =
        aboveTop >= VIEWPORT_MARGIN
          ? aboveTop
          : clamp(
              window.innerHeight - estimatedH - VIEWPORT_MARGIN,
              VIEWPORT_MARGIN,
              window.innerHeight - 120,
            );
    }

    this.cardEl.style.left = `${Math.round(left)}px`;
    this.cardEl.style.top = `${Math.round(top)}px`;
  }

  private clampCardInViewport(): void {
    if (!this.cardEl || !this.cardVisible || this.isPinned) return;
    const rect = this.cardEl.getBoundingClientRect();
    const clampedLeft = clamp(
      rect.left,
      VIEWPORT_MARGIN,
      window.innerWidth - rect.width - VIEWPORT_MARGIN,
    );
    const clampedTop = clamp(
      rect.top,
      VIEWPORT_MARGIN,
      window.innerHeight - rect.height - VIEWPORT_MARGIN,
    );
    if (Math.abs(clampedLeft - rect.left) > 1) {
      this.cardEl.style.left = `${Math.round(clampedLeft)}px`;
    }
    if (Math.abs(clampedTop - rect.top) > 1) {
      this.cardEl.style.top = `${Math.round(clampedTop)}px`;
    }
  }

  private hideCard(stopAudio: boolean): void {
    if (!this.cardVisible) return;
    this.cardVisible = false;
    this.isPinned = false;
    this.cardTranslateSeq += 1;
    this.cardDictSeq += 1;
    this.syncPinState();

    if (stopAudio) {
      this.stopTts();
    }

    if (this.cardEl) {
      this.cardEl.classList.remove('is-visible');
      this.cardEl.hidden = true;
    }
  }

  // ---- Translation & Dictionary Execution ----

  private switchSingleEngine(engine: EngineId): void {
    if (!this.cardVisible || !this.cardSourceText) return;
    this.cardEngine = engine;
    this.syncEngineButtons(engine);
    this.runCardTranslation(engine, true);
  }

  private runCardTranslation(engine: EngineId, exactEngine: boolean): void {
    const seq = ++this.cardTranslateSeq;
    const sourceText = this.cardSourceText;
    const targetLang = this.cardTargetLang;
    const filterUrls = this.settings?.filterUrls ?? true;

    this.setTranslationLoading();

    const prepared = prepareTranslationPayload(sourceText, filterUrls);
    const queryText = prepared.queryText || sourceText;

    void sendBackgroundMessage<TranslateResponse>({
      type: 'TRANSLATE_TEXT',
      text: queryText,
      targetLang,
      preferredEngine: engine,
      exactEngineCache: exactEngine,
      immediate: true,
    })
      .then((res) => {
        if (seq !== this.cardTranslateSeq || !this.cardVisible) return;
        if (!res || !res.ok || !res.translatedText) {
          this.setTranslationError(res?.error || '翻译失败，请稍后重试');
          return;
        }

        const restored = prepared.queryText
          ? restoreTranslatedText(res.translatedText, prepared)
          : res.translatedText;
        const aligned = alignParagraphNewlines(restored, sourceText);

        this.cardTranslatedText = aligned;
        if (res.usedEngine) {
          this.cardEngine = res.usedEngine;
          this.syncEngineButtons(res.usedEngine);
        }

        const notes: string[] = [];
        if (res.usedEngine) {
          notes.push(ENGINE_LABELS[res.usedEngine]);
        }
        if (res.degraded) notes.push('降级');
        if (res.fromCache) notes.push('缓存');

        this.setTranslationSuccess(aligned, notes.join(' · '));
        requestAnimationFrame(() => this.clampCardInViewport());
      })
      .catch((err) => {
        if (seq !== this.cardTranslateSeq || !this.cardVisible) return;
        this.setTranslationError(err instanceof Error ? err.message : '请求异常');
      });
  }

  private runCardDictLookup(word: string, targetLang: TargetLang): void {
    const seq = ++this.cardDictSeq;
    void sendBackgroundMessage<DictLookupResponse>({
      type: 'LOOKUP_DICT',
      word,
      targetLang,
    })
      .then((res) => {
        if (seq !== this.cardDictSeq || !this.cardVisible) return;
        if (!res || !res.ok) return;
        this.renderDictInfo(res);
        requestAnimationFrame(() => this.clampCardInViewport());
      })
      .catch(() => {
        // Silently ignore dictionary failures
      });
  }

  private renderDictInfo(info: DictLookupResult | null): void {
    if (this.phoneticRowEl && this.phoneticValueEl) {
      if (info?.usPhonetic) {
        this.phoneticValueEl.textContent = `/${info.usPhonetic}/`;
        this.phoneticRowEl.hidden = false;
      } else {
        this.phoneticValueEl.textContent = '';
        this.phoneticRowEl.hidden = true;
      }
    }

    if (this.dictDefsEl) {
      this.dictDefsEl.textContent = '';
      const defs = info?.definitions ?? [];
      if (defs.length > 0) {
        for (const line of defs) {
          const item = document.createElement('div');
          item.className = 'mt-dict-line';
          item.textContent = line;
          this.dictDefsEl.appendChild(item);
        }
        this.dictDefsEl.hidden = false;
      } else {
        this.dictDefsEl.hidden = true;
      }
    }
  }

  private setTranslationLoading(): void {
    if (this.loadingBoxEl) this.loadingBoxEl.hidden = false;
    if (this.errorBoxEl) this.errorBoxEl.hidden = true;
    if (this.targetTextEl) this.targetTextEl.hidden = true;
    if (this.dstActionBarEl) this.dstActionBarEl.hidden = true;
  }

  private setTranslationError(msg: string): void {
    if (this.loadingBoxEl) this.loadingBoxEl.hidden = true;
    if (this.targetTextEl) this.targetTextEl.hidden = true;
    if (this.dstActionBarEl) this.dstActionBarEl.hidden = true;
    if (this.errorTextEl) this.errorTextEl.textContent = msg;
    if (this.errorBoxEl) this.errorBoxEl.hidden = false;
  }

  private setTranslationSuccess(text: string, metaNote: string): void {
    if (this.loadingBoxEl) this.loadingBoxEl.hidden = true;
    if (this.errorBoxEl) this.errorBoxEl.hidden = true;
    if (this.targetTextEl) {
      this.targetTextEl.textContent = text;
      this.targetTextEl.hidden = false;
    }
    if (this.metaNoteEl) {
      this.metaNoteEl.textContent = metaNote;
    }
    if (this.dstActionBarEl) {
      this.dstActionBarEl.hidden = false;
    }
  }

  private syncEngineButtons(active: EngineId): void {
    for (const [eng, btn] of this.engineBtns.entries()) {
      btn.classList.toggle('is-active', eng === active);
      btn.setAttribute('aria-pressed', eng === active ? 'true' : 'false');
    }
  }

  // ---- Pin & Drag ----

  private togglePin(): void {
    this.isPinned = !this.isPinned;
    this.syncPinState();
  }

  private syncPinState(): void {
    if (this.pinBtn) {
      this.pinBtn.classList.toggle('is-pinned', this.isPinned);
      this.pinBtn.title = this.isPinned ? '取消固定' : '固定窗口（固定后可拖动位置）';
      this.pinBtn.setAttribute('aria-pressed', this.isPinned ? 'true' : 'false');
    }
    if (this.cardHeaderEl) {
      this.cardHeaderEl.classList.toggle('is-draggable', this.isPinned);
    }
  }

  private handleHeaderMouseDown(e: MouseEvent): void {
    if (!this.isPinned || e.button !== 0 || !this.cardEl) return;
    // Ignore clicks on buttons inside the header
    const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
    for (const node of path) {
      if (node instanceof HTMLButtonElement) return;
      if (node === this.cardHeaderEl) break;
    }

    e.preventDefault();
    const rect = this.cardEl.getBoundingClientRect();
    this.isDragging = true;
    this.dragOffsetX = e.clientX - rect.left;
    this.dragOffsetY = e.clientY - rect.top;
    this.cardEl.classList.add('is-dragging');

    window.addEventListener('mousemove', this.onDragMoveBound, true);
    window.addEventListener('mouseup', this.onDragEndBound, true);
  }

  private handleDragMove(e: MouseEvent): void {
    if (!this.isDragging || !this.cardEl) return;
    const rect = this.cardEl.getBoundingClientRect();
    const minLeft = Math.min(VIEWPORT_MARGIN, window.innerWidth - 60);
    const maxLeft = Math.max(minLeft, window.innerWidth - rect.width - VIEWPORT_MARGIN);
    const maxTop = Math.max(VIEWPORT_MARGIN, window.innerHeight - 44);

    const nextLeft = clamp(e.clientX - this.dragOffsetX, minLeft, maxLeft);
    const nextTop = clamp(e.clientY - this.dragOffsetY, VIEWPORT_MARGIN, maxTop);

    this.cardEl.style.left = `${Math.round(nextLeft)}px`;
    this.cardEl.style.top = `${Math.round(nextTop)}px`;
  }

  private handleDragEnd(): void {
    if (!this.isDragging) return;
    this.isDragging = false;
    this.cardEl?.classList.remove('is-dragging');
    window.removeEventListener('mousemove', this.onDragMoveBound, true);
    window.removeEventListener('mouseup', this.onDragEndBound, true);
  }

  // ---- Copy Feedback ----

  private async handleCopy(which: 'src' | 'dst'): Promise<void> {
    const text = which === 'src' ? this.cardSourceText : this.cardTranslatedText;
    const btn = which === 'src' ? this.srcCopyBtn : this.dstCopyBtn;
    if (!text || !btn) return;

    const ok = await copyTextToClipboard(text);
    if (!ok) return;

    this.setCopyButtonCopied(btn, true);
    if (which === 'src') {
      if (this.srcCopyTimer !== null) window.clearTimeout(this.srcCopyTimer);
      this.srcCopyTimer = window.setTimeout(() => {
        this.srcCopyTimer = null;
        if (this.srcCopyBtn) this.setCopyButtonCopied(this.srcCopyBtn, false);
      }, 1500);
    } else {
      if (this.dstCopyTimer !== null) window.clearTimeout(this.dstCopyTimer);
      this.dstCopyTimer = window.setTimeout(() => {
        this.dstCopyTimer = null;
        if (this.dstCopyBtn) this.setCopyButtonCopied(this.dstCopyBtn, false);
      }, 1500);
    }
  }

  private setCopyButtonCopied(btn: HTMLButtonElement, copied: boolean): void {
    btn.classList.toggle('is-copied', copied);
    const icon = btn.querySelector('.mt-btn-icon');
    const label = btn.querySelector('.mt-btn-label');
    if (icon) icon.innerHTML = copied ? SVG_CHECK : SVG_COPY;
    if (label) label.textContent = copied ? '已复制' : '复制';
  }

  private resetCopyButtons(): void {
    if (this.srcCopyTimer !== null) {
      window.clearTimeout(this.srcCopyTimer);
      this.srcCopyTimer = null;
    }
    if (this.dstCopyTimer !== null) {
      window.clearTimeout(this.dstCopyTimer);
      this.dstCopyTimer = null;
    }
    if (this.srcCopyBtn) this.setCopyButtonCopied(this.srcCopyBtn, false);
    if (this.dstCopyBtn) this.setCopyButtonCopied(this.dstCopyBtn, false);
  }

  // ---- TTS Control ----

  private toggleTts(slot: TtsSlot, text: string, lang: string | undefined, rate: number): void {
    const clean = text.trim();
    if (!clean) return;

    if (this.activeTts && this.activeTts.slot === slot) {
      this.stopTts();
      return;
    }

    const playbackId = `mt_tts_${Date.now()}_${++this.ttsSeq}`;
    this.activeTts = { playbackId, slot, state: 'loading' };
    this.syncTtsButtonStates();

    void sendBackgroundMessage<{ ok: boolean }>({
      type: 'TTS_PLAY',
      playbackId,
      text: clean,
      ...(lang ? { lang } : {}),
      rate,
    })
      .then((res) => {
        if (this.activeTts?.playbackId === playbackId && res && !res.ok) {
          this.activeTts = null;
          this.syncTtsButtonStates();
        }
      })
      .catch(() => {
        if (this.activeTts?.playbackId === playbackId) {
          this.activeTts = null;
          this.syncTtsButtonStates();
        }
      });
  }

  private stopTts(): void {
    if (!this.activeTts) return;
    const prevId = this.activeTts.playbackId;
    this.activeTts = null;
    this.syncTtsButtonStates();
    void sendBackgroundMessage({ type: 'TTS_STOP', playbackId: prevId }).catch(() => {});
  }

  private syncTtsButtonStates(): void {
    const activeSlot = this.activeTts?.slot ?? null;

    if (this.pillSpeakBtn) {
      const playing = activeSlot === 'pill';
      this.pillSpeakBtn.classList.toggle('is-playing', playing);
      this.pillSpeakBtn.innerHTML = playing ? SVG_WAVE : SVG_SPEAKER;
      this.pillSpeakBtn.title = playing ? '停止朗读' : '朗读选中文本';
    }

    const updateCardTtsBtn = (
      btn: HTMLButtonElement | null,
      slot: TtsSlot,
      idleSvg: string,
      idleLabel: string,
      idleTitle: string,
    ): void => {
      if (!btn) return;
      const playing = activeSlot === slot;
      btn.classList.toggle('is-playing', playing);
      btn.title = playing ? '点击停止朗读' : idleTitle;
      const icon = btn.querySelector('.mt-btn-icon');
      const label = btn.querySelector('.mt-btn-label');
      if (icon) icon.innerHTML = playing ? SVG_WAVE : idleSvg;
      if (label) label.textContent = playing ? '停止' : idleLabel;
    };

    const slowLabel = `${this.getSlowRate()}x`;
    updateCardTtsBtn(this.srcSpeakBtn, 'src-normal', SVG_SPEAKER, '朗读', '常速朗读原文 (1.0x)');
    updateCardTtsBtn(this.srcSlowBtn, 'src-slow', SVG_SLOW, slowLabel, `慢速朗读原文 (${slowLabel})`);
    updateCardTtsBtn(this.dstSpeakBtn, 'dst-normal', SVG_SPEAKER, '朗读', '常速朗读译文 (1.0x)');
    updateCardTtsBtn(this.dstSlowBtn, 'dst-slow', SVG_SLOW, slowLabel, `慢速朗读译文 (${slowLabel})`);
  }
}
