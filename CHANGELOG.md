# Changelog

All notable changes to **Codex Commander Panel** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
