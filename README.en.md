# Codex Commander Panel

> **Sidebar & Side-Pane Multi-Worker OpenAI Codex CLI Console for Antigravity** — Keep Gemini in charge of orchestration and UI/UX aesthetics while delegating backend engineering, parallel refactoring, and read-only reviews to your local Codex CLI (powered by your ChatGPT subscription).

[简体中文 README](./README.md)

---

## Highlights

- **Zero Extra API Cost**: Invokes your local `codex` CLI using your existing ChatGPT subscription (`Logged in using ChatGPT`).
- **Parallel workers and managed worktrees**: Open concurrent workers from the side pane. When isolation is enabled, the panel creates and binds a separate Git worktree for each worker.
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

## What's new in v1.2.0

### Core reliability and security

- **Deterministic worktree ownership** records the managed directory and branch for new sessions and uses verifiable records for older sessions. If a bound directory disappears, resume and Diff return an error. Automatic retention protects sessions with managed worktrees, and manual cleanup flags uncommitted changes or new commits.
- **Cross-process reliability** uses file locks for worker state and token ledger writes. On POSIX systems, the panel checks process identity before stopping a task to reduce the risk of terminating a reused PID. Log tails use the number of bytes actually read.
- **Project and file boundaries** match sessions by normalized Git project root. `open_codex_panel` returns compact summaries, and the panel fetches the active session's details on demand. `app_authorize_file` checks a file's ownership and allowed roots before the native viewer opens it.
- **MCP and delivery status** use protocol version `2025-11-25` by default and return JSON-RPC `-32602` for unknown tools. `--batch` groups parallel dispatches, and `deliveryStatus` reports success, partial delivery, a blocker, or failed checks.

### Codex-native UI and UX

- **Neutral grays and Codex blue** pair flat assistant messages with rounded, light-gray user bubbles. The floating tuning card uses a 24px blue capsule slider with a `1.5×` Fast label and animated starlight. Slider updates preserve focus.
- **Stable chat composer** keeps the input mounted during IME composition, including Chinese input. The circular `↑` button reflects whether the prompt can be sent. Popovers close on outside click, feedback appears in floating toasts, and the layout adapts at 300px and 390px.
- **Token usage dashboard** switches between Today, Last 7 Days, and All-Time. It charts cached and uncached input, output, and reasoning, along with a seven-day trend and per-model usage share.
- **Readability and motion** restores tooltips over SVG icon buttons and honors `prefers-reduced-motion`. Five text color pairs in the default light theme meet the 4.5:1 AA text contrast threshold. [WCAG 2.2 text contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)

[Read the bilingual changelog](./CHANGELOG.md)

---

## Architecture

```mermaid
flowchart LR
  User["User"] --> Gemini["Gemini Conversation (Commander / UI Aesthetics / Reviewer)"]
  User --> Panel["Antigravity Sidebar & Side-Pane UI (MCP App)"]
  Gemini -- "dispatch.mjs" --> Runner["codex-runner.mjs (State / Ledger / Security)"]
  Panel -- "MCP Tools (stdio JSON-RPC)" --> Server["server/index.mjs"]
  Server --> Runner
  Runner -- "detached daemon / managed worktree" --> Codex["Local Codex CLI (ChatGPT subscription)"]
  Codex -- "JSONL stream" --> Runner
  Panel -- "Handoff to Gemini" --> Gemini
```

---

## Quick Start (Zero Build Required)

The repository ships a pre-built `dist/app.html`, so you can run it immediately after cloning:

### 1. Prerequisites
- **Node.js** `>= 20.0.0`
- **Git**
- **OpenAI Codex CLI** installed and authenticated:
  ```bash
  codex login status
  # Expected: Logged in using ChatGPT
  ```

### 2. Clone into Antigravity's Plugins Directory

**macOS / Linux (Terminal)**

```bash
git clone https://github.com/trruth/codex-commander-panel.git \
  ~/.gemini/config/plugins/codex-panel
cd ~/.gemini/config/plugins/codex-panel
npm ci --omit=dev
```

**Windows (PowerShell)**

```powershell
$pluginDir = Join-Path $env:USERPROFILE '.gemini\config\plugins\codex-panel'
git clone https://github.com/trruth/codex-commander-panel.git $pluginDir
Set-Location -LiteralPath $pluginDir
npm.cmd ci --omit=dev
```

Reload MCP servers in Antigravity (or reopen the app), then open **Codex** from the side-pane `+` menu or left sidebar.

Use the gear button to save the default model, reasoning effort, and response speed. The panel reads `service_tier` from `~/.codex/config.toml` until you save a speed preference. Fast and Flex availability depends on the model and account.

> To edit the frontend (`ui/app.ts`, `ui/styles.css`), install dev dependencies and rebuild:
> ```bash
> npm ci && npm run build
> ```

### 3. Upgrade an existing installation

Update the plugin directory to `v1.2.0`, rerun the runtime dependency command for your platform, and reload or restart Antigravity's MCP server. Keep the existing `${PLUGIN_DATA}` directory. If a legacy session's worktree is missing, restore that directory or start a new worker.

---

## CLI Orchestration (`codex-commander`)

Gemini (or your own scripts) can dispatch parallel workers that automatically appear in the side pane:

```bash
node ~/.gemini/config/plugins/codex-panel/skills/codex-commander/scripts/dispatch.mjs \
  --cwd "/path/to/your/project" \
  --title "Implement API endpoints and tests" \
  --model "gpt-6.2-sol" \
  --effort "high" \
  --speed "standard" \
  --batch "example-batch" \
  --worktree \
  --structured \
  --prompt "Your structured engineering prompt"
```

Use the same `--batch` value for workers dispatched together. Read the script's `deliveryStatus` field to check the result.

---

## Security & Cross-Platform Notes

- **Private State Directory**: Runtime state, rotated logs, and usage ledgers are stored under `${PLUGIN_DATA}` (`0700` dirs / `0600` files), separate from the plugin source tree.
- **Artifact root containment** applies to previewing, copying, and opening files in the native viewer. The server checks each file's canonical path and worker association and rejects symlink escapes. Sidebar entrypoints disallow `danger-full-access`.
- **Image previews** use `/usr/bin/sips` for thumbnails on macOS. Without `sips`, the panel previews raster images up to 1.2 MiB inline. Larger images can open in the system viewer.
- **Launching Codex on Windows** works with the official npm `codex.cmd` and native `codex.exe`. For a custom installation, set `CODEX_BIN` to the full path of the native `codex.exe`.

---

## Development & Testing

```bash
npm ci
npm run build && npm run check && npm test
```

The 12 P0/P1/P2 regressions cover parallel worktree ownership and cleanup, duplicate resume protection, concurrent token accounting, log tail reads, file authorization, the MCP protocol, version consistency, and the built panel.

## License

[MIT](./LICENSE)
