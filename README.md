# 简译 · 网页自动双语翻译 (Minimal Bilingual Translator)

[中文说明](#中文说明) | [English](#english)

---

## 中文说明

> **声明：本项目为个人自用，报 Bug 和要求添加功能均随缘更新，不保证维护频率与响应时间，感谢理解。**

一款 **100% 免费、免 API Key、极简低占用** 的 Chrome / Edge Manifest V3 网页自动滚动双语翻译扩展。专注于**自动滚动原位双语对照翻译**（支持可选替换式翻译），拒绝多余功能膨胀，页面内容脚本采用纯原生 TypeScript + DOM 与 `WeakMap`/`WeakSet` 管理，不向网页注入 React/Tailwind，不上传任何用户数据。

### 核心特性

- **完全免费免 Key · 三引擎无感降级**
  - 内置 **有道翻译（默认主力）**、**Google 翻译（三通道容错）**、**微软翻译（Edge Token 缓存直连）**。
  - 支持自定义降级优先级；遇到 `429` 限流、超时或异常时自动静默切换下一引擎，并触发 60 秒冷却。
- **自动滚动按需翻译 · 省流防限流**
  - 基于 `IntersectionObserver` 的视口停留触发（默认 300ms，快速划过自动取消），不扫描整页隐藏内容。
  - 后台请求聚合批处理（默认 200ms 窗口，每批最多 12 条 / 3000 字），大幅减少请求频次。
  - 内置 **IndexedDB 本地译文缓存**（10,000 条 LRU 自动淘汰，支持 Gzip 压缩与跨引擎共享缓存），刷新或切换频道时毫秒级命中。
- **开箱即用的 8 大主流站点适配 + 自定义规则**
  - 内置规则：**X / Twitter**（兼容旧版与新版 Vite/XDS 前端，支持长推文安全原地自动展开与展开后同步重译）、**Discord**（支持 SPA 频道切换自动恢复）、**Reddit**、**YouTube**（评论与视频简介）、**GitHub**（Issues / PR / Discussions）、**Instagram**（信息流、帖子、Reels 与评论区）、**TikTok**（文案、简介与评论区）、**Facebook**（帖子与评论区）。
  - 任意其他网页支持通过弹窗点击“翻译当前页”即时触发，也可在设置页添加自定义站点 CSS 规则。
- **高可读性排版与智能过滤**
  - 自动对齐原文行高与段落空行，原文与译文间隔清晰；支持匹配原文大小/颜色、柔和对照或自定义字号颜色。
  - 支持不翻译简体/繁体中文、自动过滤完整与裸域名 URL（保护链接路径不被误译，纯链接自动跳过）、跳过短词表、替换式翻译、全屏自动隐藏、点击译文收起/展开开关、引擎小角标 (`Y`/`G`/`M`) 开关。
  - 弹窗与设置页均支持 浅色 / 深色 / 跟随系统 主题切换。
- **克制边界与零隐私收集**
  - 仅做网页原位双语对照 / 替换式翻译；不包含划词查词、悬浮球、生词本、PDF/字幕翻译、账号同步或遥测统计。

### 技术栈与项目结构

- **框架**：WXT (Manifest V3) + TypeScript + Vite
- **UI（仅 Popup & Options）**：React 19 + Tailwind CSS v4
- **Content Script**：100% 原生 TypeScript + 原生 DOM + `.mt-*` CSS（`WeakMap`/`WeakSet` 防虚拟滚动内存泄漏）

```text
src/
├── background/   # 后台批处理调度、IndexedDB LRU 缓存、引擎冷却
├── content/      # 原生滚动监听控制器、URL/语言过滤器、译文注入与排版样式
├── engines/      # 免 Key 翻译引擎（有道 / Google 多通道 / 微软 Edge）
├── entrypoints/  # WXT 入口（background / content / popup / options）
├── rules/        # 8 大内置站点规则与通用网页提取规则
└── shared/       # 类型定义、默认配置、存储迁移、排版归一化工具
```

### 快速安装（推荐直接下载成品包）

1. 前往本仓库右侧 [Releases](https://github.com/Mooozii/Minimal-Bilingual-Translator/releases) 页面，下载最新版本的 `minimal-bilingual-translator-1.0.0-chrome.zip`（无需下载 `Source code`）。
2. 将压缩包解压到一个固定文件夹（之后不要删除该文件夹）。
3. 打开 Chrome `chrome://extensions` 或 Edge `edge://extensions`，开启右上角 **开发者模式**。
4. 点击 **加载已解压的扩展程序**，选择刚才解压出来的文件夹即可使用。

> 提示：安装或更新扩展后，刷新已打开的网页即可生效；如需从源码自行构建，可运行 `npm install && npm run build` 后加载 `.output/chrome-mv3` 文件夹。

---

## English

> **Disclaimer: This project is built for personal use. Bug reports and feature requests are handled casually as time permits, with no guarantee of maintenance frequency or response time. Thank you for understanding.**

A **100% free, keyless, lightweight, low-memory** Chrome / Edge Manifest V3 browser extension for automatic scroll-triggered in-context bilingual translation (with optional replace mode). The content script is written in 100% vanilla TypeScript + native DOM using `WeakMap`/`WeakSet`—zero React/Tailwind injected into web pages, zero API keys, and zero telemetry.

### Key Features

- **100% Free & Keyless with Silent Multi-Engine Fallback**
  - Built-in engines: **Youdao Translate (default primary)**, **Google Translate (3-channel fallback chain)**, and **Microsoft Translate (cached Edge JWT direct connection)**.
  - Configurable fallback priority with automatic silent failover and 60-second cooldown on `429` rate limits, timeouts, or errors.
- **Scroll-Triggered On-Demand Translation**
  - `IntersectionObserver` viewport dwell trigger (default `300ms`; cancels automatically if scrolled past quickly).
  - Background request batching (default `200ms` window, up to 12 items / 3,000 chars per batch) to minimize network traffic and avoid rate limits.
  - **Local IndexedDB translation cache** (10,000-entry LRU eviction, optional Gzip compression, optional cross-engine cache sharing) for instant hits on reloads and channel switches.
- **8 Built-in Site Adapters + Custom CSS Rules**
  - Built-in support for **X / Twitter** (both legacy and new Vite/XDS frontend, including safe in-place long-tweet auto-expand & re-translation), **Discord** (SPA channel switching), **Reddit**, **YouTube** (comments & descriptions), **GitHub** (Issues / PRs / Discussions), **Instagram** (feed, posts, Reels & comments), **TikTok** (captions, bios & comments), and **Facebook** (posts & comments).
  - Generic page translation via one-click **"Translate Current Page"** in the popup, plus custom per-site CSS rules in Options.
- **Clean Typography & Smart Filtering**
  - Matches source line-height and paragraph spacing; supports source-matched, muted, or custom font size & color.
  - Configurable Simplified/Traditional Chinese skipping, full & bare-domain URL filtering (`XURL` placeholder protection + skipping URL-only posts), custom skip-word list, replace mode (click to toggle original), hide-in-fullscreen, optional click-to-collapse, optional engine badge (`Y`/`G`/`M`), and Light / Dark / System UI theme.
- **Focused Scope & Privacy First**
  - Strictly focused on in-context bilingual / replace translation—no selection popups, floating balls, flashcards, PDF/subtitle translation, accounts, cloud sync, or analytics.

### Tech Stack & Layout

- **Framework**: WXT (Manifest V3) + TypeScript + Vite
- **UI (Popup & Options only)**: React 19 + Tailwind CSS v4
- **Content Script**: 100% vanilla TypeScript + native DOM + `.mt-*` CSS (`WeakMap`/`WeakSet` tracking to avoid memory leaks on virtual-scroll sites)

```text
src/
├── background/   # Batch scheduler, IndexedDB LRU cache, engine cooldowns
├── content/      # Vanilla scroll controller, URL/language filters, DOM injector & CSS
├── engines/      # Keyless engines (Youdao / Google multi-channel / Microsoft Edge)
├── entrypoints/  # WXT entrypoints (background / content / popup / options)
├── rules/        # 8 built-in site rules + generic page extractor
└── shared/       # Types, defaults, storage migration, paragraph formatting utils
```

### Quick Install (Prebuilt Package Recommended)

1. Go to the [Releases](https://github.com/Mooozii/Minimal-Bilingual-Translator/releases) page on the right side of this repository and download the latest `minimal-bilingual-translator-1.0.0-chrome.zip` (no need to download `Source code`).
2. Extract the archive into a permanent folder (do not delete this folder afterward).
3. Open `chrome://extensions` in Chrome or `edge://extensions` in Edge, and enable **Developer mode** in the top-right corner.
4. Click **Load unpacked** and select the extracted folder to start using it.

> Tip: Refresh any already-open tabs after installing or updating the extension. If you prefer building from source, run `npm install && npm run build` and load the `.output/chrome-mv3` folder.
