import { useEffect, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { BUILTIN_RULES } from '../../rules';
import {
  ENGINE_LABELS,
  ENGINE_SHORT_LABELS,
  TARGET_LANGUAGES,
  TTS_SLOW_RATES,
} from '../../shared/constants';
import {
  sendBackgroundMessage,
  type CacheStatsResponse,
  type ContentRequest,
  type TestEngineResponse,
} from '../../shared/messages';
import { getSettings, saveSettings } from '../../shared/storage';
import { applyUiTheme } from '../../shared/theme';
import type {
  CustomSiteRule,
  EngineId,
  EngineTestResult,
  ExtensionSettings,
  FontColorMode,
  FontSizeMode,
  TargetLang,
  TtsChannel,
  TtsPlaybackState,
  TtsSlowRate,
  UiTheme,
} from '../../shared/types';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const COLOR_PRESETS = ['#2563eb', '#38bdf8', '#10b981', '#f59e0b', '#e11d48', '#e2e8f0'];

const THEME_OPTIONS: Array<{ id: UiTheme; label: string }> = [
  { id: 'system', label: '跟随系统' },
  { id: 'light', label: '浅色' },
  { id: 'dark', label: '深色' },
];

const TTS_VOICE_TEST_TEXT = 'Hello, this is a voice test.';

interface TtsTestStatus {
  playbackId: string;
  state: TtsPlaybackState;
  channel?: TtsChannel;
  degraded?: boolean;
  fallbackReason?: string;
  error?: string;
}

function formatTtsStatusBadge(status: TtsTestStatus): {
  text: string;
  tone: 'info' | 'ok' | 'warn' | 'err';
} {
  const reasonSuffix = status.fallbackReason ? `（${status.fallbackReason}）` : '';

  if (status.state === 'loading') {
    return { text: '正在加载音频...', tone: 'info' };
  }
  if (status.state === 'error') {
    return { text: status.error ? `试听失败：${status.error}` : '试听失败', tone: 'err' };
  }
  if (status.state === 'playing') {
    if (status.channel === 'speechSynthesis') {
      return { text: `已回退至浏览器本地语音播放中${reasonSuffix}`, tone: 'warn' };
    }
    return { text: 'Google TTS 播放中', tone: 'ok' };
  }
  if (status.channel === 'speechSynthesis') {
    return { text: `试听完成 · 已回退至浏览器本地语音${reasonSuffix}`, tone: 'warn' };
  }
  if (status.channel === 'google') {
    return { text: '试听完成 · Google TTS 正常', tone: 'ok' };
  }
  return { text: '已停止', tone: 'info' };
}

interface InfoTipProps {
  id: string;
  ariaLabel: string;
  title: string;
  items: string[];
}

function InfoTip({ id, ariaLabel, title, items }: InfoTipProps) {
  return (
    <div className="relative inline-flex items-center group -mt-0.5">
      <button
        type="button"
        aria-label={ariaLabel}
        aria-describedby={id}
        className="w-3.5 h-3.5 rounded-full border border-slate-300 dark:border-slate-600 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:border-blue-500 hover:text-blue-600 dark:hover:border-sky-400 dark:hover:text-sky-300 focus:outline-none focus:ring-2 focus:ring-blue-500/40 text-[9px] leading-none font-bold flex items-center justify-center cursor-help transition"
      >
        !
      </button>
      <div
        id={id}
        role="tooltip"
        className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2.5 z-50 w-80 max-w-[calc(100vw-3rem)] rounded-lg bg-slate-900 text-slate-100 dark:bg-slate-800 border border-slate-700/80 shadow-xl p-3.5 text-xs leading-relaxed font-normal text-left invisible opacity-0 translate-y-1 pointer-events-none transition-all duration-150 group-hover:visible group-hover:opacity-100 group-hover:translate-y-0 group-focus-within:visible group-focus-within:opacity-100 group-focus-within:translate-y-0"
      >
        <div className="font-semibold text-white mb-1.5">{title}</div>
        <ul className="space-y-1.5 text-[11px] text-slate-200 list-disc pl-3.5">
          {items.map((text, idx) => (
            <li key={idx}>{text}</li>
          ))}
        </ul>
        <div className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 w-3 h-3 rotate-45 bg-slate-900 dark:bg-slate-800 border-r border-b border-slate-700/80" />
      </div>
    </div>
  );
}

export default function App() {
  const [settings, setSettings] = useState<ExtensionSettings | null>(null);
  const [testResults, setTestResults] = useState<Partial<Record<EngineId, EngineTestResult>>>({});
  const [testingEngine, setTestingEngine] = useState<EngineId | null>(null);
  const [cacheStats, setCacheStats] = useState<CacheStatsResponse>({ count: 0, estimatedBytes: 0 });
  const [savedTip, setSavedTip] = useState<string>('');

  const [editingId, setEditingId] = useState<string | null>(null);
  const [ruleName, setRuleName] = useState('');
  const [ruleHost, setRuleHost] = useState('');
  const [ruleSelector, setRuleSelector] = useState('');
  const [ruleExclude, setRuleExclude] = useState('');

  const [ttsTest, setTtsTest] = useState<TtsTestStatus | null>(null);
  const activeTtsIdRef = useRef<string | null>(null);

  useEffect(() => {
    void (async () => {
      const s = await getSettings();
      setSettings(s);
      void sendBackgroundMessage({ type: 'WARMUP_ENGINES' }).catch(() => {});
      await refreshCacheStats();
    })();
  }, []);

  useEffect(() => {
    const onMessage = (rawMessage: unknown): boolean => {
      const msg = rawMessage as ContentRequest | undefined;
      if (!msg || msg.type !== 'TTS_STATE_UPDATE') return false;
      if (activeTtsIdRef.current !== msg.playbackId) return false;

      if (msg.state === 'ended' || msg.state === 'error') {
        activeTtsIdRef.current = null;
      }

      setTtsTest((prev) => {
        if (!prev || prev.playbackId !== msg.playbackId) return prev;
        return {
          ...prev,
          state: msg.state,
          channel: msg.channel ?? prev.channel,
          degraded: typeof msg.degraded === 'boolean' ? msg.degraded : prev.degraded,
          fallbackReason: msg.fallbackReason ?? prev.fallbackReason,
          error: msg.error,
        };
      });
      return false;
    };

    browser.runtime.onMessage.addListener(onMessage);
    return () => {
      browser.runtime.onMessage.removeListener(onMessage);
      if (activeTtsIdRef.current) {
        void sendBackgroundMessage({
          type: 'TTS_STOP',
          playbackId: activeTtsIdRef.current,
        }).catch(() => {});
        activeTtsIdRef.current = null;
      }
    };
  }, []);

  async function handleTestTts(): Promise<void> {
    const isBusy = Boolean(ttsTest && (ttsTest.state === 'loading' || ttsTest.state === 'playing'));

    if (isBusy && activeTtsIdRef.current) {
      const stopId = activeTtsIdRef.current;
      activeTtsIdRef.current = null;
      setTtsTest(null);
      await sendBackgroundMessage({ type: 'TTS_STOP', playbackId: stopId }).catch(() => {});
      return;
    }

    const playbackId = `opt_tts_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    activeTtsIdRef.current = playbackId;
    setTtsTest({
      playbackId,
      state: 'loading',
    });

    try {
      const res = await sendBackgroundMessage<{ ok: boolean; error?: string }>({
        type: 'TTS_PLAY',
        playbackId,
        text: TTS_VOICE_TEST_TEXT,
        lang: 'en-US',
        rate: 1.0,
      });
      if (!res?.ok && activeTtsIdRef.current === playbackId) {
        activeTtsIdRef.current = null;
        setTtsTest({
          playbackId,
          state: 'error',
          error: res?.error || '播放启动失败',
        });
      }
    } catch (err) {
      if (activeTtsIdRef.current === playbackId) {
        activeTtsIdRef.current = null;
        setTtsTest({
          playbackId,
          state: 'error',
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  useEffect(() => {
    if (!settings) return;
    return applyUiTheme(settings.uiTheme);
  }, [settings?.uiTheme]);

  async function refreshCacheStats(): Promise<void> {
    const stats = await sendBackgroundMessage<CacheStatsResponse>({ type: 'GET_CACHE_STATS' });
    setCacheStats(stats);
  }

  async function patchSettings(partial: Partial<ExtensionSettings>, tip = '已保存'): Promise<void> {
    const next = await saveSettings(partial);
    setSettings(next);
    setSavedTip(tip);
    setTimeout(() => setSavedTip(''), 1800);
  }

  async function handleTestEngine(engine: EngineId): Promise<void> {
    setTestingEngine(engine);
    try {
      const res = await sendBackgroundMessage<TestEngineResponse>({
        type: 'TEST_ENGINE',
        engine,
        targetLang: settings?.targetLang,
      });
      setTestResults((prev) => ({ ...prev, [engine]: res }));
    } finally {
      setTestingEngine(null);
    }
  }

  function moveFallback(index: number, delta: -1 | 1): void {
    if (!settings) return;
    const target = index + delta;
    if (target < 0 || target >= settings.fallbackOrder.length) return;
    const copy = [...settings.fallbackOrder];
    const [item] = copy.splice(index, 1);
    copy.splice(target, 0, item);
    void patchSettings({ fallbackOrder: copy }, '降级顺序已更新');
  }

  function toggleBuiltinRule(id: string): void {
    if (!settings) return;
    const disabled = new Set(settings.disabledBuiltinRules);
    if (disabled.has(id)) {
      disabled.delete(id);
    } else {
      disabled.add(id);
    }
    void patchSettings({ disabledBuiltinRules: Array.from(disabled) });
  }

  function startEditCustomRule(rule: CustomSiteRule): void {
    setEditingId(rule.id);
    setRuleName(rule.name);
    setRuleHost(rule.host);
    setRuleSelector(rule.selector);
    setRuleExclude(rule.excludeSelector ?? '');
  }

  function resetCustomForm(): void {
    setEditingId(null);
    setRuleName('');
    setRuleHost('');
    setRuleSelector('');
    setRuleExclude('');
  }

  function handleSaveCustomRule(e: React.FormEvent): void {
    e.preventDefault();
    if (!settings) return;
    const host = ruleHost.trim().toLowerCase();
    const selector = ruleSelector.trim();
    if (!host || !selector) return;

    const nextRule: CustomSiteRule = {
      id: editingId ?? `c_${Date.now()}`,
      name: ruleName.trim() || host,
      host,
      selector,
      excludeSelector: ruleExclude.trim() || undefined,
      enabled: true,
    };

    const existingIdx = settings.customRules.findIndex((r) => r.id === nextRule.id);
    const updated = [...settings.customRules];
    if (existingIdx >= 0) {
      updated[existingIdx] = nextRule;
    } else {
      updated.push(nextRule);
    }
    void patchSettings({ customRules: updated }, '自定义规则已保存');
    resetCustomForm();
  }

  function toggleCustomRule(id: string): void {
    if (!settings) return;
    const updated = settings.customRules.map((r) =>
      r.id === id ? { ...r, enabled: !r.enabled } : r,
    );
    void patchSettings({ customRules: updated });
  }

  function deleteCustomRule(id: string): void {
    if (!settings) return;
    const updated = settings.customRules.filter((r) => r.id !== id);
    void patchSettings({ customRules: updated }, '已删除规则');
  }

  async function handleClearCache(): Promise<void> {
    await sendBackgroundMessage({ type: 'CLEAR_CACHE' });
    await refreshCacheStats();
    setSavedTip('本地缓存已清空');
    setTimeout(() => setSavedTip(''), 1800);
  }

  async function handleResetCooldowns(): Promise<void> {
    await sendBackgroundMessage({ type: 'RESET_COOLDOWNS' });
    setSavedTip('已重置所有引擎冷却状态');
    setTimeout(() => setSavedTip(''), 1800);
  }

  if (!settings) {
    return (
      <div className="max-w-3xl mx-auto p-8 text-sm text-slate-500 dark:text-slate-400">
        加载设置中...
      </div>
    );
  }

  const previewStyle: React.CSSProperties = {
    fontSize: settings.fontSizeMode === 'custom' ? `${settings.customFontSizePx}px` : '15px',
    color: settings.fontColorMode === 'custom' ? settings.customFontColor : 'inherit',
    opacity: settings.fontColorMode === 'muted' ? 0.78 : 1,
  };

  return (
    <div className="max-w-3xl mx-auto px-5 py-8 space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">简译 · 设置中心</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            纯免费免 API Key · 本地直连官方公开接口 · 零第三方中转
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          {savedTip && (
            <span className="text-xs px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800">
              {savedTip}
            </span>
          )}
          <div className="inline-flex rounded-lg bg-slate-200/80 dark:bg-slate-800 p-0.5 text-xs">
            {THEME_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => void patchSettings({ uiTheme: opt.id }, `界面已切换为${opt.label}`)}
                className={`px-2.5 py-1 rounded-md font-medium transition cursor-pointer ${
                  settings.uiTheme === opt.id
                    ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-700 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      {/* 1. 引擎管理与连通性测试 */}
      <section className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-2xs">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              1. 引擎管理与无感降级链
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              遇到 429 限流、反爬拦截或超时自动切换到下一家并冷却 60 秒
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleResetCooldowns()}
            className="text-xs px-2.5 py-1 rounded-md border border-slate-300 hover:bg-slate-100 text-slate-700 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer shrink-0"
          >
            重置冷却状态
          </button>
        </div>

        <div className="flex items-center gap-3 text-xs">
          <span className="text-slate-600 dark:text-slate-300">默认目标语言：</span>
          <select
            value={settings.targetLang}
            onChange={(e) => void patchSettings({ targetLang: e.target.value as TargetLang })}
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          >
            {TARGET_LANGUAGES.map((lang) => (
              <option key={lang.code} value={lang.code}>
                {lang.label}
              </option>
            ))}
          </select>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
          {settings.fallbackOrder.map((engineId, index) => {
            const test = testResults[engineId];
            const isTesting = testingEngine === engineId;
            return (
              <div key={engineId} className="p-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[11px] font-semibold flex items-center justify-center">
                    {index + 1}
                  </span>
                  <span className="text-sm font-medium text-slate-800 dark:text-slate-100">
                    {ENGINE_LABELS[engineId]}
                  </span>
                  {settings.engine === engineId && (
                    <span className="text-[11px] px-1.5 py-0.5 rounded bg-blue-50 text-blue-600 border border-blue-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800">
                      当前主力
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={index === 0}
                    onClick={() => moveFallback(index, -1)}
                    className="px-2 py-1 text-xs rounded border border-slate-200 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                  >
                    上移
                  </button>
                  <button
                    type="button"
                    disabled={index === settings.fallbackOrder.length - 1}
                    onClick={() => moveFallback(index, 1)}
                    className="px-2 py-1 text-xs rounded border border-slate-200 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                  >
                    下移
                  </button>
                  <button
                    type="button"
                    disabled={isTesting}
                    onClick={() => void handleTestEngine(engineId)}
                    className="px-2.5 py-1 text-xs rounded bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white disabled:opacity-50 cursor-pointer"
                  >
                    {isTesting ? '测试中...' : '测试连通性'}
                  </button>
                </div>

                {test && (
                  <div className="w-full pl-7 text-xs">
                    {test.ok ? (
                      <span className="text-emerald-700 dark:text-emerald-400">
                        正常 · {test.latencyMs}ms · 示例：{test.sampleOutput}
                      </span>
                    ) : (
                      <span className="text-rose-600 dark:text-rose-400">
                        失败 · {test.latencyMs}ms · {test.error}
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* 2. 译文外观样式 */}
      <section className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-2xs">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
          2. 译文外观样式（字号与颜色）
        </h2>

        <div className="grid sm:grid-cols-2 gap-4">
          {/* Font size */}
          <div className="space-y-2">
            <div className="text-xs font-medium text-slate-700 dark:text-slate-300">字体大小</div>
            <div className="flex gap-2 text-xs">
              {(
                [
                  { id: 'match', label: '匹配原文大小' },
                  { id: 'custom', label: '自定义大小' },
                ] as Array<{ id: FontSizeMode; label: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => void patchSettings({ fontSizeMode: opt.id })}
                  className={`flex-1 py-1.5 px-2.5 rounded-md border text-xs font-medium cursor-pointer transition ${
                    settings.fontSizeMode === opt.id
                      ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-sky-500 dark:bg-sky-950/60 dark:text-sky-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {settings.fontSizeMode === 'custom' && (
              <div className="space-y-1 pt-1">
                <div className="flex justify-between text-xs">
                  <span className="text-slate-500 dark:text-slate-400">自定义字号</span>
                  <span className="font-mono font-semibold text-blue-600 dark:text-sky-400">
                    {settings.customFontSizePx} px
                  </span>
                </div>
                <input
                  type="range"
                  min={12}
                  max={24}
                  step={1}
                  value={settings.customFontSizePx}
                  onChange={(e) =>
                    void patchSettings({ customFontSizePx: Number(e.target.value) })
                  }
                  className="w-full accent-blue-600 cursor-pointer"
                />
              </div>
            )}
          </div>

          {/* Font color */}
          <div className="space-y-2">
            <div className="text-xs font-medium text-slate-700 dark:text-slate-300">字体颜色</div>
            <div className="grid grid-cols-3 gap-1.5 text-xs">
              {(
                [
                  { id: 'match', label: '匹配原文' },
                  { id: 'muted', label: '柔和对照' },
                  { id: 'custom', label: '自定义色' },
                ] as Array<{ id: FontColorMode; label: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => void patchSettings({ fontColorMode: opt.id })}
                  className={`py-1.5 px-2 rounded-md border text-xs font-medium cursor-pointer transition ${
                    settings.fontColorMode === opt.id
                      ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-sky-500 dark:bg-sky-950/60 dark:text-sky-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {settings.fontColorMode === 'custom' && (
              <div className="flex items-center gap-2 pt-1 flex-wrap">
                <input
                  type="color"
                  value={settings.customFontColor}
                  onChange={(e) => void patchSettings({ customFontColor: e.target.value })}
                  className="w-7 h-7 rounded border border-slate-300 dark:border-slate-700 bg-transparent cursor-pointer"
                />
                {COLOR_PRESETS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => void patchSettings({ customFontColor: hex })}
                    title={hex}
                    style={{ backgroundColor: hex }}
                    className={`w-5 h-5 rounded-full border cursor-pointer ${
                      settings.customFontColor.toLowerCase() === hex.toLowerCase()
                        ? 'ring-2 ring-blue-500 ring-offset-1 dark:ring-offset-slate-900 border-white'
                        : 'border-slate-300 dark:border-slate-600'
                    }`}
                  />
                ))}
                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  {settings.customFontColor}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Live preview */}
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 space-y-1.5">
          <div className="text-[11px] text-slate-400">效果预览</div>
          <div className="text-[15px] text-slate-900 dark:text-slate-100 leading-relaxed">
            {!settings.replaceMode && (
              <div>The quick brown fox jumps over the lazy dog.</div>
            )}
            <div
              style={previewStyle}
              className={
                settings.replaceMode
                  ? ''
                  : 'mt-[1.4em] pl-2.5 border-l-2 border-current/30 leading-relaxed'
              }
            >
              敏捷的棕色狐狸跳过了懒狗。
              {settings.showEngineBadge && (
                <span className="ml-1.5 px-1 py-0 text-[10px] rounded border border-current/25 opacity-70">
                  {ENGINE_SHORT_LABELS[settings.engine]}
                </span>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* 3. 翻译行为、过滤与自动滚动调优 */}
      <section className="relative overflow-visible bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-2xs">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
          3. 翻译行为与自动滚动调优
        </h2>

        <div className="grid sm:grid-cols-2 gap-2.5">
          {(
            [
              {
                key: 'skipSimplifiedChinese',
                title: '不翻译中文(简体)',
                desc: '自动跳过简体中文内容',
              },
              {
                key: 'skipTraditionalChinese',
                title: '不翻译中文(繁体)',
                desc: '自动跳过繁体中文内容',
              },
              {
                key: 'filterUrls',
                title: '自动过滤 URL',
                desc: '剔除链接后再送入翻译，跳过纯链接',
              },
              {
                key: 'showEngineBadge',
                title: '显示翻译源',
                desc: '在译文末尾显示小号引擎角标 (Y/G/M)',
              },
              {
                key: 'hideInFullscreen',
                title: '全屏时不显示',
                desc: '视频/演示全屏状态下自动隐藏译文',
              },
              {
                key: 'replaceMode',
                title: '替换式翻译',
                desc: '隐藏原文仅展示译文（点击译文可切换对照）',
              },
              {
                key: 'compressCache',
                title: '压缩缓存',
                desc: '使用 Gzip 压缩本地长文本缓存，节省磁盘空间',
              },
              {
                key: 'crossEngineCache',
                title: '跨引擎共享缓存',
                desc: '切换引擎时复用同原文历史译文',
              },
              {
                key: 'clickToToggleCollapse',
                title: '点击译文收起/展开',
                desc: '点击译文区域可折叠或展开译文，关闭后方便直接划选复制',
              },
              {
                key: 'autoExpandXLongTweet',
                title: '自动展开X长推文',
                desc: 'X时间线长推文进入视口时自动点击“查看更多”原地展开并翻译（不触发跳页）',
              },
            ] as Array<{
              key: keyof ExtensionSettings;
              title: string;
              desc: string;
            }>
          ).map((item) => (
            <label
              key={item.key}
              className="flex items-center justify-between p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50"
            >
              <div className="pr-2">
                <div className="text-xs font-medium text-slate-800 dark:text-slate-100">
                  {item.title}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">{item.desc}</div>
              </div>
              <input
                type="checkbox"
                checked={Boolean(settings[item.key])}
                onChange={(e) => void patchSettings({ [item.key]: e.target.checked })}
                className="w-4 h-4 accent-blue-600 cursor-pointer shrink-0"
              />
            </label>
          ))}
        </div>

        <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="flex justify-between text-xs">
            <div className="inline-flex items-start gap-1">
              <span className="text-slate-700 dark:text-slate-300">
                视口停留触发延迟（快速滑过自动取消）
              </span>
              <InfoTip
                id="dwell-delay-tooltip"
                ariaLabel="视口停留触发延迟说明"
                title="关于视口停留触发延迟"
                items={[
                  '内容进入屏幕可视区域后，需停留达到设定时间才会触发翻译；快速划过离开视口时会自动取消，避免无意义请求。',
                  '数值越小（如 150ms）响应越灵敏，但高速刷信息流时请求更频繁；数值越大（如 500~600ms）越省流，可降低免费接口限流概率。',
                  '推荐保持默认 300ms，兼顾顺滑阅读与防限流。',
                ]}
              />
            </div>
            <span className="font-mono font-semibold text-blue-600 dark:text-sky-400">
              {settings.dwellDelayMs} ms
            </span>
          </div>
          <input
            type="range"
            min={150}
            max={600}
            step={50}
            value={settings.dwellDelayMs}
            onChange={(e) => void patchSettings({ dwellDelayMs: Number(e.target.value) })}
            className="w-full accent-blue-600 cursor-pointer"
          />
          <div className="flex justify-between text-[11px] text-slate-400">
            <span>150ms (灵敏)</span>
            <span>300ms (推荐)</span>
            <span>600ms (极省流)</span>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex justify-between text-xs">
            <div className="inline-flex items-start gap-1">
              <span className="text-slate-700 dark:text-slate-300">
                请求聚合等待窗口（每批最多 12 条 / 3000 字）
              </span>
              <InfoTip
                id="batch-window-tooltip"
                ariaLabel="请求聚合等待窗口说明"
                title="关于请求聚合等待窗口"
                items={[
                  '后台收到待翻译文本后会短暂等待设定时长，把同时进入视口的多条内容合并为一次请求发送（凑满 12 条或 3000 字会提前发出）。',
                  '数值越小（如 50~100ms）单条译文出现更快，但请求次数更多；数值越大（如 300~500ms）合并率更高，能明显减少请求频次、降低 429 限流风险。',
                  '推荐保持默认 200ms。',
                ]}
              />
            </div>
            <span className="font-mono font-semibold text-blue-600 dark:text-sky-400">
              {settings.batchWindowMs} ms
            </span>
          </div>
          <input
            type="range"
            min={50}
            max={600}
            step={50}
            value={settings.batchWindowMs}
            onChange={(e) => void patchSettings({ batchWindowMs: Number(e.target.value) })}
            className="w-full accent-blue-600 cursor-pointer"
          />
        </div>
      </section>

      {/* 4. 划词翻译与语音设置 */}
      <section className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-2xs">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            4. 划词翻译与语音设置
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            全网划词弹窗与免费美音朗读，修改后自动实时同步至所有打开的网页
          </p>
        </div>

        {/* 启用划词翻译总开关 */}
        <label className="flex items-center justify-between p-3 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50">
          <div className="pr-3">
            <div className="text-xs font-medium text-slate-800 dark:text-slate-100">
              启用划词翻译
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              开启后在任意网页划选文本将弹出翻译与朗读确认条；关闭后全网不再弹出，且不影响自动滚动双语翻译
            </div>
          </div>
          <input
            type="checkbox"
            checked={Boolean(settings.enableSelectionTranslate)}
            onChange={(e) =>
              void patchSettings(
                { enableSelectionTranslate: e.target.checked },
                e.target.checked ? '已启用划词翻译' : '已关闭划词翻译',
              )
            }
            className="w-4 h-4 accent-blue-600 cursor-pointer shrink-0"
          />
        </label>

        {/* Google TTS 语音引擎与试听测试 */}
        <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                语音朗读引擎：Google TTS（美音）
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                支持长句自动分段连播与多语种朗读；请求失败或超时时自动静默回退至浏览器本地语音
              </div>
            </div>

            {(() => {
              const isBusy = Boolean(
                ttsTest && (ttsTest.state === 'loading' || ttsTest.state === 'playing'),
              );
              return (
                <button
                  type="button"
                  onClick={() => void handleTestTts()}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium shrink-0 cursor-pointer transition ${
                    isBusy
                      ? 'bg-blue-600 text-white hover:bg-blue-700 dark:bg-sky-500 dark:text-slate-950'
                      : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  {isBusy ? '停止试听' : '试听语音'}
                </button>
              );
            })()}
          </div>

          {ttsTest &&
            (() => {
              const badge = formatTtsStatusBadge(ttsTest);
              return (
                <div
                  className={`text-[11px] font-medium ${
                    badge.tone === 'ok'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : badge.tone === 'warn'
                        ? 'text-amber-600 dark:text-amber-400'
                        : badge.tone === 'err'
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-blue-600 dark:text-sky-400'
                  }`}
                >
                  {badge.text}
                </div>
              );
            })()}
        </div>

        {/* 慢速朗读倍速 */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div>
            <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
              慢速朗读倍速
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              作用于划词弹窗中的慢速朗读按钮，方便听清长句连读
            </div>
          </div>

          <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5 gap-1">
            {TTS_SLOW_RATES.map((rate: TtsSlowRate) => {
              const active = settings.ttsSlowRate === rate;
              return (
                <button
                  key={rate}
                  type="button"
                  onClick={() =>
                    void patchSettings({ ttsSlowRate: rate }, `慢速朗读已设为 ${rate}x`)
                  }
                  className={`px-3 py-1 rounded-md text-xs font-mono font-medium transition cursor-pointer ${
                    active
                      ? 'bg-white text-blue-600 shadow-2xs dark:bg-slate-700 dark:text-sky-300'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  {rate}x
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* 5. 站点规则管理 */}
      <section className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-2xs">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
          5. 站点适配规则管理
        </h2>

        <div className="space-y-2">
          <div className="text-xs font-medium text-slate-600 dark:text-slate-300">内置高频站点</div>
          <div className="grid sm:grid-cols-2 gap-2">
            {BUILTIN_RULES.map((rule) => {
              const enabled = !settings.disabledBuiltinRules.includes(rule.id);
              return (
                <label
                  key={rule.id}
                  className="flex items-center justify-between p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50"
                >
                  <div className="min-w-0 pr-2">
                    <div className="text-xs font-medium text-slate-800 dark:text-slate-100">
                      {rule.name}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {rule.hosts.join(', ')}
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={enabled}
                    onChange={() => toggleBuiltinRule(rule.id)}
                    className="w-4 h-4 accent-blue-600 cursor-pointer"
                  />
                </label>
              );
            })}
          </div>
        </div>

        <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="text-xs font-medium text-slate-600 dark:text-slate-300">
            自定义站点规则
          </div>
          <form onSubmit={handleSaveCustomRule} className="grid sm:grid-cols-2 gap-2">
            <input
              type="text"
              placeholder="规则名称（如 Hacker News）"
              value={ruleName}
              onChange={(e) => setRuleName(e.target.value)}
              className="rounded-md border border-slate-300 dark:border-slate-700 dark:bg-slate-800 px-2.5 py-1.5 text-xs"
            />
            <input
              type="text"
              required
              placeholder="域名（如 news.ycombinator.com）"
              value={ruleHost}
              onChange={(e) => setRuleHost(e.target.value)}
              className="rounded-md border border-slate-300 dark:border-slate-700 dark:bg-slate-800 px-2.5 py-1.5 text-xs"
            />
            <div className="sm:col-span-2 space-y-1">
              <input
                type="text"
                required
                placeholder="正文 CSS 选择器（如 .commtext, .titleline > a）"
                value={ruleSelector}
                onChange={(e) => setRuleSelector(e.target.value)}
                className="w-full rounded-md border border-slate-300 dark:border-slate-700 dark:bg-slate-800 px-2.5 py-1.5 text-xs"
              />
              <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                用法：填写需要翻译的正文/评论元素 CSS 选择器，多个用英文逗号{' '}
                <code className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10.5px] text-slate-700 dark:text-slate-300">
                  ,
                </code>{' '}
                分隔（支持{' '}
                <code className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10.5px] text-slate-700 dark:text-slate-300">
                  .类名
                </code>
                、
                <code className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10.5px] text-slate-700 dark:text-slate-300">
                  #ID
                </code>
                、
                <code className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10.5px] text-slate-700 dark:text-slate-300">
                  [属性=&quot;值&quot;]
                </code>{' '}
                及后代/子代组合）。可在目标网页右键正文 →「检查」查看元素特征，例如{' '}
                <code className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10.5px] text-slate-700 dark:text-slate-300">
                  article p, .comment-body, [data-testid=&quot;post&quot;]
                </code>
                。
              </p>
            </div>
            <div className="sm:col-span-2 space-y-1">
              <input
                type="text"
                placeholder="排除 CSS 选择器（可选，逗号分隔）"
                value={ruleExclude}
                onChange={(e) => setRuleExclude(e.target.value)}
                className="w-full rounded-md border border-slate-300 dark:border-slate-700 dark:bg-slate-800 px-2.5 py-1.5 text-xs"
              />
              <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                用法：填写不想被翻译的区域或元素，多个用英文逗号{' '}
                <code className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10.5px] text-slate-700 dark:text-slate-300">
                  ,
                </code>{' '}
                分隔；匹配该选择器或其内部所有子元素都会被跳过。系统已默认排除{' '}
                <code className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10.5px] text-slate-700 dark:text-slate-300">
                  pre
                </code>
                、
                <code className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10.5px] text-slate-700 dark:text-slate-300">
                  code
                </code>{' '}
                和可编辑输入框，可按需补充如{' '}
                <code className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10.5px] text-slate-700 dark:text-slate-300">
                  nav, header, footer, .username, time
                </code>
                。
              </p>
            </div>
            <div className="sm:col-span-2 flex gap-2">
              <button
                type="submit"
                className="px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
              >
                {editingId ? '更新规则' : '添加规则'}
              </button>
              {editingId && (
                <button
                  type="button"
                  onClick={resetCustomForm}
                  className="px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  取消编辑
                </button>
              )}
            </div>
          </form>

          {settings.customRules.length > 0 && (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg mt-2">
              {settings.customRules.map((rule) => (
                <div key={rule.id} className="p-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-800 dark:text-slate-100">
                      {rule.name}{' '}
                      <span className="text-slate-400 dark:text-slate-500">({rule.host})</span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {rule.selector}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <input
                      type="checkbox"
                      checked={rule.enabled}
                      onChange={() => toggleCustomRule(rule.id)}
                      className="w-3.5 h-3.5 accent-blue-600 cursor-pointer"
                    />
                    <button
                      type="button"
                      onClick={() => startEditCustomRule(rule)}
                      className="text-blue-600 dark:text-sky-400 hover:underline cursor-pointer"
                    >
                      编辑
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteCustomRule(rule.id)}
                      className="text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                    >
                      删除
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* 6. 缓存管理 */}
      <section className="relative overflow-visible bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 flex flex-wrap items-center justify-between gap-4 shadow-2xs">
        <div>
          <div className="inline-flex items-start gap-1">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white leading-snug">
              6. IndexedDB 本地译文缓存
            </h2>
            <InfoTip
              id="cache-info-tooltip"
              ariaLabel="本地译文缓存说明"
              title="关于本地译文缓存"
              items={[
                '用于将已翻译过的原文与译文保存在本地硬盘（不常驻浏览器内存），刷新网页或切换频道时毫秒级命中，避免重复请求触发免费接口限流。',
                '存满 10,000 条上限后会自动按 LRU 机制覆盖最久未使用的旧记录，总占用仅约 1~3MB，平时无需手动清理。',
                '仅在希望强制重新翻译旧内容时，再点击右侧“清空缓存”。',
              ]}
            />
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            当前已缓存{' '}
            <span className="font-semibold text-slate-800 dark:text-slate-100">
              {cacheStats.count}
            </span>{' '}
            / 10,000 条（估算占用 {formatBytes(cacheStats.estimatedBytes)}）
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void refreshCacheStats()}
            className="px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            刷新统计
          </button>
          <button
            type="button"
            onClick={() => void handleClearCache()}
            className="px-3 py-1.5 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium cursor-pointer"
          >
            清空缓存
          </button>
        </div>
      </section>
    </div>
  );
}
