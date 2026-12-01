# Codex Commander Panel

> **Sidebar & Side-Pane Multi-Worker OpenAI Codex CLI Console for Antigravity** — Keep Gemini in charge of orchestration and UI/UX aesthetics while delegating backend engineering, parallel refactoring, and read-only reviews to your local Codex CLI (powered by your ChatGPT subscription).

[简体中文 README](./README.md)

---

## Highlights

- **Zero Extra API Cost**: Invokes your local `codex` CLI using your existing ChatGPT subscription (`Logged in using ChatGPT`).
- **Parallel Workers & Git Worktree Isolation**: Spawn multiple concurrent workers from the side pane with automatic `--worktree` isolation on Git repositories.
- **Detached Background Daemons**: Long-running jobs survive panel refreshes and MCP server reloads without interruption.
- **One-Click Read-Only Code Review**: Trigger `codex exec review` against uncommitted changes straight from the toolbar.
- **Artifact Preview & Gemini Handoff**:
  - Automatically discovers generated images and changed files with concurrency-limited thumbnail loading, accessible lightbox modal (`Tab` focus trap + `Esc` focus restoration), one-click copy into project, and native viewer launch.
  - One-click **Handoff to Gemini** posts worker summary, worktree path, and artifact paths back into the main conversation for review.
- **Built for Daily Long-Term Use**:
  - **Persistent Token Usage Ledger**: Tracks input, cached input, output, and turn counts across **Today / Last 7 Days / All-Time / Per-Model** — preserved even after workers are cleared or deleted.
  - **Automatic Log Rotation**: Caps individual `.log` files at 2 MiB (up to 2 rotated backups) with seamless tail reading across rotations.
  - **Automatic Retention Cleanup**: Keeps the most recent 20 finished sessions within 7 days while never touching running workers.
- **Bundled `codex-commander` Skill**: Includes `dispatch.mjs` with `--structured` JSON handoff reports and live sync to the side-pane UI.

---

## Architecture

```mermaid
flowchart LR
  User["User"] --> Gemini["Gemini Conversation (Commander / UI Aesthetics / Reviewer)"]
  User --> Panel["Antigravity Sidebar & Side-Pane UI (MCP App)"]
  Gemini -- "dispatch.mjs" --> Runner["codex-runner.mjs (State / Ledger / Security)"]
  Panel -- "MCP Tools (stdio JSON-RPC)" --> Server["server/index.mjs"]
  Server --> Runner
  Runner -- "detached daemon" --> Codex["Local Codex CLI (ChatGPT Subscription / --worktree)"]
  Codex -- "JSONL stream" --> Runner
  Panel -- "Handoff to Gemini" --> Gemini
```

---

## Quick Start (Zero Build Required)

The repository ships a pre-built `dist/app.html`, so you can run it immediately after cloning:

### 1. Prerequisites
- **Node.js** `>= 20.0.0`
- **OpenAI Codex CLI** installed and authenticated:
  ```bash
  codex login status
  # Expected: Logged in using ChatGPT
  ```

### 2. Clone into Antigravity's Plugins Directory

```bash
git clone https://github.com/beichenzhu834-lang/codex-commander-panel.git \
  ~/.gemini/config/plugins/codex-panel
```

### 3. Install Runtime Dependencies

```bash
cd ~/.gemini/config/plugins/codex-panel
npm ci --omit=dev
```

Reload MCP servers in Antigravity (or reopen the app), then open **Codex** from the side-pane `+` menu or left sidebar.

> To edit the frontend (`ui/app.ts`, `ui/styles.css`), install dev dependencies and rebuild:
> ```bash
> npm ci && npm run build
> ```

---

## CLI Orchestration (`codex-commander`)

Gemini (or your own scripts) can dispatch parallel workers that automatically appear in the side pane:

```bash
node ~/.gemini/config/plugins/codex-panel/skills/codex-commander/scripts/dispatch.mjs \
  --cwd "/path/to/your/project" \
  --title "Implement API endpoints and tests" \
  --model "gpt-6.2-sol" \
  --effort "high" \
  --worktree \
  --structured \
  --prompt "Your structured engineering prompt"
```

---

## Security & Cross-Platform Notes

- **Private State Directory**: Runtime state, rotated logs, and usage ledgers are stored under `${PLUGIN_DATA}` (`0700` dirs / `0600` files), separate from the plugin source tree.
- **Artifact Root Containment**: Preview and copy endpoints enforce canonical `realpath` containment inside each worker's `cwd`, `worktreePath`, or session `generated_images/<threadId>` directory and reject symlink escapes. Sidebar entrypoints strictly disallow `danger-full-access`.
- **Platform Support**: On **macOS**, large image thumbnails use `/usr/bin/sips`; on **Linux / Windows**, previews gracefully fall back to direct inline data URIs for images `<= 600 KiB`.

---

## Development & Testing

```bash
npm ci
npm run check   # Syntax check all server and CLI scripts
npm run build   # Bundle UI into dist/app.html
npm test        # Run isolated regression test suite
```

## License

[MIT](./LICENSE)
