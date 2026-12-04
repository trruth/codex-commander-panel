# 更新日志 / Changelog

此处记录 **Codex Commander Panel** 各版本的重要变更。

All notable changes to **Codex Commander Panel** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.2.0] - 2026-12-04

### 简体中文

#### 核心架构与安全加固

- **受管 Git Worktree**按 Worker 确定化绑定目录和分支，归属依赖可验证记录。绑定目录丢失时，续跑和 Diff 返回错误。自动回收保护仍有关联 worktree 的会话，手动回收会提示未提交改动和未合并提交。
- **跨进程状态与日志**采用文件互斥锁和并发 Token 记账锁。POSIX 停止任务前核验进程身份，降低 PID 复用导致的误终止风险。日志尾读只返回实际读取的字节。
- **项目与文件访问边界**按规范化的 Git 项目根识别会话。`open_codex_panel` 返回轻量摘要，`app_authorize_file` 在原生打开文件前校验 Worker 归属和真实路径。
- **MCP 与交付状态**默认协商 `2025-11-25`，未知工具调用返回 JSON-RPC `-32602`。`dispatch.mjs --batch` 支持并行派发分组，`deliveryStatus` 区分成功、部分交付、阻塞和自检失败。

#### Codex 风格界面与交互

- **中性灰底与 Codex 宝蓝**搭配平铺的助手回复和浅灰圆角用户气泡。悬浮调优卡提供 24px 胶囊思考强度滑块，Fast 档显示 `1.5×` 与动态星光。滑块就地更新并保留焦点。
- **底部聊天框**保护中文输入法拼字，圆形 `↑` 按钮随可提交状态更新。点击外部关闭浮层，悬浮 Toast 提供反馈，布局在 390px 和 300px 断点分级调整。
- **Token 用量**支持今日、近 7 天和累计切换，显示缓存输入、新输入、输出与推理构成、近 7 天柱状趋势及按模型用量占比。
- **可读性与动效**修复 SVG 图标按钮提示消失问题，支持 `prefers-reduced-motion`。默认浅色主题的 5 组文本配色达到 4.5:1 AA 文本对比度阈值。[WCAG 2.2 文本对比度](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)

#### 验证与升级

- `npm run build && npm run check && npm test` 通过。12 项 P0/P1/P2 回归覆盖并行 worktree、Worker 锁与重复续跑保护、并发 Token 记账、日志尾读、文件授权、MCP 和构建产物。
- 将现有插件目录更新至 `v1.2.0`，在 macOS/Linux 运行 `npm ci --omit=dev`，在 Windows PowerShell 运行 `npm.cmd ci --omit=dev`。保留 `${PLUGIN_DATA}`，刷新或重启 Antigravity 的 MCP 服务。若旧会话的 worktree 已丢失，恢复原目录或新建 Worker。

### English

#### Core reliability and security

- **Managed Git worktrees** bind each worker to a directory and branch based on verifiable records. Resume and Diff return an error when the bound directory is missing. Automatic retention protects sessions with attached worktrees, and manual cleanup flags uncommitted changes and unmerged commits.
- **Cross-process state and logs** use file locks for worker updates and concurrent token accounting. POSIX process identity checks reduce the risk of stopping a reused PID. Log tails return the bytes actually read.
- **Project and file boundaries** match sessions by normalized Git project root. `open_codex_panel` returns compact summaries. Before opening a file in the native viewer, `app_authorize_file` checks worker ownership and the canonical path.
- **MCP and delivery status** default to protocol version `2025-11-25` and return JSON-RPC `-32602` for unknown tools. `dispatch.mjs --batch` groups parallel dispatches, and `deliveryStatus` distinguishes success, partial delivery, a blocker, and failed checks.

#### Codex-native UI and UX

- **Neutral grays and Codex blue** pair flat assistant messages with rounded light-gray user bubbles. A floating tuning card adds a 24px capsule slider for reasoning effort, with a `1.5×` Fast label and animated starlight. Updates preserve slider focus.
- **The chat composer** keeps the input mounted during Chinese IME composition. The circular `↑` button reflects whether the prompt can be sent. Popovers close on outside click, feedback appears in floating toasts, and the sidebar adapts at 390px and 300px.
- **Token usage** switches between Today, Last 7 Days, and All-Time. The dashboard shows cached and uncached input, output, and reasoning, plus a seven-day bar chart and per-model usage share.
- **Readability and motion** restores SVG icon button tooltips and honors `prefers-reduced-motion`. Five text color pairs in the default light theme meet the 4.5:1 AA text contrast threshold. [WCAG 2.2 text contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)

#### Verification and upgrade

- `npm run build && npm run check && npm test` passed. Twelve P0/P1/P2 regressions cover parallel worktrees, worker locking and duplicate resumes, concurrent token accounting, log tail reads, file authorization, the MCP protocol, and the built panel.
- Update the existing plugin directory to `v1.2.0`. Run `npm ci --omit=dev` on macOS/Linux, or `npm.cmd ci --omit=dev` in Windows PowerShell. Keep `${PLUGIN_DATA}` and reload or restart Antigravity's MCP service. If a legacy session's worktree is missing, restore its original directory or start a new worker.

## [1.1.2] - 2026-12-03

### Added
- **Global Codex defaults** for model, reasoning effort, and Standard, Fast, or Flex response speed. The panel inherits `service_tier` from Codex configuration until a speed is saved.
- **Response speed in quick settings** with a toolbar label and service-tier forwarding for new sessions, replies, read-only reviews, and `dispatch.mjs --speed`. Fast and Flex availability depends on the selected model and account.
- **Windows PowerShell installation** in the Chinese and English READMEs.

### Fixed
- **Windows process and path handling** with native Codex executable discovery, support for the npm launcher, process-tree cleanup on stop, and recognition of drive and network paths.
- **Image previews on Windows and Linux** with inline fallback for raster images up to 1.2 MiB when `sips` is unavailable.

## [1.1.1] - 2026-12-03

### Fixed
- **Conversation scrolling during execution**: Keeps the scroll container and unchanged messages mounted during polling by updating individual regions. Preserves the scroll position while readers browse older messages.
- **Duplicate automatic handoffs across panels**: Uses atomic server-side claims to allow one automatic report per worker turn. Panel heartbeats prioritize visible or recently active conversations for the workspace.

### Added
- **Hover tooltips**: Shows Chinese descriptions for icons and action buttons after about 180 ms, with tooltips positioned inside the viewport.

## [1.1.0] - 2026-12-03

### Added
- **Auto-Handoff to Gemini (`autoHandoff`)**: Automatically notifies the Antigravity main conversation via `app.sendMessage` when a Codex worker transitions from `running` to `done` or `error`, with per-turn deduplication and a persistent mode toggle (`cwd` default for current workspace only / `all` / `sidebar` / `off`).
- **Live Progress & Unread Completion Indicators**: Animated top progress bar, running worker pill, per-tab spinners with live elapsed timers, unread completion badges (`✓` / `!`), live execution activity card, and completion banners.
- **Structured Report Card & One-Click Fix**: Visualizes `--structured` JSON handoff reports (`summary`, `commandsRun`, clickable `modifiedFiles`, `blockers`) and offers a one-click fix action when checks fail.
- **Execution Timeline & Collapsible Long Prompts**: Collapses lengthy Gemini dispatch prompts by default with expand/collapse controls and adds an expandable step-by-step execution timeline.
- **Syntax-Highlighted Diff & Batch Handoff**: Colorized `+` / `-` / `@@` Git diff viewer, two-step accidental-close confirmation for active/unreviewed tabs, and a batch "Handoff All" button when multiple workers finish.

### Changed
- **Full UI Refresh**: Streamlined header chrome by moving model, effort, workspace, worktree, and auto-handoff controls into a compact bottom composer toolbar; replaced text button walls with unified linear SVG icons and neutral metadata badges.
- **Faster Idle Polling & Markdown Upgrades**: Reduced idle polling interval from `6s` to `2.5s`, added auto-resizing composer input, and extended Markdown rendering with tables, ordered lists, horizontal rules, and safe links.
- **Updated `codex-commander` Skill Guidelines**: Enforced `IsDaemon: false` + `NotificationTimeoutSeconds` on background dispatch and automatic takeover once parallel workers finish.

## [1.0.0] - 2026-12-01

### Added
- **Antigravity Side-Pane & Sidebar Console**: Interactive MCP App UI (`dist/app.html`, zero-build ready) for invoking and monitoring local OpenAI Codex CLI directly inside Antigravity.
- **Zero Extra API Cost**: Automatically detects and reuses your local `codex` CLI login session (`Logged in using ChatGPT`), reading `~/.codex/models_cache.json` and `~/.codex/config.toml`.
- **Multi-Worker Parallel Execution & Worktree Isolation**: Spawn multiple independent Codex workers in parallel with automatic `--worktree` isolation and detached background daemon persistence (`server/worker-daemon.mjs`).
- **One-Click Read-Only Adversarial Review**: Trigger `codex exec --sandbox read-only review --uncommitted` directly from the panel toolbar.
- **Artifact Preview & One-Click Gemini Handoff**: Collect generated images and modified files with strict path-boundary enforcement, lightbox preview, and one-click handoff back to the Gemini main conversation.
- **Persistent Token Usage Ledger**: Track input, cached input, output tokens, cache hit rate, and turns across Today / Last 7 Days / All-Time / By Model — preserved even after clearing old sessions.
- **Built-in `codex-commander` Skill**: Bundled `dispatch.mjs` orchestration script with `--structured` JSON handoff reports and live sync to the side panel.
- **Operations Hygiene**: Automatic log rotation (2 MiB cap, 2 archives), automatic cleanup of stale completed sessions, and isolated regression test suite (`npm test`).
