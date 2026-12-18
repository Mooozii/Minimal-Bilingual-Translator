# 项目交接文档 (HANDOFF)

> **项目名称**：简译 · 网页自动双语翻译 (`minimal-bilingual-translator`)  
> **当前版本**：`v1.0.0`  
> **本地路径**：`E:\ag-projects\Manifest`（原路径 `e:\Antigravity Project\Manifest` 已迁移至此）  
> **GitHub 仓库**：https://github.com/Mooozii/Minimal-Bilingual-Translator  
> **最近更新日期**：2026-12-18

---

## 1. 目前的开发进度

### 总体状态
核心功能、3 引擎无感降级、8 大主流站点适配、排版与 URL 过滤优化、设置/弹窗 UI 完善、中英文 README 编写、扩展打包以及 GitHub 初始推送 **均已完成**，最新一次全量类型检查与生产构建均通过：

- `tsc --noEmit`：0 报错
- `wxt zip` / `wxt build`：构建成功，产物位于 `.output/chrome-mv3/`（总大小约 `362.85 kB`，其中 `content-scripts/content.js` 约 `39.59 kB`）与 `.output/minimal-bilingual-translator-1.0.0-chrome.zip`（约 `113.88 kB`）
- Content Script 静态审计（检查 `react-dom|__REACT|tailwindcss|createRoot`）：0 匹配
- Git 状态：已初始化 `main` 分支，推送至 `origin`，最新提交 `cfa940f`（`docs: move quick install section to end of README`），已打并推送标签 `v1.0.0`（初始提交 `99f3c37`）

### 已完成功能里程碑
1. **基础架构与核心翻译链路**：WXT (MV3) + TypeScript + Vite，Popup / Options 使用 React 19 + Tailwind CSS v4，Content Script 纯原生 TS + DOM。
2. **三引擎免 Key 容错与性能优化**：
   - **有道翻译 (`youdao`)**：设为默认主力引擎，免 Key 逆向签名（纯 TS MD5 + Web Crypto AES-128-CBC），使用 `\n\n|||\n\n` 批处理分隔符避免数字分隔符被破坏。
   - **Google 翻译 (`google`)**：三通道容错链（`translate.googleapis.com gtx` -> `clients5.google.com dict-chrome-ex` -> `translate.google.com/m`），单通道失败短时冷却。
   - **微软翻译 (`microsoft`)**：优先 Edge JWT 直连（内存 + `browser.storage.session` 双缓存，距 `exp` 过期 60 秒或遇 `401` 自动刷新，扩展启动/打开设置页静默预热），支持原生 JSON 数组批量翻译；遇 404 时内部降级至缓存 Bing Web Translator 并冷却 5 分钟。
   - 已彻底移除百度翻译及其相关权限与 DNR 规则，并在 `storage.ts` 中对旧配置做了无痛自动迁移（`baidu` -> `youdao`）。
3. **后台调度与本地缓存**：
   - 200ms 聚合窗口（每批最多 12 条 / 3000 字）+ 60 秒引擎冷却 + 静默降级链（默认 `['youdao', 'google', 'microsoft']`）。
   - IndexedDB 本地译文缓存（`mt_translation_cache`，10,000 条 LRU 自动淘汰，支持可选 Gzip 压缩与跨引擎共享缓存）。
4. **排版、交互与智能过滤**：
   - 换行符归一化与段落空行严格对齐原文（`alignParagraphNewlines`），读取原文计算样式对齐 `--mt-line-height`，原文与译文间保留 1 行空行间距。
   - 字体大小（匹配原文 / 12–24px 自定义）与字体颜色（匹配原文 / 柔和对照 / 自定义色）、替换式翻译、全屏自动隐藏、引擎角标 (`Y`/`G`/`M`) 开关、点击译文收起/展开开关（默认关闭，防止划选复制误触）。
   - 简/繁体中文独立跳过开关；升级两级 TLD 裸域名 URL 识别 + DOM `a[href]` 感知 + `XURLnX` 占位符保护，跳过纯链接且绝不翻译链接路径英文。
   - Popup 与 Options 均支持浅色 / 深色 / 跟随系统主题切换；Options 第 3 节滑块与第 5 节缓存卡片右上角已配备小号 `!` 悬浮说明气泡；第 4 节自定义站点规则输入框下方已添加 CSS 选择器用法说明。
5. **8 大内置站点适配及专项修复**：
   - **X / Twitter**：同时兼容旧版（`[data-testid="tweetText"]`、`[data-testid="tweet-text-show-more-link"]`）与新版 Vite + Tailwind + XDS 前端（`<article>` + `div[lang][dir="auto"]` + 原地 `<button>Show more / 显示更多 / 查看更多</button>`）；支持 `WeakMap` 原文快照变更检测、长推文安全原地自动展开（防跳页）及展开后立即重译。
   - **Discord**：SPA 频道切换保活 `spaWatcher` + 交错重扫（`150/550/1400ms`），解决切频道后译文消失且不再翻译的问题。
   - **Instagram / TikTok / Facebook**：`observeRoots: ['body']` 捕获 React Portal 弹窗与评论抽屉；在 `instagram.ts` 与 `facebook.ts` 将裸 `[role="button"]` 替换为叶子按钮排除选择器，解决外层评论行容器被误排除的问题；在 `controller.ts` 中加入叶子优先包裹过滤与纯排除子元素跳过逻辑。
   - **Reddit / YouTube / GitHub** 及通用网页一键“翻译当前页”。
6. **文档与发布准备**：
   - 完成中英文 `README.md`（开头包含个人自用免责声明，末尾按成品包快速安装步骤编写）与 `.gitignore`，并已推送至 GitHub。

---

## 2. 已确定的技术方案与设计边界

### 严格设计边界（不可违背）
- **定位**：纯个人自用、100% 免费免 Key、低内存占用的网页自动滚动原位双语对照（及可选替换式）翻译扩展。
- **严格禁止加入**：划词/双击查词、生词本/闪卡、悬停翻译、PDF/EPUB/字幕/输入框翻译、API Key 配置页、付费/中转服务器、账号登录/云同步/遥测埋点、页面悬浮球。
- **内容脚本隔离约束**：`src/content/*` 必须保持 **100% 原生 TypeScript + 原生 DOM + `.mt-*` CSS**，严禁向 `content.js` 打包进 React 或 Tailwind。
- **防内存泄漏约束**：虚拟滚动站点 DOM 节点追踪必须只使用 `WeakMap` / `WeakSet`（`translatedSnapshots`、`nodeRecords`、`expandedShowMoreButtons`、`showMoreTimers`），禁止对 DOM 节点持有长生命周期强引用。

### 关键技术决策
| 模块 | 已确定方案 |
| :--- | :--- |
| **扩展构建框架** | WXT (`wxt/browser` API) + Manifest V3 + Vite 8 + TypeScript 5.7 |
| **请求头伪装** | Manifest V3 `declarativeNetRequest` 静态规则（`public/dnr-rules.json`，5 条 `modifyHeaders` 规则覆盖 Google `/m`、Edge `/translate/auth`、Bing `/ttranslatev3`、有道 `/webtranslate/key` 与 `/webtranslate`） |
| **视口触发与批处理** | `IntersectionObserver`（`threshold: 0.01`, `rootMargin: '80px 0px'`）+ 停留防抖（150–600ms，默认 300ms）+ 后台桶聚合（50–600ms，默认 200ms，每批上限 12 条 / 3000 字） |
| **DOM 写入优化** | 统一通过 `rafQueue.ts` 的 `requestAnimationFrame` 批处理写入；通过 `data-mt-own="1"` 严格隔离扩展自注入节点，防止 `MutationObserver` 死循环 |
| **Meta / 新版 X 适配策略** | 统一观察 `body`（捕获 React Portal 评论弹窗与 SPA `<main>` 替换）；使用 `:not(:has(...))` 区分叶子 UI 按钮与包裹整条评论的 `div[role="button"]`；使用 `isWrapperForMatchingDescendants` + `isOnlyWrappingExcludedContent` + `display: contents` 跳过保证精确命中正文叶节点 |
| **本地开发与构建环境** | Windows PowerShell 5.1：Node.js 位于 `C:\Program Files\nodejs\`，执行命令需前置 `$env:PATH = "C:\Program Files\nodejs;$env:PATH"`，调用 `npm.cmd` / `npx.cmd`，语句分隔使用 `;` 并检查 `$LASTEXITCODE`（不支持 `&&`/`||`） |

---

## 3. 修改过的核心文件

### 工程配置与文档
- `wxt.config.ts`：MV3 权限（`storage`, `declarativeNetRequest`, `activeTab`）、8 个翻译接口 `host_permissions`、DNR 规则注册及图标配置。
- `package.json`：脚本包含 `dev`、`build`、`zip`、`typecheck`、`postinstall`。
- `public/dnr-rules.json`：5 条 `modifyHeaders` 规则（ID `1..5`）。
- `README.md`：中英文说明（含开头个人自用免责声明与末尾成品包 4 步快速安装指南）。
- `.gitignore`：忽略 `node_modules/`、`.output/`、`.wxt/`、`*.zip` 等产物。

### 翻译引擎 (`src/engines/`)
- `src/engines/youdao.ts`：有道免 Key 引擎（主力，MD5 + AES-128-CBC）。
- `src/engines/google.ts`：Google 三通道容错引擎（`gtx` / `clients5` / `mobile` + 通道级冷却）。
- `src/engines/microsoft.ts`：微软 Edge JWT 缓存直连 + Bing 内部兜底引擎。
- `src/engines/index.ts`、`src/engines/batchSplitter.ts`、`src/engines/errors.ts`、`src/engines/md5.ts`：引擎分发、`\n\n|||\n\n` 批拆分、错误分类与纯 TS MD5。

### 后台服务 (`src/background/`)
- `src/background/index.ts`：消息路由（翻译、连通性测试、缓存统计/清理、冷却重置、引擎预热）。
- `src/background/scheduler.ts`：请求聚合批处理、缓存查询/写入、降级链执行、段落换行对齐。
- `src/background/cache.ts`：IndexedDB `mt_translation_cache` 存储、10,000 条 LRU 淘汰、可选 Gzip 压缩。
- `src/background/cooldown.ts`：60 秒引擎冷却状态管理。

### 内容脚本 (`src/content/`)
- `src/content/controller.ts`：核心滚动翻译控制器（`IntersectionObserver`、`MutationObserver`、`WeakMap` 原文快照变更重译、安全选择器封装、包裹容器/纯排除节点/空图标过滤、新旧 X 长推文原地展开与重检）。
- `src/content/filter.ts`：结构化文本提取、两级 TLD 裸域名 URL 正则、DOM `a[href]` 链接感知、`XURLnX` 占位符保护与还原、简/繁中文与目标语种过滤。
- `src/content/injector.ts`：译文 DOM 注入、`getComputedStyle` 行高对齐、替换式模式与折叠交互、实时样式同步。
- `src/content/styles.css`：`.mt-*` 译文样式（原文与译文 1 行空行间隔、默认 `cursor: text`、全屏隐藏、替换模式样式）。
- `src/content/spa.ts`、`src/content/rafQueue.ts`、`src/content/index.ts`：SPA 路由监听与定时健康检查、rAF 写队列、内容脚本入口。

### 站点规则 (`src/rules/`)
- `src/rules/index.ts`：注册 8 个内置站点规则（`BUILTIN_RULES`）及自定义站点规则匹配。
- `src/rules/x.ts`：X / Twitter 规则（同时覆盖旧版与新版 Vite/XDS 前端）。
- `src/rules/instagram.ts`：Instagram 规则（含评论弹窗/列表选择器与叶子按钮排除规则）。
- `src/rules/facebook.ts`：Facebook 规则（含评论弹窗/帖子选择器与叶子按钮排除规则）。
- `src/rules/tiktok.ts`：TikTok 规则（文案、简介与评论区）。
- `src/rules/discord.ts`、`src/rules/reddit.ts`、`src/rules/youtube.ts`、`src/rules/github.ts`、`src/rules/generic.ts`。

### 共享层与扩展 UI (`src/shared/`, `src/entrypoints/`)
- `src/shared/types.ts`、`src/shared/constants.ts`、`src/shared/storage.ts`、`src/shared/format.ts`、`src/shared/messages.ts`、`src/shared/hash.ts`、`src/shared/theme.ts`。
- `src/entrypoints/options/App.tsx`：完整设置页（3 引擎排序与连通性测试、外观样式预览、行为/过滤与滑块 `InfoTip` 气泡、8 大内置站点开关与带用法提示的自定义 CSS 规则管理、IndexedDB 缓存统计与清空）。
- `src/entrypoints/popup/App.tsx`：极简弹窗（引擎切换、目标语言、站点模式、替换模式、一键翻译/清除当前页、主题切换与设置入口）。

---

## 4. 未解决的问题与待验证项

1. **GitHub `v1.0.0` Release 压缩包尚未上传**：
   - 仅推送了代码（`main`）与标签（`v1.0.0`），本机未安装 `gh` CLI，因此 GitHub Releases 页面尚未创建 `v1.0.0` Release 条目并上传 `.output/minimal-bilingual-translator-1.0.0-chrome.zip`。目前 `README.md` 中的下载链接指向 `Releases` 页面，需发布后才能直接下载成品包。
2. **新版 X（Vite/XDS）长推文自动展开尚未经过真实浏览器回归确认**：
   - `x.ts` 正文选择器（`article div[lang][dir="auto"]`）已按用户实测 DOM 适配；但当时用户提供的测试页是已展开的推文详情页，**新版 X 首页时间线上的长推文“显示更多 / Show more”按钮** 是基于 `<article>` 内 `<button>` 文本精确匹配实现的，仍需在真实新版 X 时间线验证是否完全命中（如按钮实际为非 `<button>` 元素或带额外图标/空格文本，需根据实测节点微调）。
3. **Instagram / TikTok / Facebook 评论区最新修复尚未收到真实浏览器全量回归反馈**：
   - `instagram.ts` 与 `facebook.ts` 的叶子 `[role="button"]` 排除修复及 `controller.ts` 包裹逻辑加固已通过脚本断言测试，但在 Meta 实网 A/B DOM 变体（如 Reels 评论抽屉、二级回复展开）下仍需真实浏览器抽检确认无漏翻或误翻 UI 标签。
4. **工作区迁移后的本地联动路径**：
   - 项目目录已从 `e:\Antigravity Project\Manifest` 移至 `E:\ag-projects\Manifest`，需在 Chrome/Edge 扩展管理页重新指向新目录的 `.output\chrome-mv3`（或从 GitHub Release 解压目录加载），同时建议在 IDE 中重新打开 `E:\ag-projects\Manifest` 作为当前工作区。
5. **仓库尚无开源协议文件 (`LICENSE`)**：
   - 当前 GitHub 仓库未包含 `LICENSE`（若希望他人可自由使用/二次构建，建议按需补充 MIT License）。

---

## 5. 下一步要做的具体任务

1. **【高优先级】发布 GitHub `v1.0.0` Release 并上传成品包**
   - 打开 https://github.com/Mooozii/Minimal-Bilingual-Translator/releases/new?tag=v1.0.0
   - 填写 Release 标题 `v1.0.0` 与简短中英文更新说明，上传 `E:\ag-projects\Manifest\.output\minimal-bilingual-translator-1.0.0-chrome.zip` 并点击 **Publish release**。
2. **【高优先级】在 Chrome / Edge 中重新加载新路径扩展并做真机回归测试**
   - 加载 `E:\ag-projects\Manifest\.output\chrome-mv3`（或先在 `E:\ag-projects\Manifest` 执行 `npm.cmd run build` 确认最新产物）。
   - **新版 X (`x.com`) 回归**：
     - 首页时间线与帖子详情页推文是否正常自动滚动翻译；
     - 首页长推文进入视口时“显示更多 / Show more”是否自动原地展开且不跳页、展开后译文是否自动重译完整；
     - 如有未命中的按钮或误翻元素，在 DevTools Inspect 抓取该节点外层 HTML 微调 `src/rules/x.ts` 与 `src/content/controller.ts`。
   - **Instagram / TikTok / Facebook 评论区回归**：
     - 重点验证 Instagram 帖子弹窗评论区、Reels 评论抽屉及二级回复；顺带抽检 TikTok 侧边评论抽屉与 Facebook 帖子评论弹窗。
   - **基础回归**：验证 Discord 切频道、Options 3 引擎连通性测试、URL 过滤与暗黑模式。
3. **【可选收尾】同步更新与仓库规范化**
   - 如决定公开分发，补充 `LICENSE`（如 MIT），并决定是否把 `HANDOFF.md` 加入 `.gitignore`（或保留在仓库中供后续协作/跨会话接力）。
   - 后续如调整代码，每次修改后按惯例执行 `npm.cmd run typecheck`、`npm.cmd run zip`、审计 `.output\chrome-mv3\content-scripts\content.js` 无 React/Tailwind，并递增 `package.json` 与 `wxt.config.ts` 的 `version` 后发布新版本 tag/Release。
