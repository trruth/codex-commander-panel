import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import {
  authorizeWorkerArtifact,
  claimAutoHandoff,
  cleanupWorkerWorktree,
  clearFinishedWorkers,
  copyArtifactToWorkspace,
  deleteWorker,
  getCodexMeta,
  getGitDiffSummary,
  getImagePreviewDataUri,
  getUsageSummary,
  getWorker,
  getWorktreeStatus,
  listWorkers,
  normalizeSpeed,
  readWorkerLogTail,
  releaseAutoHandoff,
  renameWorker,
  resetUsageStats,
  savePrefs,
  spawnDetachedCodexJob,
  stopWorker,
  touchPanelPresence,
} from './codex-runner.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PLUGIN_ROOT = resolve(__dirname, '..');
const APP_URI = 'ui://codex-panel/app.html';
const DEFAULT_HTML_PATH = join(PLUGIN_ROOT, 'dist', 'app.html');

const SUPPORTED_MCP_VERSIONS = new Set([
  '2025-11-25',
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
]);
const DEFAULT_MCP_VERSION = '2025-11-25';

function loadAppHtml() {
  const htmlPath = process.env.CODEX_PANEL_APP_HTML || DEFAULT_HTML_PATH;
  if (existsSync(htmlPath)) {
    return readFileSync(htmlPath, 'utf8');
  }
  return `<!doctype html><html><body style="font-family:system-ui;padding:16px"><h3>Codex Panel UI 未构建</h3><p>未找到 ${htmlPath}</p></body></html>`;
}

let lastHintCwd = '';

function buildFullState(activeWorkerId = null, hintCwd = '') {
  const effectiveHintCwd = hintCwd || lastHintCwd;
  const workers = listWorkers();
  const meta = getCodexMeta({ workers });
  if (effectiveHintCwd && existsSync(effectiveHintCwd)) {
    if (!meta.workspaces.includes(effectiveHintCwd)) {
      meta.workspaces.unshift(effectiveHintCwd);
    }
    if (hintCwd) {
      meta.defaultCwd = effectiveHintCwd;
    }
  }
  const resolvedActiveId =
    activeWorkerId && workers.some((w) => w.id === activeWorkerId)
      ? activeWorkerId
      : workers[0]?.id || null;
  return {
    meta,
    workers,
    activeWorkerId: resolvedActiveId,
    usageSummary: getUsageSummary(),
    serverTime: new Date().toISOString(),
  };
}

function toWorkerSummary(w, flagKey = '_compacted') {
  return {
    id: w.id,
    title: w.title,
    mode: w.mode,
    source: w.source,
    cwd: w.cwd,
    useWorktree: Boolean(w.useWorktree),
    worktreePath: w.worktreePath || null,
    worktreeBranch: w.worktreeBranch || null,
    worktreeVerified: Boolean(w.worktreeVerified),
    worktreeManaged: Boolean(w.worktreeManaged),
    worktreeCleanedAt: w.worktreeCleanedAt || null,
    batchId: w.batchId || null,
    model: w.model,
    effort: w.effort,
    speed: w.speed,
    status: w.status,
    deliveryStatus: w.deliveryStatus || w.status,
    threadId: w.threadId,
    turnId: w.turnId || null,
    turnStartedAt: w.turnStartedAt || null,
    updatedAt: w.updatedAt,
    usage: w.usage || null,
    totalUsage: w.totalUsage || null,
    error: w.error || null,
    messages: [],
    events: [],
    changedFiles: [],
    artifacts: [],
    lastMessage: '',
    [flagKey]: true,
  };
}

/**
 * open_codex_panel 面向模型可见，仅返回轻量启动摘要（不含跨项目完整提示词/回复/产物路径），
 * 面板挂载后会自动通过 app-only 的 app_get_state 拉取完整详情；同时确保 activeWorkerId 始终保留。
 */
function compactStateForCallToolResult(state) {
  const activeId = state.activeWorkerId;
  const maxWorkers = 20;
  let selectedWorkers = state.workers.slice(0, maxWorkers);
  if (activeId && !selectedWorkers.some((w) => w.id === activeId)) {
    const active = state.workers.find((w) => w.id === activeId);
    if (active) {
      selectedWorkers = [active, ...selectedWorkers.slice(0, maxWorkers - 1)];
    }
  }
  return {
    ...state,
    workers: selectedWorkers.map((w) => toWorkerSummary(w, '_compacted')),
  };
}

/**
 * 面板轮询与写操作回包优化：仅对当前选中会话（activeWorkerId）返回全量消息/事件/产物，
 * 其余非活动会话仅返回轻量摘要，并兜底控制总字节数低于 750 KiB。
 */
function compactStateForPolling(state) {
  const activeId = state.activeWorkerId;
  let result = {
    ...state,
    workers: state.workers.map((w) => (w.id === activeId ? w : toWorkerSummary(w, '_summaryOnly'))),
  };
  const MAX_BYTES = 750 * 1024;
  if (Buffer.byteLength(JSON.stringify(result), 'utf8') <= MAX_BYTES) {
    return result;
  }
  const trimText = (text, maxChars) =>
    typeof text === 'string' && text.length > maxChars
      ? `${text.slice(0, maxChars)}\n\n…(已截断以控制回包体积)`
      : text;
  result = {
    ...result,
    workers: result.workers.map((w) =>
      w.id === activeId
        ? {
            ...w,
            messages: (w.messages || []).slice(-12).map((m) => ({
              ...m,
              text: trimText(m.text, 12000),
            })),
            events: (w.events || []).slice(-25),
            lastMessage: trimText(w.lastMessage, 6000),
          }
        : w
    ),
  };
  return result;
}

const TOOLS = [
  {
    name: 'open_codex_panel',
    title: 'Codex Commander',
    description:
      'Open or refresh the interactive Codex Commander side-pane / sidebar console showing active Codex workers, models, artifacts, code review, and live chat.',
    inputSchema: {
      type: 'object',
      properties: {
        workerId: { type: 'string', description: 'Optional worker ID to focus' },
        cwd: { type: 'string', description: 'Optional workspace path hint' },
      },
    },
    _meta: {
      ui: { resourceUri: APP_URI },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'Codex' },
          { type: 'global', title: 'Codex' },
        ],
      },
    },
  },
  {
    name: 'app_get_state',
    title: 'Get Codex Panel State',
    description: 'App-only tool: fetch Codex models, defaults, workspaces, artifacts, and worker states.',
    inputSchema: {
      type: 'object',
      properties: {
        activeWorkerId: { type: 'string' },
        includeLogFor: { type: 'string' },
        panelId: { type: 'string' },
        panelCwd: { type: 'string' },
        panelVisible: { type: 'boolean' },
        panelLastActiveAt: { type: 'number' },
        canMessageHost: { type: 'boolean' },
      },
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'app_start_worker',
    title: 'Start Codex Worker',
    description: 'App-only tool: launch a detached Codex CLI worker asynchronously.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        prompt: { type: 'string' },
        cwd: { type: 'string' },
        model: { type: 'string' },
        effort: { type: 'string' },
        speed: { type: 'string', enum: ['standard', 'priority', 'flex', 'fast'] },
        sandbox: { type: 'string', enum: ['read-only', 'workspace-write'] },
        useWorktree: { type: 'boolean' },
      },
      required: ['prompt'],
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'app_start_review',
    title: 'Start Codex Adversarial Review',
    description: 'App-only tool: run detached read-only `codex exec review` on uncommitted or branch changes.',
    inputSchema: {
      type: 'object',
      properties: {
        cwd: { type: 'string' },
        model: { type: 'string' },
        effort: { type: 'string' },
        speed: { type: 'string', enum: ['standard', 'priority', 'flex', 'fast'] },
        reviewTarget: { type: 'string', enum: ['uncommitted', 'base', 'commit', 'custom'] },
        baseBranch: { type: 'string' },
        commitSha: { type: 'string' },
        prompt: { type: 'string' },
      },
      required: ['cwd'],
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'app_send_reply',
    title: 'Reply to Codex Worker',
    description: 'App-only tool: send a follow-up prompt to an existing worker using detached codex exec resume.',
    inputSchema: {
      type: 'object',
      properties: {
        workerId: { type: 'string' },
        prompt: { type: 'string' },
        model: { type: 'string' },
        effort: { type: 'string' },
        speed: { type: 'string', enum: ['standard', 'priority', 'flex', 'fast'] },
      },
      required: ['workerId', 'prompt'],
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'app_stop_worker',
    title: 'Stop Codex Worker',
    description: 'App-only tool: stop a running Codex worker process.',
    inputSchema: {
      type: 'object',
      properties: { workerId: { type: 'string' } },
      required: ['workerId'],
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'app_rename_worker',
    title: 'Rename Codex Worker',
    description: 'App-only tool: update the display title of a worker.',
    inputSchema: {
      type: 'object',
      properties: { workerId: { type: 'string' }, title: { type: 'string' } },
      required: ['workerId', 'title'],
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'app_delete_worker',
    title: 'Delete Codex Worker',
    description: 'App-only tool: remove a worker card and its log.',
    inputSchema: {
      type: 'object',
      properties: { workerId: { type: 'string' } },
      required: ['workerId'],
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'app_clear_finished',
    title: 'Clear Finished Workers',
    description: 'App-only tool: remove all non-running workers.',
    inputSchema: { type: 'object', properties: {} },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'app_get_diff',
    title: 'Inspect Worker Git Diff',
    description: 'App-only tool: read git status, worktrees, and diff for a worker workspace or worktree.',
    inputSchema: {
      type: 'object',
      properties: { workerId: { type: 'string' } },
      required: ['workerId'],
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'app_get_artifact',
    title: 'Load Artifact Preview',
    description: 'App-only tool: read generated image thumbnail data URI.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        workerId: { type: 'string' },
      },
      required: ['path'],
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'app_copy_artifact',
    title: 'Save Artifact to Project',
    description: 'App-only tool: copy generated image artifact into the worker workspace directory.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        workerId: { type: 'string' },
      },
      required: ['path'],
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'app_authorize_file',
    title: 'Authorize Artifact Path for Native Open',
    description: 'App-only tool: validate that a file path belongs to an authorized worker root before opening natively.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        workerId: { type: 'string' },
      },
      required: ['path'],
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'app_save_prefs',
    title: 'Save Sidebar Preferences',
    description: 'App-only tool: persist user-selected default model, effort, speed, cwd, and auto-handoff mode from the sidebar.',
    inputSchema: {
      type: 'object',
      properties: {
        defaultModel: { type: 'string' },
        defaultEffort: { type: 'string' },
        defaultSpeed: { type: 'string', enum: ['standard', 'priority', 'flex', 'fast'] },
        defaultCwd: { type: 'string' },
        autoHandoff: { type: 'string', enum: ['cwd', 'all', 'sidebar', 'off'] },
      },
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'app_reset_usage',
    title: 'Reset Token Usage Stats',
    description: 'App-only tool: reset persistent Codex token usage statistics.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'app_claim_handoff',
    title: 'Claim Auto Handoff Slot',
    description: 'App-only tool: atomically claim auto-handoff delivery across panel instances to prevent duplicate notifications.',
    inputSchema: {
      type: 'object',
      properties: {
        workerId: { type: 'string' },
        turnKey: { type: 'string' },
        panelId: { type: 'string' },
        workerCwd: { type: 'string' },
        visible: { type: 'boolean' },
        lastActiveAt: { type: 'number' },
        force: { type: 'boolean' },
      },
      required: ['workerId', 'turnKey'],
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'app_release_handoff',
    title: 'Release Auto Handoff Slot',
    description: 'App-only tool: release a claimed handoff slot when sending fails.',
    inputSchema: {
      type: 'object',
      properties: {
        workerId: { type: 'string' },
        turnKey: { type: 'string' },
        panelId: { type: 'string' },
      },
      required: ['workerId', 'turnKey'],
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'app_get_worktree_status',
    title: 'Inspect Managed Worktree Status',
    description: 'App-only tool: check dirty files and unmerged commits in a managed worker worktree.',
    inputSchema: {
      type: 'object',
      properties: {
        workerId: { type: 'string' },
      },
      required: ['workerId'],
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'app_cleanup_worktree',
    title: 'Cleanup Managed Worktree',
    description: 'App-only tool: safely remove a plugin-managed worker worktree after review.',
    inputSchema: {
      type: 'object',
      properties: {
        workerId: { type: 'string' },
        force: { type: 'boolean' },
      },
      required: ['workerId'],
    },
    _meta: { ui: { visibility: ['app'] } },
  },
];

const KNOWN_TOOL_NAMES = new Set(TOOLS.map((t) => t.name));

function toolOk(text, structuredContent) {
  return {
    content: [{ type: 'text', text }],
    structuredContent,
  };
}

function toolErr(message) {
  return {
    isError: true,
    content: [{ type: 'text', text: message }],
  };
}

function expectOptionalString(args, field) {
  if (args[field] === undefined || args[field] === null) return undefined;
  if (typeof args[field] !== 'string') {
    throw new Error(`参数 ${field} 必须为字符串`);
  }
  return args[field];
}

function expectOptionalBoolean(args, field, fallback = false) {
  if (args[field] === undefined) return fallback;
  if (typeof args[field] !== 'boolean') {
    throw new Error(`参数 ${field} 必须为布尔值`);
  }
  return args[field];
}

function handleToolCall(name, rawArgs = {}) {
  const args = isPlainObject(rawArgs) ? rawArgs : {};
  try {
    if (name === 'open_codex_panel') {
      const hintCwd = (expectOptionalString(args, 'cwd') || '').trim();
      const workerId = expectOptionalString(args, 'workerId') || null;
      if (hintCwd && existsSync(hintCwd)) {
        lastHintCwd = hintCwd;
      }
      const state = buildFullState(workerId, hintCwd);
      const runningCount = state.workers.filter((w) => w.status === 'running').length;
      return toolOk(
        `Codex Commander 面板已就绪（当前 ${state.workers.length} 个会话，${runningCount} 个运行中）。`,
        compactStateForCallToolResult(state)
      );
    }

    if (name === 'app_get_state') {
      const activeWorkerId = expectOptionalString(args, 'activeWorkerId') || null;
      const includeLogFor = expectOptionalString(args, 'includeLogFor');
      const panelId = expectOptionalString(args, 'panelId');
      if (panelId) {
        touchPanelPresence({
          panelId,
          cwd: expectOptionalString(args, 'panelCwd') || '',
          visible: expectOptionalBoolean(args, 'panelVisible', false),
          lastActiveAt: typeof args.panelLastActiveAt === 'number' ? args.panelLastActiveAt : Date.now(),
          canMessageHost: expectOptionalBoolean(args, 'canMessageHost', false),
        });
      }
      const state = buildFullState(activeWorkerId);
      if (includeLogFor) {
        state.logTail = readWorkerLogTail(includeLogFor, 100);
      }
      return toolOk('ok', compactStateForPolling(state));
    }

    if (name === 'app_start_worker') {
      const prompt = expectOptionalString(args, 'prompt');
      if (!prompt || !prompt.trim()) {
        return toolErr('指令不能为空');
      }
      const requestedSandbox = expectOptionalString(args, 'sandbox') || 'workspace-write';
      if (requestedSandbox !== 'read-only' && requestedSandbox !== 'workspace-write') {
        return toolErr(`面板仅允许 read-only 或 workspace-write 沙盒模式（收到: ${requestedSandbox}）`);
      }
      const title = expectOptionalString(args, 'title');
      const useWorktree = expectOptionalBoolean(args, 'useWorktree', false);
      const worker = spawnDetachedCodexJob({
        title: title ? title.trim() : undefined,
        prompt,
        cwd: expectOptionalString(args, 'cwd'),
        model: expectOptionalString(args, 'model'),
        effort: expectOptionalString(args, 'effort'),
        speed: expectOptionalString(args, 'speed'),
        sandbox: requestedSandbox,
        useWorktree,
        source: 'sidebar',
      });
      return toolOk(`Started ${worker.id}`, {
        worker,
        state: buildFullState(worker.id),
      });
    }

    if (name === 'app_start_review') {
      const worker = spawnDetachedCodexJob({
        mode: 'review',
        cwd: expectOptionalString(args, 'cwd'),
        model: expectOptionalString(args, 'model'),
        effort: expectOptionalString(args, 'effort'),
        speed: expectOptionalString(args, 'speed'),
        reviewTarget: expectOptionalString(args, 'reviewTarget') || 'uncommitted',
        baseBranch: expectOptionalString(args, 'baseBranch') || '',
        commitSha: expectOptionalString(args, 'commitSha') || '',
        prompt: expectOptionalString(args, 'prompt') || '',
        source: 'sidebar',
      });
      return toolOk(`Started review ${worker.id}`, {
        worker,
        state: buildFullState(worker.id),
      });
    }

    if (name === 'app_send_reply') {
      const workerId = expectOptionalString(args, 'workerId');
      const prompt = expectOptionalString(args, 'prompt');
      if (!workerId || !prompt || !prompt.trim()) {
        return toolErr('缺少 workerId 或 prompt');
      }
      const worker = spawnDetachedCodexJob({
        workerId,
        prompt,
        model: expectOptionalString(args, 'model'),
        effort: expectOptionalString(args, 'effort'),
        speed: expectOptionalString(args, 'speed'),
        source: 'sidebar',
      });
      return toolOk(`Replied to ${worker.id}`, {
        worker,
        state: buildFullState(worker.id),
      });
    }

    if (name === 'app_stop_worker') {
      const res = stopWorker(String(args.workerId || ''));
      if (res.error) return toolErr(res.error);
      return toolOk(`Stopped ${args.workerId}`, { state: buildFullState(args.workerId) });
    }

    if (name === 'app_rename_worker') {
      const res = renameWorker(String(args.workerId || ''), args.title);
      if (res.error) return toolErr(res.error);
      return toolOk(`Renamed ${args.workerId}`, { state: buildFullState(args.workerId) });
    }

    if (name === 'app_delete_worker') {
      deleteWorker(String(args.workerId || ''));
      return toolOk(`Deleted ${args.workerId}`, { state: buildFullState(null) });
    }

    if (name === 'app_clear_finished') {
      const res = clearFinishedWorkers();
      return toolOk(`Cleared ${res.removed}`, {
        removed: res.removed,
        skippedProtected: res.skippedProtected || 0,
        state: compactStateForPolling(buildFullState(null)),
      });
    }

    if (name === 'app_get_diff') {
      const worker = getWorker(String(args.workerId || ''));
      if (!worker) return toolErr('Worker 不存在');
      const diffInfo = getGitDiffSummary(worker.cwd, worker);
      return toolOk('ok', { workerId: worker.id, diffInfo });
    }

    if (name === 'app_get_artifact') {
      const targetPath = String(args.path || '');
      if (!targetPath) return toolErr('缺少产物路径');
      const preview = getImagePreviewDataUri(
        targetPath,
        args.workerId ? String(args.workerId) : null
      );
      return toolOk('ok', { path: targetPath, ...preview });
    }

    if (name === 'app_copy_artifact') {
      const targetPath = String(args.path || '');
      if (!targetPath) return toolErr('缺少产物路径');
      const worker = args.workerId ? getWorker(String(args.workerId)) : null;
      if (args.workerId && !worker) return toolErr(`Worker 不存在: ${args.workerId}`);
      const saved = copyArtifactToWorkspace(targetPath, null, worker?.id || null);
      return toolOk(`Saved to ${saved.relPath}`, {
        ...saved,
        state: buildFullState(worker?.id || null),
      });
    }

    if (name === 'app_authorize_file') {
      const targetPath = String(args.path || '');
      if (!targetPath) return toolErr('缺少文件路径');
      const auth = authorizeWorkerArtifact(
        targetPath,
        args.workerId ? String(args.workerId) : null
      );
      return toolOk('ok', { path: auth.path, workerId: auth.worker.id });
    }

    if (name === 'app_save_prefs') {
      const patch = {};
      if (args.defaultModel) patch.defaultModel = String(args.defaultModel);
      if (args.defaultEffort) patch.defaultEffort = String(args.defaultEffort);
      if (args.defaultSpeed) patch.defaultSpeed = normalizeSpeed(args.defaultSpeed);
      if (args.defaultCwd) patch.defaultCwd = String(args.defaultCwd);
      if (
        args.autoHandoff === 'cwd' ||
        args.autoHandoff === 'all' ||
        args.autoHandoff === 'sidebar' ||
        args.autoHandoff === 'off'
      ) {
        patch.autoHandoff = args.autoHandoff;
      }
      const prefs = savePrefs(patch);
      return toolOk('ok', { prefs, state: buildFullState(null) });
    }

    if (name === 'app_reset_usage') {
      const usageSummary = resetUsageStats();
      return toolOk('Usage stats reset', {
        usageSummary,
        state: buildFullState(expectOptionalString(args, 'activeWorkerId') || null),
      });
    }

    if (name === 'app_claim_handoff') {
      const workerId = expectOptionalString(args, 'workerId');
      const turnKey = expectOptionalString(args, 'turnKey');
      if (!workerId || !turnKey) {
        return toolErr('缺少 workerId 或 turnKey');
      }
      const result = claimAutoHandoff({
        workerId,
        turnKey,
        panelId: expectOptionalString(args, 'panelId') || '',
        workerCwd: expectOptionalString(args, 'workerCwd') || '',
        visible: expectOptionalBoolean(args, 'visible', false),
        lastActiveAt: typeof args.lastActiveAt === 'number' ? args.lastActiveAt : Date.now(),
        force: expectOptionalBoolean(args, 'force', false),
      });
      return toolOk(result.claimed ? 'claimed' : result.reason || 'not_claimed', result);
    }

    if (name === 'app_release_handoff') {
      const workerId = expectOptionalString(args, 'workerId');
      const turnKey = expectOptionalString(args, 'turnKey');
      if (!workerId || !turnKey) {
        return toolErr('缺少 workerId 或 turnKey');
      }
      const result = releaseAutoHandoff({
        workerId,
        turnKey,
        panelId: expectOptionalString(args, 'panelId') || '',
      });
      return toolOk('ok', result);
    }

    if (name === 'app_get_worktree_status') {
      const worker = getWorker(String(args.workerId || ''));
      if (!worker) return toolErr('Worker 不存在');
      const status = getWorktreeStatus(worker);
      return toolOk('ok', { workerId: worker.id, worktreeStatus: status });
    }

    if (name === 'app_cleanup_worktree') {
      const workerId = expectOptionalString(args, 'workerId');
      if (!workerId) return toolErr('缺少 workerId');
      const force = expectOptionalBoolean(args, 'force', false);
      const result = cleanupWorkerWorktree(workerId, { force });
      if (!result.cleaned && !result.needsForce) {
        return toolErr(result.error || '回收 worktree 失败');
      }
      return toolOk(result.cleaned ? 'Worktree cleaned' : result.error || '需要确认强制回收', {
        ...result,
        state: compactStateForPolling(buildFullState(workerId)),
      });
    }

    return toolErr(`Unknown tool: ${name}`);
  } catch (err) {
    return toolErr(err?.message || String(err));
  }
}

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function isValidJsonRpcId(id) {
  return typeof id === 'string' || (typeof id === 'number' && Number.isFinite(id)) || id === null;
}

function handleMessage(msg) {
  if (!isPlainObject(msg)) {
    return {
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600, message: 'Invalid JSON-RPC request' },
    };
  }
  const hasId = Object.prototype.hasOwnProperty.call(msg, 'id') && msg.id !== undefined;
  if (!hasId) return null;

  const { id, method } = msg;
  const safeId = isValidJsonRpcId(id) ? id : null;
  const params = msg.params === undefined ? {} : msg.params;
  if (msg.jsonrpc !== '2.0' || !isValidJsonRpcId(id) || typeof method !== 'string' || !isPlainObject(params)) {
    return {
      jsonrpc: '2.0',
      id: safeId,
      error: { code: -32600, message: 'Invalid JSON-RPC request' },
    };
  }

  if (method === 'initialize') {
    const requested = String(params.protocolVersion || '').trim();
    const protocolVersion = SUPPORTED_MCP_VERSIONS.has(requested)
      ? requested
      : DEFAULT_MCP_VERSION;
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion,
        capabilities: {
          tools: {},
          resources: {},
        },
        serverInfo: {
          name: 'codex-panel',
          version: '1.2.0',
        },
      },
    };
  }

  if (method === 'ping') {
    return { jsonrpc: '2.0', id, result: {} };
  }

  if (method === 'tools/list') {
    return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
  }

  if (method === 'tools/call') {
    if (typeof params.name !== 'string' || !params.name) {
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32602, message: 'Invalid params: missing tool name' },
      };
    }
    if (!KNOWN_TOOL_NAMES.has(params.name)) {
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32602, message: `Unknown tool: ${params.name}` },
      };
    }
    if (params.arguments !== undefined && !isPlainObject(params.arguments)) {
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32602, message: 'Invalid params: arguments must be an object' },
      };
    }
    const result = handleToolCall(params.name, params.arguments || {});
    return { jsonrpc: '2.0', id, result };
  }

  if (method === 'resources/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        resources: [
          {
            uri: APP_URI,
            name: 'Codex Commander Panel',
            description: 'Interactive multi-worker Codex CLI console',
            mimeType: 'text/html;profile=mcp-app',
          },
        ],
      },
    };
  }

  if (method === 'resources/templates/list') {
    return { jsonrpc: '2.0', id, result: { resourceTemplates: [] } };
  }

  if (method === 'resources/read') {
    if (params.uri === APP_URI) {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          contents: [
            {
              uri: APP_URI,
              mimeType: 'text/html;profile=mcp-app',
              text: loadAppHtml(),
              _meta: {
                ui: {
                  prefersBorder: false,
                  permissions: { clipboardWrite: {} },
                },
              },
            },
          ],
        },
      };
    }
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32602, message: `Unknown resource: ${params.uri}` },
    };
  }

  if (method === 'prompts/list') {
    return { jsonrpc: '2.0', id, result: { prompts: [] } };
  }

  return {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  };
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    process.stdout.write(
      `${JSON.stringify({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: `Parse error: ${err.message}` },
      })}\n`
    );
    return;
  }
  try {
    const response = handleMessage(parsed);
    if (response) {
      process.stdout.write(`${JSON.stringify(response)}\n`);
    }
  } catch (err) {
    const id = isPlainObject(parsed) && parsed.id !== undefined ? parsed.id : null;
    if (id !== null) {
      process.stdout.write(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id,
          error: { code: -32603, message: err?.message || 'Internal error' },
        })}\n`
      );
    }
  }
});
