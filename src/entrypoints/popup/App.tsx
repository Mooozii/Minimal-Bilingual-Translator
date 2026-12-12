import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { ENGINE_LABELS, TARGET_LANGUAGES } from '../../shared/constants';
import { sendTabMessage, type PageStateResponse } from '../../shared/messages';
import { getSettings, saveSettings } from '../../shared/storage';
import { applyUiTheme } from '../../shared/theme';
import type {
  EngineId,
  ExtensionSettings,
  SiteMode,
  TargetLang,
  UiTheme,
} from '../../shared/types';

const ENGINES: EngineId[] = ['youdao', 'google', 'microsoft'];

const SITE_MODES: Array<{ id: SiteMode; label: string }> = [
  { id: 'auto', label: '自动滚动' },
  { id: 'manual', label: '手动点译' },
  { id: 'disabled', label: '禁用本站' },
];

const NEXT_THEME: Record<UiTheme, UiTheme> = {
  system: 'dark',
  dark: 'light',
  light: 'system',
};

const THEME_TITLE: Record<UiTheme, string> = {
  system: '外观：跟随系统（点击切换深色）',
  dark: '外观：深色模式（点击切换浅色）',
  light: '外观：浅色模式（点击跟随系统）',
};

export default function App() {
  const [settings, setSettings] = useState<ExtensionSettings | null>(null);
  const [tabId, setTabId] = useState<number | null>(null);
  const [hostname, setHostname] = useState<string>('');
  const [isWebTab, setIsWebTab] = useState(false);
  const [pageState, setPageState] = useState<PageStateResponse | null>(null);
  const [statusTip, setStatusTip] = useState<string>('');

  useEffect(() => {
    void (async () => {
      const s = await getSettings();
      setSettings(s);

      const [activeTab] = await browser.tabs.query({ active: true, currentWindow: true });
      if (activeTab?.id && activeTab.url && /^https?:\/\//i.test(activeTab.url)) {
        setTabId(activeTab.id);
        setIsWebTab(true);
        try {
          setHostname(new URL(activeTab.url).hostname.toLowerCase());
        } catch {
          setHostname('');
        }
        const ps = await sendTabMessage<PageStateResponse>(activeTab.id, {
          type: 'GET_PAGE_STATE',
        });
        if (ps) setPageState(ps);
      }
    })();
  }, []);

  useEffect(() => {
    if (!settings) return;
    return applyUiTheme(settings.uiTheme);
  }, [settings?.uiTheme]);

  async function refreshPageState(id: number): Promise<void> {
    const ps = await sendTabMessage<PageStateResponse>(id, { type: 'GET_PAGE_STATE' });
    if (ps) setPageState(ps);
  }

  async function updateAndApply(partial: Partial<ExtensionSettings>): Promise<void> {
    const next = await saveSettings(partial);
    setSettings(next);
    if (tabId !== null) {
      await sendTabMessage(tabId, { type: 'APPLY_SETTINGS' });
      await refreshPageState(tabId);
    }
  }

  async function handleSiteModeChange(mode: SiteMode): Promise<void> {
    if (!settings || !hostname) return;
    await updateAndApply({
      siteModes: {
        ...settings.siteModes,
        [hostname]: mode,
      },
    });
    setStatusTip(`已设为「${SITE_MODES.find((m) => m.id === mode)?.label}」`);
  }

  async function handleTranslatePage(): Promise<void> {
    if (tabId === null) return;
    await sendTabMessage(tabId, { type: 'TRANSLATE_PAGE' });
    setStatusTip('已开始按视口翻译当前页');
    setTimeout(() => {
      void refreshPageState(tabId);
    }, 300);
  }

  async function handleClearPage(): Promise<void> {
    if (tabId === null) return;
    await sendTabMessage(tabId, { type: 'CLEAR_PAGE' });
    setStatusTip('已清除当前页译文');
    await refreshPageState(tabId);
  }

  if (!settings) {
    return (
      <div className="w-80 p-4 text-xs text-slate-500 dark:text-slate-400">加载中...</div>
    );
  }

  const currentSiteMode: SiteMode =
    (hostname && settings.siteModes[hostname]) ||
    pageState?.effectiveMode ||
    (pageState?.matchedRuleName ? settings.defaultMode : 'manual');

  return (
    <div className="w-80 p-3.5 bg-slate-50 text-slate-800 dark:bg-slate-900 dark:text-slate-100 space-y-3 text-sm">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2.5">
        <div className="min-w-0">
          <div className="font-semibold text-slate-900 dark:text-slate-100 leading-tight">
            简译 · 双语滚动翻译
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
            {hostname || '非网页标签页'}
            {pageState?.matchedRuleName ? ` · 规则: ${pageState.matchedRuleName}` : ''}
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => void updateAndApply({ uiTheme: NEXT_THEME[settings.uiTheme] })}
            title={THEME_TITLE[settings.uiTheme]}
            className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
          >
            {settings.uiTheme === 'dark' ? (
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
              </svg>
            ) : settings.uiTheme === 'light' ? (
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="5" />
                <path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42" />
              </svg>
            ) : (
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="2" y="3" width="20" height="14" rx="2" />
                <path d="M8 21h8M12 17v4" />
              </svg>
            )}
          </button>
          <button
            type="button"
            onClick={() => void browser.runtime.openOptionsPage()}
            title="打开设置"
            className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
          >
            <svg
              className="w-4 h-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
          </button>
        </div>
      </div>

      {/* Engine selector (2x2) */}
      <div className="space-y-1">
        <div className="text-xs font-medium text-slate-600 dark:text-slate-300">
          默认翻译引擎（免 Key）
        </div>
        <div className="grid grid-cols-3 gap-1 bg-slate-200/70 dark:bg-slate-800 p-1 rounded-lg">
          {ENGINES.map((id) => {
            const active = settings.engine === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => void updateAndApply({ engine: id })}
                className={`py-1.5 px-1 text-[11px] rounded-md font-medium transition cursor-pointer ${
                  active
                    ? 'bg-white text-blue-600 shadow-xs dark:bg-slate-700 dark:text-sky-400'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                }`}
              >
                {ENGINE_LABELS[id]}
              </button>
            );
          })}
        </div>
      </div>

      {/* Target language */}
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor="target-lang"
          className="text-xs font-medium text-slate-600 dark:text-slate-300 shrink-0"
        >
          目标语言
        </label>
        <select
          id="target-lang"
          value={settings.targetLang}
          onChange={(e) => void updateAndApply({ targetLang: e.target.value as TargetLang })}
          className="w-44 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-500"
        >
          {TARGET_LANGUAGES.map((lang) => (
            <option key={lang.code} value={lang.code}>
              {lang.label}
            </option>
          ))}
        </select>
      </div>

      {/* Site mode */}
      <div className="space-y-1">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
            当前站点模式
          </span>
          {pageState && (
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              已译 {pageState.translatedCount} 条
            </span>
          )}
        </div>
        <div className="grid grid-cols-3 gap-1 bg-slate-200/70 dark:bg-slate-800 p-1 rounded-lg">
          {SITE_MODES.map((m) => {
            const active = currentSiteMode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                disabled={!isWebTab}
                onClick={() => void handleSiteModeChange(m.id)}
                className={`py-1.5 px-1 text-xs rounded-md font-medium transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                  active
                    ? 'bg-white text-blue-600 shadow-xs dark:bg-slate-700 dark:text-sky-400'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                }`}
              >
                {m.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Quick toggle row: Replace mode */}
      <label className="flex items-center justify-between py-0.5 cursor-pointer">
        <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
          替换式翻译（隐藏原文）
        </span>
        <input
          type="checkbox"
          checked={settings.replaceMode}
          onChange={(e) => void updateAndApply({ replaceMode: e.target.checked })}
          className="w-4 h-4 accent-blue-600 cursor-pointer"
        />
      </label>

      {/* Quick actions */}
      <div className="grid grid-cols-2 gap-2 pt-0.5">
        <button
          type="button"
          disabled={!isWebTab || currentSiteMode === 'disabled'}
          onClick={() => void handleTranslatePage()}
          className="py-2 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 dark:disabled:bg-slate-700 text-white text-xs font-medium transition cursor-pointer disabled:cursor-not-allowed"
        >
          翻译当前页
        </button>
        <button
          type="button"
          disabled={!isWebTab}
          onClick={() => void handleClearPage()}
          className="py-2 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 disabled:opacity-40 text-slate-700 text-xs font-medium transition cursor-pointer disabled:cursor-not-allowed"
        >
          清除当前页译文
        </button>
      </div>

      {statusTip && (
        <div className="text-[11px] text-center text-blue-600 dark:text-sky-400">{statusTip}</div>
      )}
    </div>
  );
}
