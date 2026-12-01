# Changelog

All notable changes to **Codex Commander Panel** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
