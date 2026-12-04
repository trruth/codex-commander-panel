import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  appendFileSync,
  chmodSync,
  closeSync,
  copyFileSync,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export const PLUGIN_ROOT = resolve(__dirname, '..');

function resolveDefaultDataDir() {
  const envDir = process.env.CODEX_PANEL_DATA_DIR;
  if (envDir && !envDir.includes('${')) {
    return resolve(envDir);
  }
  const antigravityPluginData = join(homedir(), '.gemini', 'antigravity', 'plugin_data');
  if (existsSync(antigravityPluginData)) {
    return join(antigravityPluginData, 'codex-panel');
  }
  return join(PLUGIN_ROOT, 'data');
}

export const DATA_DIR = resolveDefaultDataDir();
export const WORKERS_DIR = join(DATA_DIR, 'workers');
export const JOBS_DIR = join(DATA_DIR, 'jobs');
export const THUMBS_DIR = join(DATA_DIR, 'thumbs');
export const HANDOFFS_DIR = join(DATA_DIR, 'handoffs');
export const PANELS_DIR = join(DATA_DIR, 'panels');
export const LOCKS_DIR = join(DATA_DIR, 'locks');
export const WORKTREES_DIR = join(DATA_DIR, 'worktrees');
export const PREFS_FILE = join(DATA_DIR, 'prefs.json');
export const USAGE_STATS_FILE = join(DATA_DIR, 'usage-stats.json');
export const DEFAULT_RETENTION_MAX_FINISHED = 20;
export const DEFAULT_RETENTION_MAX_AGE_DAYS = 7;
export const DEFAULT_REPORT_SCHEMA = join(
  PLUGIN_ROOT,
  'skills',
  'codex-commander',
  'scripts',
  'report-schema.json'
);

const DEFAULT_SCRATCH_DIR = join(homedir(), '.gemini', 'antigravity', 'scratch');
const IS_WIN = process.platform === 'win32';
const WINDOWS_SYSTEM_DIR = IS_WIN ? join(process.env.SystemRoot || 'C:\\Windows', 'System32') : '';
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg']);
const ALLOWED_SANDBOXES = new Set(['read-only', 'workspace-write', 'danger-full-access']);
const SIDEBAR_ALLOWED_SANDBOXES = new Set(['read-only', 'workspace-write']);
const ALLOWED_SPEEDS = new Set(['standard', 'priority', 'flex']);
const MAX_STDERR_BUF_CHARS = 16 * 1024;
export const DEFAULT_MAX_LOG_BYTES = 2 * 1024 * 1024;
export const DEFAULT_MAX_LOG_BACKUPS = 2;

export function normalizeSpeed(value) {
  const v = String(value || '').trim().toLowerCase();
  if (v === 'fast' || v === 'priority' || v === '1.5x') return 'priority';
  return 'standard';
}

function tightenMode(targetPath, mode) {
  try {
    const st = lstatSync(targetPath);
    if (st.isSymbolicLink()) return;
    if ((st.mode & 0o777) !== mode) {
      chmodSync(targetPath, mode);
    }
  } catch {
    // ignore permission errors
  }
}

function ensureDirs() {
  for (const dir of [
    DATA_DIR,
    WORKERS_DIR,
    JOBS_DIR,
    THUMBS_DIR,
    HANDOFFS_DIR,
    PANELS_DIR,
    LOCKS_DIR,
    WORKTREES_DIR,
  ]) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    tightenMode(dir, 0o700);
  }
  const legacyPrefs = join(PLUGIN_ROOT, 'data', 'prefs.json');
  if (!existsSync(PREFS_FILE) && existsSync(legacyPrefs) && resolve(legacyPrefs) !== resolve(PREFS_FILE)) {
    try {
      writeFileSync(PREFS_FILE, readFileSync(legacyPrefs, 'utf8'), { encoding: 'utf8', mode: 0o600 });
    } catch {
      // ignore migration failure
    }
  }
  if (existsSync(PREFS_FILE)) {
    tightenMode(PREFS_FILE, 0o600);
  }
  if (existsSync(USAGE_STATS_FILE)) {
    tightenMode(USAGE_STATS_FILE, 0o600);
  }
}

let cachedWinCodexBin = undefined;

function resolveWindowsCodexPath(candidate) {
  if (!candidate || !isAbsolute(candidate) || !existsSync(candidate)) return '';
  const extension = extname(candidate).toLowerCase();
  if (extension === '.exe') return candidate;
  if (extension !== '.cmd' && extension !== '.bat') return '';
  const binDir = dirname(candidate);
  const modulesDir = basename(binDir).toLowerCase() === '.bin'
    ? dirname(binDir)
    : join(binDir, 'node_modules');
  const launcher = join(modulesDir, '@openai', 'codex', 'bin', 'codex.js');
  return existsSync(launcher) ? launcher : '';
}

export function resolveCodexBin() {
  if (IS_WIN) {
    const appData = process.env.APPDATA || '';
    const localAppData = process.env.LOCALAPPDATA || '';
    const candidates = [process.env.CODEX_BIN];
    if (appData) {
      candidates.push(join(appData, 'npm', 'codex.exe'));
      candidates.push(join(appData, 'npm', 'codex.cmd'));
    }
    if (localAppData) {
      candidates.push(join(localAppData, 'Programs', 'codex', 'codex.exe'));
    }
    candidates.push(join(homedir(), '.local', 'bin', 'codex.exe'));
    candidates.push(join(homedir(), '.local', 'bin', 'codex.cmd'));
    const installed = candidates.map(resolveWindowsCodexPath).find(Boolean);
    if (installed) return installed;
    if (cachedWinCodexBin !== undefined && (!cachedWinCodexBin || existsSync(cachedWinCodexBin))) {
      return cachedWinCodexBin;
    }
    try {
      const found = execFileSync(join(WINDOWS_SYSTEM_DIR, 'where.exe'), ['$PATH:codex'], {
        cwd: WINDOWS_SYSTEM_DIR,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 2000,
        windowsHide: true,
      })
        .split(/\r?\n/)
        .map((s) => resolveWindowsCodexPath(s.trim()))
        .filter(Boolean);
      cachedWinCodexBin = found.find((p) => /\.exe$/i.test(p)) || found[0] || '';
    } catch {
      cachedWinCodexBin = '';
    }
    return cachedWinCodexBin;
  }
  const candidates = [
    process.env.CODEX_BIN,
    join(homedir(), '.local', 'bin', 'codex'),
    '/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex',
  ];
  return candidates.find((candidate) => candidate && existsSync(candidate)) || 'codex';
}

function codexCommand(args) {
  const bin = resolveCodexBin();
  if (!bin) {
    throw new Error('找不到 Codex CLI，请安装官方 npm 包或将 CODEX_BIN 指向 codex.exe');
  }
  // npm shims resolve to the package entry point so prompts remain literal process arguments.
  if (IS_WIN && /\.js$/i.test(bin)) {
    return { bin: process.execPath, args: [bin, ...args] };
  }
  return { bin, args };
}

const SLEEP_SAB = new Int32Array(new SharedArrayBuffer(4));

function sleepSync(ms) {
  const wait = Math.max(1, Math.floor(Number(ms) || 1));
  try {
    Atomics.wait(SLEEP_SAB, 0, 0, wait);
  } catch {
    const end = Date.now() + wait;
    while (Date.now() < end) {
      // fallback busy wait only if Atomics.wait is disallowed
    }
  }
}

export function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 1) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * 校验 PID 是否确实属于 codex-panel 管理的进程（worker-daemon 或 codex CLI），
 * 防止操作系统 PID 复用后误杀无关进程。
 */
function isManagedCodexPid(pid) {
  if (!isPidAlive(pid)) return false;
  if (IS_WIN) return true;
  try {
    const res = spawnSync('ps', ['-o', 'command=', '-p', String(pid)], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 2000,
    });
    if (res.status !== 0) return false;
    const cmd = String(res.stdout || '').trim().toLowerCase();
    if (!cmd) return false;
    const configuredBin = basename(process.env.CODEX_BIN || 'codex').toLowerCase();
    return (
      cmd.includes('worker-daemon.mjs') ||
      cmd.includes('codex') ||
      (configuredBin && cmd.includes(configuredBin))
    );
  } catch {
    return true;
  }
}

/**
 * 跨进程文件互斥锁（基于 O_CREAT | O_EXCL），用于收口同一 Worker 与 Token 账本的并发读写。
 */
export function withFileLock(lockName, fn, { timeoutMs = 4000, staleMs = 15000 } = {}) {
  ensureDirs();
  const safeName = createHash('sha256').update(String(lockName || 'default')).digest('hex').slice(0, 32);
  const lockPath = join(LOCKS_DIR, `${safeName}.lock`);
  const deadline = Date.now() + timeoutMs;
  let acquired = false;

  while (!acquired) {
    let fd = null;
    try {
      fd = openSync(lockPath, 'wx', 0o600);
      writeFileSync(
        fd,
        JSON.stringify({ pid: process.pid, lockName, acquiredAt: Date.now() }),
        { encoding: 'utf8' }
      );
      closeSync(fd);
      fd = null;
      acquired = true;
    } catch (err) {
      if (fd !== null) {
        try {
          closeSync(fd);
        } catch {
          // ignore
        }
      }
      if (err?.code !== 'EEXIST') {
        throw err;
      }
      // 检测并清理僵死锁（持有进程已退出或锁文件超时）
      try {
        const st = statSync(lockPath);
        let ownerDead = false;
        try {
          const meta = JSON.parse(readFileSync(lockPath, 'utf8'));
          if (meta?.pid && !isPidAlive(Number(meta.pid))) {
            ownerDead = true;
          }
        } catch {
          // ignore unreadable lock metadata
        }
        if (ownerDead || Date.now() - st.mtimeMs > staleMs) {
          try {
            unlinkSync(lockPath);
            continue;
          } catch {
            // another process beat us to it
          }
        }
      } catch {
        // lock disappeared, retry immediately
        continue;
      }
      if (Date.now() >= deadline) {
        throw new Error(`获取文件锁超时 (${lockName})，请稍后重试`);
      }
      sleepSync(25);
    }
  }

  try {
    return fn();
  } finally {
    try {
      unlinkSync(lockPath);
    } catch {
      // ignore
    }
  }
}

export function loadPrefs() {
  ensureDirs();
  if (!existsSync(PREFS_FILE)) return {};
  try {
    return JSON.parse(readFileSync(PREFS_FILE, 'utf8')) || {};
  } catch {
    return {};
  }
}

export function savePrefs(patch) {
  ensureDirs();
  const next = { ...loadPrefs(), ...patch, updatedAt: new Date().toISOString() };
  const tmp = `${PREFS_FILE}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(next, null, 2), { encoding: 'utf8', mode: 0o600 });
  renameSync(tmp, PREFS_FILE);
  return next;
}

function emptyUsageBucket() {
  return {
    input_tokens: 0,
    cached_input_tokens: 0,
    output_tokens: 0,
    reasoning_output_tokens: 0,
    turns: 0,
  };
}

function addUsageIntoBucket(bucket, usage, turns = 1) {
  if (!usage) return;
  bucket.input_tokens += Number(usage.input_tokens || 0);
  bucket.cached_input_tokens += Number(usage.cached_input_tokens || 0);
  bucket.output_tokens += Number(usage.output_tokens || 0);
  bucket.reasoning_output_tokens += Number(usage.reasoning_output_tokens || 0);
  bucket.turns += turns;
}

function localDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function saveUsageStatsRaw(stats) {
  ensureDirs();
  const tmp = `${USAGE_STATS_FILE}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, JSON.stringify(stats, null, 2), { encoding: 'utf8', mode: 0o600 });
  renameSync(tmp, USAGE_STATS_FILE);
  return stats;
}

export function loadUsageStats() {
  ensureDirs();
  if (existsSync(USAGE_STATS_FILE)) {
    try {
      const parsed = JSON.parse(readFileSync(USAGE_STATS_FILE, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        return {
          total: { ...emptyUsageBucket(), ...(parsed.total || {}) },
          byDay: parsed.byDay && typeof parsed.byDay === 'object' ? parsed.byDay : {},
          byModel: parsed.byModel && typeof parsed.byModel === 'object' ? parsed.byModel : {},
          updatedAt: parsed.updatedAt || null,
        };
      }
    } catch {
      // fall through to rebuild
    }
  }
  // 首次初始化账本时，一次性回填现有 Worker 的历史用量，避免历史记录归零
  const seeded = {
    total: emptyUsageBucket(),
    byDay: {},
    byModel: {},
    updatedAt: new Date().toISOString(),
  };
  try {
    const files = readdirSync(WORKERS_DIR).filter((f) => f.endsWith('.json'));
    for (const file of files) {
      const w = readWorkerRaw(file.slice(0, -5));
      const u = w?.totalUsage || w?.usage;
      if (!u || (!u.input_tokens && !u.output_tokens)) continue;
      const dayKey = localDateKey(w.updatedAt ? new Date(w.updatedAt) : new Date());
      const modelKey = w.model || 'unknown';
      const turns = Math.max(
        1,
        (w.messages || []).filter((m) => m.role === 'assistant').length
      );
      addUsageIntoBucket(seeded.total, u, turns);
      if (!seeded.byDay[dayKey]) seeded.byDay[dayKey] = emptyUsageBucket();
      addUsageIntoBucket(seeded.byDay[dayKey], u, turns);
      if (!seeded.byModel[modelKey]) seeded.byModel[modelKey] = emptyUsageBucket();
      addUsageIntoBucket(seeded.byModel[modelKey], u, turns);
    }
    saveUsageStatsRaw(seeded);
  } catch {
    // ignore seed errors
  }
  return seeded;
}

export function recordUsageStats(model, usage, now = new Date()) {
  if (!usage || (!usage.input_tokens && !usage.output_tokens && !usage.reasoning_output_tokens)) {
    return null;
  }
  return withFileLock('usage-stats', () => {
    const stats = loadUsageStats();
    const dayKey = localDateKey(now);
    const modelKey = String(model || 'unknown').trim() || 'unknown';

    addUsageIntoBucket(stats.total, usage, 1);
    if (!stats.byDay[dayKey]) stats.byDay[dayKey] = emptyUsageBucket();
    addUsageIntoBucket(stats.byDay[dayKey], usage, 1);
    if (!stats.byModel[modelKey]) stats.byModel[modelKey] = emptyUsageBucket();
    addUsageIntoBucket(stats.byModel[modelKey], usage, 1);

    // 仅保留最近 90 天按日明细，避免账本无限膨胀
    const dayKeys = Object.keys(stats.byDay).sort();
    if (dayKeys.length > 90) {
      for (const oldKey of dayKeys.slice(0, dayKeys.length - 90)) {
        delete stats.byDay[oldKey];
      }
    }
    stats.updatedAt = now.toISOString();
    return saveUsageStatsRaw(stats);
  });
}

export function getUsageSummary(now = new Date()) {
  const stats = loadUsageStats();
  const todayKey = localDateKey(now);
  const today = { ...emptyUsageBucket(), ...(stats.byDay[todayKey] || {}) };

  const last7Days = emptyUsageBucket();
  const daily7 = [];
  for (let i = 6; i >= 0; i -= 1) {
    const d = new Date(now.getTime() - i * 86400_000);
    const k = localDateKey(d);
    const b = { ...emptyUsageBucket(), ...(stats.byDay[k] || {}) };
    if (stats.byDay[k]) {
      addUsageIntoBucket(last7Days, stats.byDay[k], Number(stats.byDay[k].turns || 0));
    }
    daily7.push({
      date: k,
      label: i === 0 ? '今日' : k.slice(5),
      isToday: i === 0,
      ...b,
      total: Number(b.input_tokens || 0) + Number(b.output_tokens || 0),
    });
  }

  const byModel = Object.entries(stats.byModel || {})
    .map(([model, bucket]) => ({
      model,
      ...emptyUsageBucket(),
      ...(bucket || {}),
    }))
    .sort(
      (a, b) =>
        b.input_tokens + b.output_tokens - (a.input_tokens + a.output_tokens)
    );

  return {
    todayKey,
    today,
    last7Days,
    daily7,
    total: { ...emptyUsageBucket(), ...(stats.total || {}) },
    byModel,
    updatedAt: stats.updatedAt || null,
  };
}

export function resetUsageStats() {
  return withFileLock('usage-stats', () => {
    const empty = {
      total: emptyUsageBucket(),
      byDay: {},
      byModel: {},
      updatedAt: new Date().toISOString(),
    };
    saveUsageStatsRaw(empty);
    return getUsageSummary();
  });
}

function sanitizeWorkerId(id) {
  const raw = String(id || '').trim();
  if (!raw || !/^[a-zA-Z0-9_-]+$/.test(raw)) {
    throw new Error(`非法的 Worker ID: ${id}`);
  }
  return raw;
}

function workerJsonPath(id) {
  return join(WORKERS_DIR, `${sanitizeWorkerId(id)}.json`);
}

export function workerLogPath(id) {
  return join(WORKERS_DIR, `${sanitizeWorkerId(id)}.log`);
}

/**
 * 将超出上限的日志文件轮转归档（.log -> .log.1 -> .log.2 ...），丢弃超过 maxBackups 的旧历史。
 */
export function rotateLogFile(logFile, maxBackups = DEFAULT_MAX_LOG_BACKUPS) {
  const backups = Math.max(0, Math.floor(Number(maxBackups) || 0));
  if (!existsSync(logFile)) return;
  if (backups === 0) {
    try {
      unlinkSync(logFile);
    } catch {
      // ignore
    }
    return;
  }
  const oldest = `${logFile}.${backups}`;
  if (existsSync(oldest)) {
    try {
      unlinkSync(oldest);
    } catch {
      // ignore
    }
  }
  for (let i = backups - 1; i >= 1; i -= 1) {
    const src = `${logFile}.${i}`;
    const dst = `${logFile}.${i + 1}`;
    if (existsSync(src)) {
      try {
        renameSync(src, dst);
      } catch {
        // ignore
      }
    }
  }
  try {
    renameSync(logFile, `${logFile}.1`);
  } catch {
    // ignore
  }
}

/**
 * 创建带自动轮转的日志写入器，避免单个 .log 文件长期运行后无限增长。
 */
export function createLogWriter(
  logFile,
  { maxBytes = DEFAULT_MAX_LOG_BYTES, maxBackups = DEFAULT_MAX_LOG_BACKUPS } = {}
) {
  const limit = Math.max(1024, Math.floor(Number(maxBytes) || DEFAULT_MAX_LOG_BYTES));
  let currentBytes = 0;
  try {
    if (existsSync(logFile)) {
      currentBytes = statSync(logFile).size;
    }
  } catch {
    currentBytes = 0;
  }
  if (currentBytes >= limit) {
    rotateLogFile(logFile, maxBackups);
    currentBytes = 0;
  }

  return {
    write(chunk) {
      const text = String(chunk ?? '');
      if (!text) return;
      const byteLen = Buffer.byteLength(text, 'utf8');
      if (currentBytes > 0 && currentBytes + byteLen > limit) {
        rotateLogFile(logFile, maxBackups);
        currentBytes = 0;
      }
      appendFileSync(logFile, text, { encoding: 'utf8', mode: 0o600 });
      currentBytes += byteLen;
    },
  };
}

function isImageFile(filePath) {
  return IMAGE_EXTS.has(extname(String(filePath || '')).toLowerCase());
}

export function listGitWorktrees(dir) {
  if (!dir || !existsSync(dir) || !isGitRepo(dir)) return [];
  try {
    const raw = execFileSync(
      'git',
      ['-C', dir, '--no-optional-locks', 'worktree', 'list', '--porcelain'],
      {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 3000,
      }
    );
    const entries = [];
    let current = {};
    for (const line of raw.split(/\r?\n/)) {
      if (!line.trim()) {
        if (current.path) entries.push(current);
        current = {};
        continue;
      }
      if (line.startsWith('worktree ')) {
        current.path = line.slice(9).trim();
      } else if (line.startsWith('HEAD ')) {
        current.head = line.slice(5).trim();
      } else if (line.startsWith('branch ')) {
        current.branch = line.slice(7).trim().replace(/^refs\/heads\//, '');
      } else if (line === 'detached') {
        current.detached = true;
      }
    }
    if (current.path) entries.push(current);
    return entries;
  } catch {
    return [];
  }
}

function findRolloutCwdForThread(threadId) {
  if (!threadId) return null;
  const codexHome = process.env.CODEX_HOME || join(homedir(), '.codex');
  const sessionsRoot = join(codexHome, 'sessions');
  if (!existsSync(sessionsRoot)) return null;

  const stack = [sessionsRoot];
  let checked = 0;
  while (stack.length > 0 && checked < 200) {
    const dir = stack.pop();
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    // 优先检查最新目录（降序）
    entries.sort((a, b) => b.name.localeCompare(a.name));
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile() && entry.name.endsWith('.jsonl') && entry.name.includes(threadId)) {
        checked += 1;
        try {
          const head = readFileSync(full, 'utf8').split(/\r?\n/, 3);
          for (const line of head) {
            if (!line.trim()) continue;
            const parsed = JSON.parse(line);
            if (parsed?.type === 'session_meta' && parsed?.payload?.cwd) {
              return parsed.payload.cwd;
            }
          }
        } catch {
          // ignore
        }
      }
    }
  }
  return null;
}

function listClaimedWorktreePaths(excludeWorkerId = null) {
  ensureDirs();
  const claimed = new Set();
  for (const file of readdirSync(WORKERS_DIR)) {
    if (!file.endsWith('.json')) continue;
    const id = file.slice(0, -5);
    if (excludeWorkerId && id === excludeWorkerId) continue;
    const w = readWorkerRaw(id);
    if (w?.worktreePath) {
      claimed.add(resolve(w.worktreePath));
    }
  }
  return claimed;
}

/**
 * 由插件显式为新建 Worker 创建并登记独立 Git Worktree，确保多 Worker 并发时归属 100% 确定且可验证。
 */
export function createManagedWorktree(repoDir, workerId) {
  ensureDirs();
  const safeId = sanitizeWorkerId(workerId);
  const safeGitPrefix = ['-C', repoDir, '--no-optional-locks'];
  let headCommit = '';
  try {
    headCommit = execFileSync('git', [...safeGitPrefix, 'rev-parse', '--verify', 'HEAD'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 3000,
    }).trim();
  } catch {
    throw new Error(`当前 Git 仓库尚无任何提交（HEAD 不存在），无法创建隔离 worktree: ${repoDir}`);
  }

  const branch = `codex/${safeId}`;
  const wtPath = join(WORKTREES_DIR, safeId);
  if (existsSync(wtPath)) {
    throw new Error(`目标 worktree 目录已存在: ${wtPath}`);
  }
  try {
    execFileSync('git', [...safeGitPrefix, 'worktree', 'add', '-b', branch, wtPath, headCommit], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 15000,
    });
  } catch (err) {
    const stderr = err?.stderr?.toString?.() || err?.message || String(err);
    throw new Error(`创建隔离 worktree 失败: ${stderr.trim()}`);
  }

  let canonicalPath = wtPath;
  try {
    canonicalPath = realpathSync(wtPath);
  } catch {
    // ignore
  }
  return {
    path: canonicalPath,
    branch,
    baseCommit: headCommit,
    verified: true,
    managed: true,
  };
}

export function computeDeliveryStatus(worker) {
  if (!worker) return 'unknown';
  if (worker.status === 'running') return 'running';
  if (worker.status === 'stopped') return 'stopped';
  if (worker.status === 'error') return 'error';
  if (worker.status === 'done') {
    const rep = worker.structuredReport;
    if (rep && typeof rep === 'object') {
      if (rep.status === 'blocked') return 'blocked';
      if (rep.status === 'partial') return 'partial';
      if (rep.checksPassed === false) return 'checks_failed';
    }
    return 'ok';
  }
  return String(worker.status || 'unknown');
}

/**
 * 检查受管 worktree 的脏文件与未合并提交情况，用于回收前展示与自动清理保护。
 */
export function getWorktreeStatus(worker) {
  if (!worker?.worktreePath) {
    return { exists: false, managed: false, dirtyCount: 0, dirtyFiles: [], unmergedCommits: 0 };
  }
  const wtPath = worker.worktreePath;
  let managed = Boolean(worker.worktreeManaged);
  if (managed) {
    try {
      const canonicalRoot = existsSync(WORKTREES_DIR) ? realpathSync(WORKTREES_DIR) : resolve(WORKTREES_DIR);
      const canonicalWt = existsSync(wtPath) ? realpathSync(wtPath) : resolve(wtPath);
      managed = isPathInside(canonicalWt, canonicalRoot);
    } catch {
      managed = false;
    }
  }
  if (!existsSync(wtPath)) {
    return { exists: false, managed, path: wtPath, branch: worker.worktreeBranch || null, dirtyCount: 0, dirtyFiles: [], unmergedCommits: 0 };
  }
  const safeGitPrefix = ['-C', wtPath, '--no-optional-locks'];
  let dirtyFiles = [];
  let unmergedCommits = 0;
  try {
    const out = execFileSync('git', [...safeGitPrefix, 'status', '--short'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
    });
    dirtyFiles = out
      .split(/\r?\n/)
      .map((l) => l.trimEnd())
      .filter(Boolean);
  } catch {
    // ignore
  }
  if (worker.baseCommit) {
    try {
      const countOut = execFileSync(
        'git',
        [...safeGitPrefix, 'rev-list', '--count', `${worker.baseCommit}..HEAD`],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 }
      ).trim();
      unmergedCommits = Number.parseInt(countOut, 10) || 0;
    } catch {
      unmergedCommits = 0;
    }
  }
  return {
    exists: true,
    managed,
    path: wtPath,
    branch: worker.worktreeBranch || null,
    dirtyCount: dirtyFiles.length,
    dirtyFiles: dirtyFiles.slice(0, 20),
    unmergedCommits,
  };
}

/**
 * 安全回收插件受管 worktree：仅允许回收位于 WORKTREES_DIR 内的受管目录，
 * 若存在未提交脏文件或未合并提交且未传 force=true，则拒绝删除并返回明细。
 */
export function cleanupWorkerWorktree(workerId, { force = false } = {}) {
  const safeId = sanitizeWorkerId(workerId);
  return withFileLock(`worker-${safeId}`, () => {
    const worker = readWorkerRaw(safeId);
    if (!worker) return { cleaned: false, error: `Worker 不存在: ${workerId}` };
    if (worker.status === 'running' && (isManagedCodexPid(worker.pid) || isManagedCodexPid(worker.daemonPid))) {
      return { cleaned: false, error: 'Worker 正在运行中，请先停止后再回收 worktree' };
    }
    const status = getWorktreeStatus(worker);
    if (!status.managed) {
      return { cleaned: false, error: '仅允许回收插件创建并受管的 worktree 目录' };
    }
    if (!status.exists) {
      try {
        execFileSync('git', ['-C', worker.cwd, '--no-optional-locks', 'worktree', 'prune'], {
          stdio: 'ignore',
          timeout: 5000,
        });
      } catch {
        // ignore
      }
      worker.worktreeCleanedAt = new Date().toISOString();
      worker.updatedAt = worker.worktreeCleanedAt;
      saveWorker(worker);
      return { cleaned: true, alreadyGone: true, path: status.path };
    }
    if (!force && (status.dirtyCount > 0 || status.unmergedCommits > 0)) {
      return {
        cleaned: false,
        needsForce: true,
        dirtyCount: status.dirtyCount,
        dirtyFiles: status.dirtyFiles,
        unmergedCommits: status.unmergedCommits,
        error: `Worktree 仍有 ${status.dirtyCount} 个未提交改动、${status.unmergedCommits} 个未合并提交，请确认后再强制回收`,
      };
    }

    const removeArgs = ['-C', worker.cwd, '--no-optional-locks', 'worktree', 'remove'];
    if (force) removeArgs.push('--force');
    removeArgs.push(status.path);
    try {
      execFileSync('git', removeArgs, {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 15000,
      });
    } catch (err) {
      const stderr = err?.stderr?.toString?.() || err?.message || String(err);
      return { cleaned: false, error: `回收 worktree 失败: ${stderr.trim()}` };
    }

    worker.worktreeCleanedAt = new Date().toISOString();
    worker.updatedAt = worker.worktreeCleanedAt;
    appendEvent(worker, {
      type: 'worktree',
      text: `已安全回收隔离 worktree (${worker.worktreeBranch || basename(status.path)})`,
    });
    saveWorker(worker);
    return { cleaned: true, removedPath: status.path, branch: worker.worktreeBranch || null };
  });
}

/**
 * 仅通过可验证信号（已验证的 worktree 路径或 threadId 对应的 Codex rollout session_meta.cwd）
 * 定位 Worker 所属 worktree；严禁通过快照差集猜测未认领目录，避免并发错绑。
 */
export function detectWorkerWorktree(worker) {
  const allWorktrees = listGitWorktrees(worker.cwd);
  if (worker.threadId) {
    const rolloutCwd = findRolloutCwdForThread(worker.threadId);
    if (rolloutCwd && existsSync(rolloutCwd)) {
      const matched = allWorktrees.find((wt) => resolve(wt.path) === resolve(rolloutCwd));
      if (matched && resolve(matched.path) !== resolve(worker.cwd)) {
        return { path: matched.path, branch: matched.branch || null, verified: true };
      }
    }
  }
  if (worker.worktreePath && worker.worktreeVerified === true && existsSync(worker.worktreePath)) {
    return {
      path: worker.worktreePath,
      branch: worker.worktreeBranch || null,
      verified: true,
    };
  }
  return null;
}

/**
 * 自动收集当前 Worker 产生的图片和文件产物。
 */
export function collectWorkerArtifacts(worker) {
  const codexHome = process.env.CODEX_HOME || join(homedir(), '.codex');
  const seen = new Set();
  const artifacts = [];

  const pushArtifact = (absPath, kind, sourceTag) => {
    if (!absPath) return;
    const normalized = resolve(absPath);
    if (seen.has(normalized) || !existsSync(normalized)) return;
    try {
      const st = statSync(normalized);
      if (!st.isFile()) return;
      seen.add(normalized);
      artifacts.push({
        path: normalized,
        name: basename(normalized),
        kind: kind || (isImageFile(normalized) ? 'image' : 'file'),
        size: st.size,
        mtimeMs: st.mtimeMs,
        source: sourceTag,
      });
    } catch {
      // ignore
    }
  };

  if (worker.threadId) {
    const genDir = join(codexHome, 'generated_images', worker.threadId);
    if (existsSync(genDir)) {
      try {
        for (const entry of readdirSync(genDir)) {
          const full = join(genDir, entry);
          if (isImageFile(full)) {
            pushArtifact(full, 'image', 'imagegen');
          }
        }
      } catch {
        // ignore
      }
    }
  }

  const pathRegex = /(?:\/[\w.\-@]+)+\.(?:png|jpg|jpeg|webp|gif|svg)/gi;
  for (const msg of worker.messages || []) {
    const matches = String(msg.text || '').match(pathRegex) || [];
    for (const m of matches) {
      pushArtifact(m, 'image', 'message');
    }
  }

  const baseRoot = worker.worktreePath && existsSync(worker.worktreePath) ? worker.worktreePath : worker.cwd;
  for (const f of worker.changedFiles || []) {
    const full = !isAbsolute(f) && baseRoot ? join(baseRoot, f) : f;
    pushArtifact(full, isImageFile(full) ? 'image' : 'file', 'changed');
  }

  if (baseRoot && existsSync(baseRoot)) {
    const createdMs = worker.createdAt ? Date.parse(worker.createdAt) - 2000 : 0;
    const scanDirs = [baseRoot, join(baseRoot, 'assets'), join(baseRoot, 'output'), join(baseRoot, 'images')];
    for (const dir of scanDirs) {
      if (!existsSync(dir)) continue;
      try {
        for (const entry of readdirSync(dir)) {
          if (entry.startsWith('.')) continue;
          const full = join(dir, entry);
          if (!isImageFile(full)) continue;
          const st = statSync(full);
          if (st.isFile() && st.mtimeMs >= createdMs) {
            pushArtifact(full, 'image', 'workspace');
          }
        }
      } catch {
        // ignore
      }
    }
  }

  artifacts.sort((a, b) => (b.mtimeMs || 0) - (a.mtimeMs || 0));
  return artifacts;
}

function isPathInside(childPath, parentPath) {
  const rel = relative(parentPath, childPath);
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`);
}

function getAuthorizedArtifactRoots(worker) {
  const codexHome = process.env.CODEX_HOME || join(homedir(), '.codex');
  const candidates = [worker?.cwd, worker?.worktreePath];
  if (worker?.threadId) {
    candidates.push(join(codexHome, 'generated_images', worker.threadId));
  }
  const roots = [];
  for (const dir of candidates) {
    if (!dir || !existsSync(dir)) continue;
    try {
      const real = realpathSync(dir);
      if (statSync(real).isDirectory()) {
        roots.push(real);
      }
    } catch {
      // ignore
    }
  }
  return roots;
}

export function authorizeWorkerArtifact(filePath, workerId = null) {
  const raw = String(filePath || '').trim();
  if (!raw) throw new Error('缺少产物路径');
  if (!existsSync(raw)) throw new Error(`文件不存在: ${raw}`);
  const canonical = realpathSync(raw);
  const st = statSync(canonical);
  if (!st.isFile()) {
    throw new Error('产物路径不是普通文件');
  }

  const workersToCheck = workerId ? [getWorker(workerId)].filter(Boolean) : listWorkers();
  if (workerId && workersToCheck.length === 0) {
    throw new Error(`Worker 不存在: ${workerId}`);
  }
  for (const w of workersToCheck) {
    const allowedRoots = getAuthorizedArtifactRoots(w);
    if (!allowedRoots.some((root) => isPathInside(canonical, root))) {
      continue;
    }
    const artifacts = w.artifacts || collectWorkerArtifacts(w);
    for (const item of artifacts) {
      try {
        if (realpathSync(item.path) === canonical) {
          return { path: canonical, worker: w, artifact: item };
        }
      } catch {
        // ignore
      }
    }
  }
  throw new Error('无权访问超出 Worker 允许根目录或未关联的本地文件');
}

export function getImagePreviewDataUri(filePath, workerId = null) {
  const { path: abs } = authorizeWorkerArtifact(filePath, workerId);
  const ext = extname(abs).toLowerCase();
  if (!isImageFile(abs)) {
    throw new Error(`不支持预览的文件类型: ${ext || '(无扩展名)'}`);
  }

  const st = statSync(abs);
  if (ext === '.svg') {
    if (st.size > 1024 * 1024) {
      throw new Error('SVG 文件过大（超过 1 MiB）');
    }
    const raw = readFileSync(abs, 'utf8');
    return {
      mimeType: 'image/svg+xml',
      dataUri: `data:image/svg+xml;base64,${Buffer.from(raw, 'utf8').toString('base64')}`,
    };
  }

  const mimeMap = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
  };
  const fallbackMime = mimeMap[ext] || 'image/png';

  if (st.size <= 320 * 1024) {
    return {
      mimeType: fallbackMime,
      dataUri: `data:${fallbackMime};base64,${readFileSync(abs).toString('base64')}`,
    };
  }

  ensureDirs();
  const canUseSips = process.platform === 'darwin' && existsSync('/usr/bin/sips');
  if (!canUseSips) {
    if (st.size <= 1.2 * 1024 * 1024) {
      return {
        mimeType: fallbackMime,
        dataUri: `data:${fallbackMime};base64,${readFileSync(abs).toString('base64')}`,
      };
    }
    throw new Error('图片较大，当前系统不支持内置缩放，请点击「打开」查看原图');
  }
  const absHash = createHash('sha256').update(abs).digest('hex').slice(0, 16);
  const cacheKey = `${absHash}-${Math.floor(st.mtimeMs)}.jpg`;
  const thumbPath = join(THUMBS_DIR, cacheKey);
  if (!existsSync(thumbPath)) {
    try {
      execFileSync(
        '/usr/bin/sips',
        ['-Z', '960', '-s', 'format', 'jpeg', '-s', 'formatOptions', '84', abs, '--out', thumbPath],
        { stdio: ['ignore', 'ignore', 'ignore'], timeout: 8000 }
      );
    } catch {
      if (st.size <= 600 * 1024) {
        return {
          mimeType: fallbackMime,
          dataUri: `data:${fallbackMime};base64,${readFileSync(abs).toString('base64')}`,
        };
      }
      throw new Error('缩略图生成失败且原图超过预览大小上限');
    }
  }
  return {
    mimeType: 'image/jpeg',
    dataUri: `data:image/jpeg;base64,${readFileSync(thumbPath).toString('base64')}`,
  };
}

function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

/**
 * 将 Codex 生成的产物图片一键复制到授权 Worker 对应的工作区目录（优先 public/images，否则 assets/）。
 */
export function copyArtifactToWorkspace(artifactPath, workspaceDir, workerId = null) {
  const { path: src, worker: authWorker } = authorizeWorkerArtifact(artifactPath, workerId);
  if (authWorker?.useWorktree) {
    if (!authWorker.worktreePath || authWorker.worktreeVerified === false) {
      throw new Error('该 Worker 的隔离 worktree 归属未验证，拒绝将产物回退保存到主工作区');
    }
    if (!existsSync(authWorker.worktreePath)) {
      throw new Error(`隔离 worktree 目录已不存在: ${authWorker.worktreePath}，拒绝回退保存到主工作区`);
    }
  }
  const chosenDir =
    authWorker?.worktreePath && existsSync(authWorker.worktreePath)
      ? authWorker.worktreePath
      : authWorker?.cwd || workspaceDir || DEFAULT_SCRATCH_DIR;
  const baseDir = resolve(String(chosenDir));
  if (!existsSync(baseDir)) {
    mkdirSync(baseDir, { recursive: true });
  }
  const canonicalBase = realpathSync(baseDir);
  if (!statSync(canonicalBase).isDirectory()) {
    throw new Error(`目标路径不是目录: ${canonicalBase}`);
  }
  const publicDir = join(canonicalBase, 'public');
  let usePublicImages = false;
  if (existsSync(publicDir)) {
    const pubStat = lstatSync(publicDir);
    if (pubStat.isSymbolicLink()) {
      const realPub = realpathSync(publicDir);
      if (!isPathInside(realPub, canonicalBase)) {
        throw new Error('目标目录越界（public 为外部符号链接）');
      }
    }
    if (statSync(publicDir).isDirectory()) {
      usePublicImages = true;
    }
  }
  const relSubDir = usePublicImages ? join('public', 'images') : 'assets';
  const destDir = join(canonicalBase, relSubDir);
  if (existsSync(destDir)) {
    const realExisting = realpathSync(destDir);
    if (!isPathInside(realExisting, canonicalBase)) {
      throw new Error('目标目录越界（存在符号链接逃逸）');
    }
  }
  mkdirSync(destDir, { recursive: true });
  const canonicalDestDir = realpathSync(destDir);
  if (!isPathInside(canonicalDestDir, canonicalBase)) {
    throw new Error('目标目录越界（存在符号链接逃逸）');
  }

  const ext = extname(src);
  const stem = basename(src, ext).replace(/[^\w.-]+/g, '_') || 'artifact';
  let destName = `${stem}${ext}`;
  let destPath = join(canonicalDestDir, destName);

  if (resolve(src) !== resolve(destPath)) {
    const srcHash = sha256File(src);
    let copied = false;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      let existingLstat = null;
      try {
        existingLstat = lstatSync(destPath);
      } catch {
        existingLstat = null;
      }
      if (existingLstat) {
        if (!existingLstat.isSymbolicLink() && existingLstat.isFile()) {
          const dstHash = sha256File(destPath);
          if (dstHash === srcHash) {
            copied = true;
            break;
          }
        }
        destName = `${stem}-${Date.now().toString(36)}-${attempt}${ext}`;
        destPath = join(canonicalDestDir, destName);
        continue;
      }
      copyFileSync(src, destPath, 1); // COPYFILE_EXCL = 1
      copied = true;
      break;
    }
    if (!copied) {
      throw new Error('保存产物文件名冲突，请重试');
    }
  }
  const relPath = join(relSubDir, destName);

  const targetWorkerId = workerId || authWorker?.id || null;
  if (targetWorkerId) {
    const worker = readWorkerRaw(targetWorkerId);
    if (worker) {
      const merged = new Set([...(worker.changedFiles || []), relPath]);
      worker.changedFiles = [...merged];
      worker.updatedAt = new Date().toISOString();
      appendEvent(worker, { type: 'files', text: `已保存产物到 ${relPath}` });
      saveWorker(worker);
    }
  }

  return {
    srcPath: src,
    destPath,
    relPath,
  };
}

export function saveWorker(worker) {
  ensureDirs();
  const target = workerJsonPath(worker.id);
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, JSON.stringify(worker, null, 2), { encoding: 'utf8', mode: 0o600 });
  renameSync(tmp, target);
  return worker;
}

function readWorkerRaw(id) {
  ensureDirs();
  try {
    const file = workerJsonPath(id);
    if (!existsSync(file)) return null;
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

export function getWorker(id, { locked = false } = {}) {
  const safeId = sanitizeWorkerId(id);
  const worker = readWorkerRaw(safeId);
  if (!worker) return null;
  const hasRecordedPid = Boolean(worker.pid || worker.daemonPid);
  const alive = isManagedCodexPid(worker.pid) || isManagedCodexPid(worker.daemonPid);
  const startedMs = Date.parse(worker.turnStartedAt || worker.updatedAt || worker.createdAt || '') || 0;
  const pastStartupGrace = Date.now() - startedMs > 15000;
  if (worker.status === 'running' && !alive && (hasRecordedPid || pastStartupGrace)) {
    const reconcile = () => {
      const latest = readWorkerRaw(safeId);
      if (!latest || latest.status !== 'running') return latest || worker;
      const latestAlive = isManagedCodexPid(latest.pid) || isManagedCodexPid(latest.daemonPid);
      if (latestAlive) return latest;
      latest.status = latest.error ? 'error' : 'stopped';
      latest.pid = null;
      latest.daemonPid = null;
      latest.updatedAt = new Date().toISOString();
      saveWorker(latest);
      return latest;
    };
    const reconciled = locked ? reconcile() : withFileLock(`worker-${safeId}`, reconcile);
    reconciled.artifacts = collectWorkerArtifacts(reconciled);
    reconciled.deliveryStatus = computeDeliveryStatus(reconciled);
    return reconciled;
  }
  worker.artifacts = collectWorkerArtifacts(worker);
  worker.deliveryStatus = computeDeliveryStatus(worker);
  return worker;
}

let lastAutoPruneAt = 0;
const AUTO_PRUNE_INTERVAL_MS = 5 * 60 * 1000;

/**
 * 自动清理超出保留数量或超过保留天数的非运行中会话（运行中会话绝不清理）。
 */
export function pruneFinishedWorkers({
  maxKeep = DEFAULT_RETENTION_MAX_FINISHED,
  maxAgeDays = DEFAULT_RETENTION_MAX_AGE_DAYS,
  nowMs = Date.now(),
} = {}) {
  ensureDirs();
  const files = readdirSync(WORKERS_DIR).filter((f) => f.endsWith('.json'));
  const finished = [];
  for (const file of files) {
    const id = file.slice(0, -5);
    const w = getWorker(id);
    if (!w || w.status === 'running') continue;
    // 保护仍持有未回收受管 worktree 的会话，避免未验收前被自动清理抹掉记录
    if (w.worktreeManaged && w.worktreePath && !w.worktreeCleanedAt && existsSync(w.worktreePath)) {
      continue;
    }
    const ts = Date.parse(w.updatedAt || w.createdAt || '') || 0;
    finished.push({ id: w.id, ts });
  }
  finished.sort((a, b) => b.ts - a.ts);
  const maxAgeMs = Math.max(1, Number(maxAgeDays) || DEFAULT_RETENTION_MAX_AGE_DAYS) * 86400_000;
  const keepLimit = Math.max(1, Math.floor(Number(maxKeep) || DEFAULT_RETENTION_MAX_FINISHED));
  const removedIds = [];
  for (let i = 0; i < finished.length; i += 1) {
    const item = finished[i];
    const tooOld = item.ts > 0 && nowMs - item.ts > maxAgeMs;
    const overLimit = i >= keepLimit;
    if (tooOld || overLimit) {
      deleteWorker(item.id);
      removedIds.push(item.id);
    }
  }
  return { removed: removedIds.length, removedIds };
}

export function listWorkers() {
  ensureDirs();
  const now = Date.now();
  if (now - lastAutoPruneAt >= AUTO_PRUNE_INTERVAL_MS) {
    lastAutoPruneAt = now;
    try {
      pruneFinishedWorkers({ nowMs: now });
    } catch {
      // ignore prune error
    }
  }
  const files = readdirSync(WORKERS_DIR).filter((f) => f.endsWith('.json'));
  const workers = [];
  for (const file of files) {
    const id = file.slice(0, -5);
    const worker = getWorker(id);
    if (worker) workers.push(worker);
  }
  workers.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  return workers;
}

export function renameWorker(id, title) {
  const safeId = sanitizeWorkerId(id);
  return withFileLock(`worker-${safeId}`, () => {
    const worker = readWorkerRaw(safeId);
    if (!worker) return { error: `Worker not found: ${id}` };
    worker.title = String(title || '').trim() || worker.title;
    worker.updatedAt = new Date().toISOString();
    saveWorker(worker);
    return getWorker(safeId, { locked: true });
  });
}

function terminatePidCrossPlatform(pid, killGroup = false) {
  if (!isPidAlive(pid)) return true;
  if (!isManagedCodexPid(pid)) {
    // PID 已被系统复用为无关进程，绝不误杀
    return true;
  }
  if (IS_WIN) {
    const result = spawnSync(join(WINDOWS_SYSTEM_DIR, 'taskkill.exe'), ['/pid', String(pid), '/T', '/F'], {
      stdio: 'ignore',
      timeout: 4000,
      windowsHide: true,
    });
    if (result.status === 0 || !isPidAlive(pid)) return true;
  } else {
    const sendSig = (sig) => {
      if (killGroup) {
        try {
          process.kill(-pid, sig);
          return;
        } catch {
          // fall back to single pid
        }
      }
      try {
        process.kill(pid, sig);
      } catch {
        // ignore
      }
    };
    sendSig('SIGTERM');
    for (let i = 0; i < 10; i += 1) {
      if (!isPidAlive(pid)) return true;
      sleepSync(50);
    }
    if (isManagedCodexPid(pid)) {
      sendSig('SIGKILL');
      for (let i = 0; i < 6; i += 1) {
        if (!isPidAlive(pid)) return true;
        sleepSync(50);
      }
    }
    return !isPidAlive(pid);
  }
  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    // ignore
  }
  return !isPidAlive(pid);
}

function terminateWorkerProcesses(worker) {
  if (!worker) return { daemonDead: true, childDead: true };
  const daemonDead = worker.daemonPid ? terminatePidCrossPlatform(worker.daemonPid, true) : true;
  const childDead = worker.pid ? terminatePidCrossPlatform(worker.pid, false) : true;
  return { daemonDead, childDead };
}

export function deleteWorker(id) {
  const safeId = sanitizeWorkerId(id);
  return withFileLock(`worker-${safeId}`, () => {
    const worker = readWorkerRaw(safeId);
    terminateWorkerProcesses(worker);
    const targets = [workerJsonPath(safeId), workerLogPath(safeId)];
    try {
      const rotatedPrefix = `${safeId}.log.`;
      for (const entry of readdirSync(WORKERS_DIR)) {
        if (entry.startsWith(rotatedPrefix)) {
          targets.push(join(WORKERS_DIR, entry));
        }
      }
    } catch {
      // ignore
    }
    const failed = [];
    for (const p of targets) {
      if (existsSync(p)) {
        try {
          unlinkSync(p);
        } catch (err) {
          failed.push({ path: p, error: err?.message || String(err) });
        }
      }
    }
    return { deleted: failed.length === 0, id: safeId, failed };
  });
}

export function clearFinishedWorkers() {
  const workers = listWorkers();
  let removed = 0;
  let skippedProtected = 0;
  for (const w of workers) {
    if (w.status !== 'running') {
      if (w.worktreeManaged && w.worktreePath && !w.worktreeCleanedAt && existsSync(w.worktreePath)) {
        const wtStatus = getWorktreeStatus(w);
        if (wtStatus.dirtyCount > 0 || wtStatus.unmergedCommits > 0) {
          skippedProtected += 1;
          continue;
        }
      }
      const res = deleteWorker(w.id);
      if (res.deleted) removed += 1;
    }
  }
  return { removed, skippedProtected };
}

export function stopWorker(id) {
  const safeId = sanitizeWorkerId(id);
  return withFileLock(`worker-${safeId}`, () => {
    const worker = readWorkerRaw(safeId);
    if (!worker) return { error: `Worker not found: ${id}` };
    worker.status = 'stopped';
    worker.updatedAt = new Date().toISOString();
    worker.events = [
      ...(worker.events || []).slice(-39),
      { type: 'system', text: '任务已被手动停止', ts: worker.updatedAt },
    ];
    saveWorker(worker);

    const { daemonDead, childDead } = terminateWorkerProcesses(worker);
    if (childDead) worker.pid = null;
    if (daemonDead) worker.daemonPid = null;
    if (!childDead || !daemonDead) {
      worker.error = '已发送停止信号，但进程尚未完全退出';
    }
    worker.updatedAt = new Date().toISOString();
    saveWorker(worker);
    return getWorker(safeId, { locked: true });
  });
}

function readFileTailBytes(filePath, limitBytes) {
  if (!existsSync(filePath) || limitBytes <= 0) return { text: '', bytesRead: 0, ino: null };
  let fd;
  try {
    fd = openSync(filePath, 'r');
    const st = fstatSync(fd);
    if (st.size === 0) return { text: '', bytesRead: 0, ino: st.ino };
    const readBytes = Math.min(st.size, limitBytes);
    const offset = st.size - readBytes;
    const buf = Buffer.alloc(readBytes);
    const actualBytes = readSync(fd, buf, 0, readBytes, offset);
    if (actualBytes <= 0) return { text: '', bytesRead: 0, ino: st.ino };
    let text = buf.subarray(0, actualBytes).toString('utf8');
    if (offset > 0) {
      const firstNewline = text.indexOf('\n');
      if (firstNewline >= 0) {
        text = text.slice(firstNewline + 1);
      }
    }
    return { text, bytesRead: actualBytes, ino: st.ino };
  } catch {
    return { text: '', bytesRead: 0, ino: null };
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
}

export function readWorkerLogTail(id, maxLines = 80, maxBytes = 64 * 1024) {
  const logFile = workerLogPath(id);
  const candidates = [logFile];
  for (let i = 1; i <= DEFAULT_MAX_LOG_BACKUPS; i += 1) {
    candidates.push(`${logFile}.${i}`);
  }
  const seenInos = new Set();
  const segments = [];
  let remainingBytes = maxBytes;
  let totalLines = 0;

  for (const file of candidates) {
    if (remainingBytes <= 0 || totalLines >= maxLines) break;
    const res = readFileTailBytes(file, remainingBytes);
    if (res.ino !== null && seenInos.has(res.ino)) continue;
    if (res.ino !== null) seenInos.add(res.ino);
    if (!res.text) continue;
    segments.unshift(res.text);
    remainingBytes -= res.bytesRead;
    totalLines += res.text.split(/\r?\n/).length;
  }

  if (segments.length === 0) return '';
  let combined = '';
  for (const seg of segments) {
    combined = combined ? `${combined}${combined.endsWith('\n') ? '' : '\n'}${seg}` : seg;
  }
  const lines = combined.split(/\r?\n/);
  return lines.slice(-maxLines).join('\n');
}

export function isGitRepo(dir) {
  if (!dir || !existsSync(dir)) return false;
  try {
    const out = execFileSync('git', ['-C', dir, '--no-optional-locks', 'rev-parse', '--is-inside-work-tree'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
    });
    return out.trim() === 'true';
  } catch {
    return false;
  }
}

export function getGitDiffSummary(dir, worker = null) {
  if (worker?.useWorktree) {
    if (!worker.worktreePath) {
      return {
        isGit: true,
        cwd: dir,
        isWorktree: true,
        error: '该 Worker 的隔离 worktree 路径尚未确认，拒绝回退读取主工作区 diff',
      };
    }
    if (worker.worktreeVerified === false) {
      return {
        isGit: true,
        cwd: dir,
        inspectPath: worker.worktreePath,
        isWorktree: true,
        error: '该 Worker 的 worktree 归属未经验证，拒绝读取 diff',
      };
    }
    if (!existsSync(worker.worktreePath)) {
      return {
        isGit: true,
        cwd: dir,
        inspectPath: worker.worktreePath,
        isWorktree: true,
        error: `隔离 worktree 目录已不存在: ${worker.worktreePath}（拒绝回退读取主工作区）`,
      };
    }
  }
  const inspectDir =
    worker?.worktreePath && existsSync(worker.worktreePath) ? worker.worktreePath : dir;

  if (!inspectDir || !existsSync(inspectDir)) {
    return { isGit: false, error: `目录不存在: ${inspectDir}` };
  }
  if (!isGitRepo(inspectDir)) {
    return { isGit: false, cwd: inspectDir, status: '', stat: '', diff: '' };
  }
  const safeGitPrefix = [
    '-C',
    inspectDir,
    '--no-optional-locks',
    '-c',
    'core.fsmonitor=false',
    '-c',
    'diff.external=',
  ];
  const runGit = (args) => {
    return execFileSync('git', [...safeGitPrefix, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 5000,
    }).trimEnd();
  };
  try {
    const hasHead = (() => {
      try {
        execFileSync('git', [...safeGitPrefix, 'rev-parse', '--verify', 'HEAD'], {
          stdio: ['ignore', 'ignore', 'ignore'],
          timeout: 3000,
        });
        return true;
      } catch {
        return false;
      }
    })();
    const baseRef = worker?.baseCommit && hasHead ? worker.baseCommit : 'HEAD';
    const branch = hasHead ? runGit(['rev-parse', '--abbrev-ref', 'HEAD']) : '(no commits)';
    const status = runGit(['status', '--short']);
    const stat = hasHead
      ? runGit(['diff', '--no-ext-diff', '--no-textconv', '--stat', baseRef])
      : runGit(['diff', '--no-ext-diff', '--no-textconv', '--stat', '--cached']);
    let diff = hasHead
      ? runGit(['diff', '--no-ext-diff', '--no-textconv', baseRef])
      : [
          runGit(['diff', '--no-ext-diff', '--no-textconv', '--cached']),
          runGit(['diff', '--no-ext-diff', '--no-textconv']),
        ]
          .filter(Boolean)
          .join('\n');
    if (diff.length > 16000) {
      diff = `${diff.slice(0, 16000)}\n\n... (diff 已截断，共 ${diff.length} 字符)`;
    }
    const worktrees = listGitWorktrees(dir || inspectDir);
    return {
      isGit: true,
      cwd: dir || inspectDir,
      inspectPath: inspectDir,
      isWorktree: Boolean(worker?.worktreePath && resolve(inspectDir) === resolve(worker.worktreePath)),
      branch,
      status,
      stat,
      diff,
      worktrees,
    };
  } catch (err) {
    return {
      isGit: true,
      cwd: dir || inspectDir,
      inspectPath: inspectDir,
      error: `Git 检查失败: ${err?.stderr?.toString?.() || err?.message || String(err)}`,
    };
  }
}

let cachedLoginStatus = { value: '', state: 'checking', checkedAt: 0 };
let loginRefreshInFlight = false;
const LOGIN_CACHE_TTL_MS = 30_000;

function parseLoginProbeResult(stdout, stderr, exitCode, err) {
  const combined = [stdout, stderr]
    .filter(Boolean)
    .join('\n')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !isBenignConfigWarning(l))
    .join(' ');
  const isExplicitLoggedOut = /\bnot\s+logged\s+in\b/i.test(combined);
  const isExplicitLoggedIn = !isExplicitLoggedOut && /\blogged\s+in\b/i.test(combined);

  if (isExplicitLoggedIn) {
    return { value: combined, state: 'logged_in' };
  }
  if (isExplicitLoggedOut) {
    return { value: combined, state: 'logged_out' };
  }
  if (err) {
    return { value: combined || String(err.message || 'Not checked').trim(), state: 'logged_out' };
  }
  if (exitCode === 0) {
    return { value: combined || 'Logged in', state: 'logged_in' };
  }
  return { value: combined || `Not logged in (exit ${exitCode ?? 'unknown'})`, state: 'logged_out' };
}

function scheduleAsyncLoginRefresh() {
  if (loginRefreshInFlight) return;
  loginRefreshInFlight = true;
  try {
    const { bin, args } = codexCommand(['login', 'status']);
    execFile(
      bin,
      args,
      { encoding: 'utf8', timeout: 4000, windowsHide: true },
      (err, stdout, stderr) => {
        loginRefreshInFlight = false;
        const exitCode = err && typeof err.code === 'number' ? err.code : err ? 1 : 0;
        const parsed = parseLoginProbeResult(stdout, stderr, exitCode, err);
        cachedLoginStatus = { ...parsed, checkedAt: Date.now() };
      }
    );
  } catch {
    loginRefreshInFlight = false;
  }
}

function readCachedLoginStatus(force = false) {
  const now = Date.now();
  const hasCache = Boolean(cachedLoginStatus.value);
  const isFresh = hasCache && now - cachedLoginStatus.checkedAt < LOGIN_CACHE_TTL_MS;
  if (!force && isFresh) {
    return cachedLoginStatus;
  }
  // 若已有旧缓存且非强制检查，立即返回旧值并在后台异步刷新，避免阻塞 MCP 线程
  if (!force && hasCache) {
    scheduleAsyncLoginRefresh();
    return cachedLoginStatus;
  }
  try {
    const { bin, args } = codexCommand(['login', 'status']);
    const res = spawnSync(bin, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 3000,
      windowsHide: true,
    });
    const parsed = parseLoginProbeResult(res.stdout, res.stderr, res.status, res.error);
    cachedLoginStatus = { ...parsed, checkedAt: now };
  } catch (err) {
    cachedLoginStatus = {
      value: String(err?.stdout || err?.stderr || err?.message || 'Not checked').trim(),
      state: 'logged_out',
      checkedAt: now,
    };
  }
  return cachedLoginStatus;
}

export function getCodexMeta({ workers = null, forceLoginCheck = false } = {}) {
  const codexHome = process.env.CODEX_HOME || join(homedir(), '.codex');
  const prefs = loadPrefs();
  let defaultModel = prefs.defaultModel || 'gpt-6.2-sol';
  let defaultEffort = prefs.defaultEffort || 'high';
  let defaultSpeed = prefs.defaultSpeed ? normalizeSpeed(prefs.defaultSpeed) : '';

  const configPath = join(codexHome, 'config.toml');
  if (existsSync(configPath)) {
    try {
      const toml = readFileSync(configPath, 'utf8');
      if (!prefs.defaultModel) {
        const m = toml.match(/^\s*model\s*=\s*"([^"]+)"/m);
        if (m) defaultModel = m[1];
      }
      if (!prefs.defaultEffort) {
        const e = toml.match(/^\s*model_reasoning_effort\s*=\s*"([^"]+)"/m);
        if (e) defaultEffort = e[1];
      }
      if (!defaultSpeed) {
        const root = toml.split(/^[ \t]*\[/m, 1)[0];
        const s = root.match(/^[ \t]*service_tier[ \t]*=[ \t]*(?:"([^"\r\n]+)"|'([^'\r\n]+)')/m);
        if (s) defaultSpeed = normalizeSpeed(s[1] || s[2]);
      }
    } catch {
      // ignore
    }
  }
  if (!defaultSpeed) defaultSpeed = 'standard';

  let models = [];
  const cachePath = join(codexHome, 'models_cache.json');
  if (existsSync(cachePath)) {
    try {
      const cache = JSON.parse(readFileSync(cachePath, 'utf8'));
      models = (cache.models || [])
        .filter((m) => m && m.slug && m.slug !== 'codex-auto-review')
        .map((m) => ({
          slug: m.slug,
          displayName: m.display_name || m.slug,
          description: m.description || '',
          defaultEffort: m.default_reasoning_level || 'medium',
          efforts: (m.supported_reasoning_levels || []).map((lvl) => ({
            effort: lvl.effort,
            description: lvl.description || '',
          })),
          serviceTiers: Array.isArray(m.service_tiers)
            ? m.service_tiers
                .filter((t) => t && t.id)
                .map((t) => ({
                  id: String(t.id),
                  name: String(t.name || t.id),
                  description: String(t.description || ''),
                }))
            : [],
        }));
    } catch {
      // ignore
    }
  }
  if (models.length === 0) {
    models = [
      {
        slug: defaultModel,
        displayName: defaultModel,
        description: 'Default Codex model',
        defaultEffort,
        efforts: [
          { effort: 'low', description: '快速响应' },
          { effort: 'medium', description: '均衡速度与深度' },
          { effort: 'high', description: '复杂任务深度推理' },
          { effort: 'max', description: '最大推理深度' },
        ],
        serviceTiers: [{ id: 'priority', name: 'Fast', description: '2x speed' }],
      },
    ];
  }

  const workspaceSet = new Set();
  if (prefs.defaultCwd && existsSync(prefs.defaultCwd)) {
    workspaceSet.add(prefs.defaultCwd);
  }
  const knownWorkers = Array.isArray(workers) ? workers : listWorkers();
  for (const w of knownWorkers) {
    if (w.cwd && existsSync(w.cwd)) workspaceSet.add(w.cwd);
  }
  const globalStatePath = join(codexHome, '.codex-global-state.json');
  if (existsSync(globalStatePath)) {
    try {
      const gs = JSON.parse(readFileSync(globalStatePath, 'utf8'));
      const savedRoots = gs['electron-saved-workspace-roots'] || gs['active-workspace-roots'] || [];
      if (Array.isArray(savedRoots)) {
        for (const root of savedRoots.slice(0, 8)) {
          if (typeof root === 'string' && existsSync(root)) workspaceSet.add(root);
        }
      }
    } catch {
      // ignore
    }
  }
  if (existsSync(DEFAULT_SCRATCH_DIR)) workspaceSet.add(DEFAULT_SCRATCH_DIR);

  const loginProbe = readCachedLoginStatus(forceLoginCheck);
  const autoHandoff =
    prefs.autoHandoff === 'off' ||
    prefs.autoHandoff === 'sidebar' ||
    prefs.autoHandoff === 'all' ||
    prefs.autoHandoff === 'cwd'
      ? prefs.autoHandoff
      : 'cwd';

  return {
    codexBin: resolveCodexBin(),
    loginStatus: loginProbe.value,
    loginState: loginProbe.state,
    defaultModel,
    defaultEffort,
    defaultSpeed,
    defaultCwd: [...workspaceSet][0] || homedir(),
    autoHandoff,
    workspaces: [...workspaceSet],
    models,
  };
}

function isBenignConfigWarning(message) {
  const text = String(message || '');
  return (
    text.includes('unrecognized configuration setting') ||
    text.includes('suppress_unstable_features_warning') ||
    text.includes('skills scan reached its traversal limit') ||
    text.includes('Reading additional input from stdin')
  );
}

function buildCodexArgs({
  mode = 'exec',
  reviewTarget = 'uncommitted',
  baseBranch = '',
  commitSha = '',
  prompt = '',
  threadId,
  cwd,
  model,
  effort,
  speed = '',
  sandbox = 'workspace-write',
  useWorktree = false,
  images = [],
  skipGitCheck = false,
  outputSchemaPath = '',
}) {
  const normalizedSpeed = normalizeSpeed(speed);
  const serviceTier = normalizedSpeed === 'standard' ? 'default' : normalizedSpeed;
  const serviceTierConfig = `service_tier="${serviceTier}"`;
  if (mode === 'review') {
    const args = ['exec', '-s', 'read-only'];
    if (cwd) args.push('-C', cwd);
    args.push('review', '--json');
    if (skipGitCheck) args.push('--skip-git-repo-check');
    if (model) args.push('-m', model);
    if (effort) args.push('-c', `model_reasoning_effort="${effort}"`);
    args.push('-c', serviceTierConfig);

    if (reviewTarget === 'base') {
      if (!baseBranch) throw new Error('reviewTarget=base 时必须提供 baseBranch');
      args.push('--base', baseBranch);
    } else if (reviewTarget === 'commit') {
      if (!commitSha) throw new Error('reviewTarget=commit 时必须提供 commitSha');
      args.push('--commit', commitSha);
    } else if (reviewTarget === 'custom') {
      if (!prompt) throw new Error('reviewTarget=custom 时必须提供 prompt');
      args.push('--', prompt);
    } else if (reviewTarget === 'uncommitted') {
      if (prompt) throw new Error('codex exec review 不支持同时传递 --uncommitted 与自定义 prompt');
      args.push('--uncommitted');
    } else {
      throw new Error(`非法的 reviewTarget: ${reviewTarget}`);
    }
    return args;
  }

  if (!ALLOWED_SANDBOXES.has(sandbox)) {
    throw new Error(`非法的沙盒模式: ${sandbox}`);
  }

  const args = ['exec'];
  if (sandbox === 'read-only') {
    args.push('-s', 'read-only');
  } else if (sandbox === 'danger-full-access') {
    args.push('-s', 'danger-full-access');
  } else {
    args.push('--approve-for-me');
  }
  if (!threadId && cwd) {
    args.push('-C', cwd);
  }
  if (threadId) {
    args.push('resume');
  }
  args.push('--json');
  if (skipGitCheck) args.push('--skip-git-repo-check');
  if (useWorktree && !skipGitCheck) args.push('--worktree');
  if (model) args.push('-m', model);
  if (effort) args.push('-c', `model_reasoning_effort="${effort}"`);
  args.push('-c', serviceTierConfig);
  if (outputSchemaPath) args.push('--output-schema', outputSchemaPath);
  for (const img of images) {
    if (img) args.push('-i', img);
  }
  if (threadId) {
    args.push('--', threadId, prompt);
  } else {
    args.push('--', prompt);
  }
  return args;
}

function appendEvent(worker, event) {
  worker.events = [...(worker.events || []).slice(-49), { ...event, ts: new Date().toISOString() }];
}

function isStringArray(arr) {
  return Array.isArray(arr) && arr.every((v) => typeof v === 'string');
}

function tryParseStructuredReport(text, expectStructured = false) {
  if (!text || !expectStructured) return null;
  try {
    const obj = JSON.parse(text);
    if (
      obj &&
      typeof obj === 'object' &&
      !Array.isArray(obj) &&
      ['completed', 'partial', 'blocked'].includes(obj.status) &&
      typeof obj.summary === 'string' &&
      isStringArray(obj.modifiedFiles) &&
      isStringArray(obj.commandsRun) &&
      typeof obj.checksPassed === 'boolean' &&
      isStringArray(obj.blockers)
    ) {
      return obj;
    }
  } catch {
    // not valid structured report JSON
  }
  return null;
}

function handleJsonEvent(worker, line) {
  let evt;
  try {
    evt = JSON.parse(line);
  } catch {
    return false;
  }

  if (evt.type === 'thread.started' && evt.thread_id) {
    worker.threadId = evt.thread_id;
    appendEvent(worker, { type: 'thread', text: `会话已建立 (${evt.thread_id.slice(0, 8)})` });
    return true;
  }

  if (evt.type === 'turn.started') {
    appendEvent(worker, { type: 'turn', text: 'Codex 正在思考与执行…' });
    return true;
  }

  if (evt.type === 'turn.completed') {
    if (evt.usage) {
      worker.usage = evt.usage;
      const prev = worker.totalUsage || {
        input_tokens: 0,
        cached_input_tokens: 0,
        output_tokens: 0,
        reasoning_output_tokens: 0,
      };
      worker.totalUsage = {
        input_tokens: (prev.input_tokens || 0) + (evt.usage.input_tokens || 0),
        cached_input_tokens: (prev.cached_input_tokens || 0) + (evt.usage.cached_input_tokens || 0),
        output_tokens: (prev.output_tokens || 0) + (evt.usage.output_tokens || 0),
        reasoning_output_tokens:
          (prev.reasoning_output_tokens || 0) + (evt.usage.reasoning_output_tokens || 0),
      };
      try {
        recordUsageStats(worker.model, evt.usage);
      } catch {
        // ignore usage ledger write error
      }
      // 仅把本轮 usage 挂到本轮产生的 assistant 消息上
      if (Array.isArray(worker.messages)) {
        for (let i = worker.messages.length - 1; i >= 0; i--) {
          if (worker.messages[i].role === 'assistant' && worker.messages[i].turnId === worker.turnId) {
            worker.messages[i].usage = evt.usage;
            break;
          }
        }
      }
    }
    appendEvent(worker, { type: 'turn_done', text: '本轮执行完成' });
    return true;
  }

  if (evt.type === 'turn.failed') {
    const msg = evt.error?.message || evt.message || '本轮执行失败';
    worker.error = msg;
    appendEvent(worker, { type: 'error', text: msg });
    return true;
  }

  if (evt.type === 'error') {
    const msg = evt.message || evt.error?.message || JSON.stringify(evt);
    if (!isBenignConfigWarning(msg)) {
      worker.error = msg;
      appendEvent(worker, { type: 'error', text: msg });
    }
    return true;
  }

  if (evt.type === 'item.completed' && evt.item) {
    const item = evt.item;
    if (item.type === 'error') {
      if (!isBenignConfigWarning(item.message)) {
        worker.error = item.message || '执行出错';
        appendEvent(worker, { type: 'error', text: worker.error });
      }
      return true;
    }

    if (item.type === 'agent_message' && item.text) {
      worker.lastMessage = item.text;
      const structured = tryParseStructuredReport(item.text, Boolean(worker.expectStructuredReport));
      if (structured) {
        worker.structuredReport = structured;
        if (structured.modifiedFiles.length) {
          const merged = new Set([...(worker.changedFiles || []), ...structured.modifiedFiles]);
          worker.changedFiles = [...merged];
        }
      }
      worker.messages = [
        ...(worker.messages || []),
        {
          id: randomUUID().slice(0, 8),
          turnId: worker.turnId || null,
          role: 'assistant',
          text: structured
            ? `${structured.summary}\n\n- 状态: \`${structured.status}\` · 检查通过: \`${
                structured.checksPassed ? '是' : '否'
              }\`${
                structured.modifiedFiles.length
                  ? `\n- 变更文件: ${structured.modifiedFiles.map((f) => `\`${f}\``).join(', ')}`
                  : ''
              }${
                structured.blockers.length
                  ? `\n- 阻塞项: ${structured.blockers.join('; ')}`
                  : ''
              }`
            : item.text,
          model: worker.model,
          effort: worker.effort,
          ts: new Date().toISOString(),
        },
      ];
      appendEvent(worker, { type: 'reply', text: '收到 Codex 回复' });
      return true;
    }

    if (item.type === 'command_execution') {
      const cmdText = item.command || item.cmd || '运行命令';
      appendEvent(worker, {
        type: 'cmd',
        text: `${cmdText} (exit ${item.exit_code ?? '?'})`,
      });
      return true;
    }

    if (item.type === 'file_change') {
      const changes = Array.isArray(item.changes) ? item.changes : [];
      const paths = changes.map((c) => c.path).filter(Boolean);
      if (paths.length > 0) {
        const merged = new Set([...(worker.changedFiles || []), ...paths]);
        worker.changedFiles = [...merged];
        appendEvent(worker, { type: 'files', text: `变更文件: ${paths.join(', ')}` });
      }
      return true;
    }

    if (item.type === 'reasoning' && item.text) {
      const summary = item.text.replace(/\s+/g, ' ').slice(0, 140);
      appendEvent(worker, { type: 'reasoning', text: summary });
      return true;
    }
  }

  return false;
}

/**
 * 准备 Worker 状态与参数（供后台 detached 守护或前台同步调度共用）。
 */
export function prepareCodexJob({
  workerId,
  title,
  prompt = '',
  cwd,
  model,
  effort,
  speed,
  sandbox,
  useWorktree,
  source = 'sidebar',
  images = [],
  resumeThreadId,
  mode = 'exec',
  reviewTarget = 'uncommitted',
  baseBranch = '',
  commitSha = '',
  outputSchemaPath = '',
  batchId = '',
}) {
  ensureDirs();
  const hasExplicitWorkerId = workerId !== undefined && workerId !== null && String(workerId).trim() !== '';
  const explicitSafeId = hasExplicitWorkerId ? sanitizeWorkerId(String(workerId).trim()) : null;

  const runPrepare = () => {
    const meta = getCodexMeta();
    const existing = explicitSafeId ? getWorker(explicitSafeId, { locked: true }) : null;
    if (hasExplicitWorkerId && !existing) {
      throw new Error(`Worker 不存在: ${workerId}`);
    }
    if (hasExplicitWorkerId && mode === 'review') {
      throw new Error('Review 模式不可复用已有 Worker，请新建独立审查任务');
    }
    if (hasExplicitWorkerId && resumeThreadId && existing.threadId && resumeThreadId !== existing.threadId) {
      throw new Error(`Worker ${existing.id} 已绑定会话 ${existing.threadId}，不可与不同的 --resume 线程混用`);
    }

    if (existing && existing.status === 'running') {
      const startedMs = Date.parse(existing.turnStartedAt || existing.updatedAt || existing.createdAt || '') || 0;
      const inStartupGrace = !existing.pid && !existing.daemonPid && Date.now() - startedMs <= 15000;
      if (isManagedCodexPid(existing.pid) || isManagedCodexPid(existing.daemonPid) || inStartupGrace) {
        throw new Error(`Worker ${existing.id} 正在执行中，请等待完成或先停止后再发送。`);
      }
    }

    const id = existing?.id || `w-${Date.now().toString(36)}-${randomUUID().slice(0, 4)}`;
    const rawCwd = cwd ? resolve(cwd) : '';
    if (existing?.threadId && rawCwd && ![existing.cwd, existing.worktreePath].some(
      (path) => path && normalizeDirForMatch(rawCwd) === normalizeDirForMatch(resolve(path))
    )) {
      throw new Error(`已建立会话的 Worker (${existing.id}) 不可切换工作目录，请新建 Worker 执行其他目录任务。`);
    }

    const effectiveCwd = existing?.cwd ? resolve(existing.cwd) : resolve(rawCwd || meta.defaultCwd || homedir());
    if (existsSync(effectiveCwd)) {
      if (!statSync(effectiveCwd).isDirectory()) {
        throw new Error(`工作目录不是有效文件夹: ${effectiveCwd}`);
      }
    } else if (mode === 'review') {
      throw new Error(`工作目录不存在，无法执行代码审查: ${effectiveCwd}`);
    } else {
      mkdirSync(effectiveCwd, { recursive: true });
    }

    const effectiveModel = model || existing?.model || meta.defaultModel;
    const effectiveEffort = effort || existing?.effort || meta.defaultEffort;
    const effectiveSpeed = normalizeSpeed(speed || existing?.speed || meta.defaultSpeed);
    const effectiveSandbox = mode === 'review' ? 'read-only' : sandbox || existing?.sandbox || 'workspace-write';
    if (!ALLOWED_SANDBOXES.has(effectiveSandbox)) {
      throw new Error(`非法的沙盒模式: ${effectiveSandbox}`);
    }
    if (source === 'sidebar' && !SIDEBAR_ALLOWED_SANDBOXES.has(effectiveSandbox)) {
      throw new Error(`侧边栏不允许以 ${effectiveSandbox} 沙盒模式启动或续聊，请新建受限会话`);
    }
    const isGit = isGitRepo(effectiveCwd);
    if (mode === 'review' && !isGit) {
      throw new Error(`当前目录不是 Git 仓库，无法执行代码审查: ${effectiveCwd}`);
    }
    if (existing?.threadId && useWorktree !== undefined && Boolean(useWorktree) !== Boolean(existing.useWorktree)) {
      throw new Error(`已建立会话的 Worker (${existing.id}) 不可切换 worktree 模式，请新建 Worker。`);
    }
    const effectiveWorktree =
      mode === 'review'
        ? false
        : existing
        ? Boolean(existing.useWorktree)
        : isGit && Boolean(useWorktree);
    const threadId = mode === 'review' ? null : resumeThreadId || existing?.threadId || null;

    if (existing?.useWorktree) {
      if (existing.worktreePath && existing.worktreeVerified === false) {
        throw new Error(`Worker ${existing.id} 的隔离 worktree 归属未经验证，为防止操作错误目录已阻止续聊。`);
      }
      if (existing.worktreePath && !existsSync(existing.worktreePath)) {
        throw new Error(`隔离 worktree 目录已不存在: ${existing.worktreePath}，为防止误操作主工作区，请新建 Worker。`);
      }
    }

    // 先校验参数合法性，避免创建孤儿 worktree 或落盘脏任务
    buildCodexArgs({
      mode,
      reviewTarget,
      baseBranch,
      commitSha,
      prompt,
      threadId,
      cwd: effectiveCwd,
      model: effectiveModel,
      effort: effectiveEffort,
      speed: effectiveSpeed,
      sandbox: effectiveSandbox,
      useWorktree: false,
      images,
      skipGitCheck: !isGit,
      outputSchemaPath: mode === 'review' ? '' : outputSchemaPath,
    });

    let managedWorktree = null;
    if (!existing && !threadId && effectiveWorktree) {
      managedWorktree = createManagedWorktree(effectiveCwd, id);
    }

    const activeWorktreePath = managedWorktree?.path || existing?.worktreePath || null;
    const activeWorktreeBranch = managedWorktree?.branch || existing?.worktreeBranch || null;
    const activeWorktreeVerified = managedWorktree
      ? true
      : existing?.worktreePath
      ? existing.worktreeVerified !== false
      : false;
    const spawnCwd =
      activeWorktreePath && existsSync(activeWorktreePath) ? activeWorktreePath : effectiveCwd;
    if (!statSync(spawnCwd).isDirectory()) {
      throw new Error(`执行目录不是有效文件夹: ${spawnCwd}`);
    }

    // 在受管 worktree 内直接以 -C <worktreePath> 运行 Codex，无需再传 --worktree，彻底消除并发归属竞态
    const args = buildCodexArgs({
      mode,
      reviewTarget,
      baseBranch,
      commitSha,
      prompt,
      threadId,
      cwd: spawnCwd,
      model: effectiveModel,
      effort: effectiveEffort,
      speed: effectiveSpeed,
      sandbox: effectiveSandbox,
      useWorktree: false,
      images,
      skipGitCheck: !isGit,
      outputSchemaPath: mode === 'review' ? '' : outputSchemaPath,
    });

    // 新建侧栏会话记住模型和目录。响应速度仅通过显式设置保存。
    if (source === 'sidebar' && mode !== 'review' && !existing) {
      savePrefs({
        defaultModel: effectiveModel,
        defaultEffort: effectiveEffort,
        defaultCwd: effectiveCwd,
      });
    }

    const now = new Date().toISOString();
    const turnId = randomUUID().slice(0, 8);
    let baseCommit = managedWorktree?.baseCommit || existing?.baseCommit || null;
    if (!baseCommit && isGit) {
      try {
        baseCommit = execFileSync(
          'git',
          ['-C', spawnCwd, '--no-optional-locks', 'rev-parse', 'HEAD'],
          { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 }
        ).trim();
      } catch {
        baseCommit = null;
      }
    }

    const displayPrompt =
      mode === 'review'
        ? `[Code Review · ${reviewTarget}${baseBranch ? ` ${baseBranch}` : ''}${commitSha ? ` ${commitSha}` : ''}] ${
            prompt || '审查代码改动中的潜在缺陷与竞态'
          }`
        : prompt;

    const defaultTitle =
      mode === 'review'
        ? `Review (${shortTitleFromCwd(effectiveCwd)})`
        : prompt.replace(/\s+/g, ' ').slice(0, 36) || `Worker ${id}`;

    const worker = existing || {
      id,
      title: title || defaultTitle,
      mode,
      source,
      cwd: effectiveCwd,
      baseCommit,
      worktreePath: activeWorktreePath,
      worktreeBranch: activeWorktreeBranch,
      worktreeVerified: activeWorktreeVerified,
      worktreeManaged: Boolean(managedWorktree?.managed),
      model: effectiveModel,
      effort: effectiveEffort,
      sandbox: effectiveSandbox,
      useWorktree: effectiveWorktree,
      threadId: null,
      status: 'running',
      pid: null,
      daemonPid: null,
      messages: [],
      events: [],
      changedFiles: [],
      artifacts: [],
      structuredReport: null,
      usage: null,
      lastMessage: '',
      error: null,
      createdAt: now,
      updatedAt: now,
    };

    worker.title = title || worker.title;
    worker.mode = mode;
    worker.cwd = effectiveCwd;
    worker.baseCommit = worker.baseCommit || baseCommit;
    if (activeWorktreePath) {
      worker.worktreePath = activeWorktreePath;
      worker.worktreeBranch = activeWorktreeBranch;
      worker.worktreeVerified = activeWorktreeVerified;
      if (managedWorktree?.managed) {
        worker.worktreeManaged = true;
      }
    }
    worker.model = effectiveModel;
    worker.effort = effectiveEffort;
    worker.speed = effectiveSpeed;
    worker.sandbox = effectiveSandbox;
    worker.useWorktree = effectiveWorktree;
    worker.batchId = String(batchId || '').trim() || worker.batchId || null;
    worker.turnId = turnId;
    worker.expectStructuredReport = Boolean(outputSchemaPath && mode !== 'review');
    worker.structuredReport = null;
    worker.lastMessage = '';
    worker.exitCode = null;
    worker.usage = null;
    worker.status = 'running';
    worker.turnStartedAt = now;
    worker.error = null;
    worker.updatedAt = now;
    worker.messages = [
      ...(worker.messages || []),
      {
        id: randomUUID().slice(0, 8),
        turnId,
        role: 'user',
        text: displayPrompt,
        source,
        ts: now,
      },
    ];
    appendEvent(worker, {
      type: 'start',
      text:
        mode === 'review'
          ? `启动代码审查 (${effectiveModel} / ${effectiveEffort})`
          : threadId
          ? `续聊执行 (${effectiveModel} / ${effectiveEffort})`
          : `新建执行 (${effectiveModel} / ${effectiveEffort}${effectiveWorktree ? ' / worktree' : ''})`,
    });
    if (managedWorktree) {
      appendEvent(worker, {
        type: 'worktree',
        text: `隔离 worktree: ${managedWorktree.branch}`,
      });
    }
    saveWorker(worker);

    return {
      id,
      turnId,
      args,
      cwd: effectiveCwd,
      spawnCwd,
      logFile: workerLogPath(id),
      isWorktree: effectiveWorktree,
      beforeWorktrees: [],
    };
  };

  if (explicitSafeId) {
    return withFileLock(`worker-${explicitSafeId}`, runPrepare);
  }
  return runPrepare();
}

function shortTitleFromCwd(p) {
  const segs = String(p || '')
    .split(/[\\/]+/)
    .filter(Boolean);
  return segs[segs.length - 1] || 'repo';
}

function syncAndValidateTurnOwnership(worker, expectedTurnId) {
  const latestOnDisk = readWorkerRaw(worker.id);
  if (!latestOnDisk) {
    return { aborted: true, reason: 'deleted', stoppedExternally: false };
  }
  if (expectedTurnId && latestOnDisk.turnId && latestOnDisk.turnId !== expectedTurnId) {
    return { aborted: true, reason: 'superseded', stoppedExternally: false };
  }
  if (latestOnDisk.title) {
    worker.title = latestOnDisk.title;
  }
  if (Array.isArray(latestOnDisk.changedFiles) && latestOnDisk.changedFiles.length) {
    worker.changedFiles = [...new Set([...(worker.changedFiles || []), ...latestOnDisk.changedFiles])];
  }
  if (latestOnDisk.status === 'stopped') {
    worker.status = 'stopped';
    worker.pid = null;
    worker.daemonPid = null;
    worker.error = null;
    if (latestOnDisk.events?.length) {
      worker.events = latestOnDisk.events;
    }
    return { aborted: false, reason: 'stopped', stoppedExternally: true };
  }
  return { aborted: false, reason: null, stoppedExternally: false };
}

export function recordDaemonStartupError(id, turnId, message) {
  if (!id) return;
  const safeId = sanitizeWorkerId(id);
  withFileLock(`worker-${safeId}`, () => {
    const worker = readWorkerRaw(safeId);
    if (!worker) return;
    if (turnId && worker.turnId && worker.turnId !== turnId) return;
    worker.status = 'error';
    worker.pid = null;
    worker.daemonPid = null;
    worker.error = message || '后台守护进程启动失败';
    worker.updatedAt = new Date().toISOString();
    appendEvent(worker, { type: 'error', text: worker.error });
    saveWorker(worker);
  });
}

function commitWorkerStateLocked(worker, turnId, mutateFn = null) {
  const safeId = sanitizeWorkerId(worker.id);
  return withFileLock(`worker-${safeId}`, () => {
    const ownership = syncAndValidateTurnOwnership(worker, turnId);
    if (ownership.aborted) {
      return ownership;
    }
    if (mutateFn) {
      mutateFn(ownership);
    }
    if (!ownership.stoppedExternally || mutateFn) {
      worker.updatedAt = new Date().toISOString();
      saveWorker(worker);
    }
    return ownership;
  });
}

/**
 * 实际执行 Codex 子进程并实时落盘状态（供 worker-daemon.mjs 与 dispatch.mjs 共用）。
 */
export function executeCodexJob(spec, { recordDaemonPid = false } = {}) {
  const { id, turnId, args, cwd, spawnCwd, logFile, isWorktree, beforeWorktrees = [] } = spec;
  const worker = readWorkerRaw(id);
  if (!worker) {
    throw new Error(`Worker state missing for ${id}`);
  }
  if (turnId && worker.turnId && worker.turnId !== turnId) {
    return Promise.resolve(worker);
  }
  if (worker.status === 'stopped') {
    return Promise.resolve(worker);
  }

  const now = new Date().toISOString();
  const logWriter = createLogWriter(logFile);
  const safeWriteLog = (chunk) => {
    if (!existsSync(workerJsonPath(id))) return;
    logWriter.write(chunk);
  };
  let command;
  try {
    command = codexCommand(args);
  } catch (err) {
    safeWriteLog(`${err.message}\n`);
    recordDaemonStartupError(id, turnId, err.message);
    return Promise.resolve(getWorker(id) || worker);
  }
  safeWriteLog(
    `\n=== [${now}] ${command.bin} ${command.args.map((a) => JSON.stringify(a)).join(' ')} ===\n`
  );

  const runDir = spawnCwd && existsSync(spawnCwd) ? spawnCwd : cwd;
  const child = spawn(command.bin, command.args, {
    cwd: runDir,
    env: { ...process.env },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  commitWorkerStateLocked(worker, turnId, ({ stoppedExternally }) => {
    if (!stoppedExternally) {
      worker.pid = child.pid || null;
      if (recordDaemonPid) {
        worker.daemonPid = process.pid;
      }
    }
  });

  let stderrBuf = '';
  const rl = createInterface({ input: child.stdout });
  rl.on('line', (line) => {
    safeWriteLog(`${line}\n`);
    if (handleJsonEvent(worker, line)) {
      if (isWorktree && (!worker.worktreePath || !worker.worktreeVerified)) {
        const wt = detectWorkerWorktree(worker);
        if (wt && wt.verified && (wt.path !== worker.worktreePath || !worker.worktreeVerified)) {
          const prevPath = worker.worktreePath;
          worker.worktreePath = wt.path;
          worker.worktreeBranch = wt.branch;
          worker.worktreeVerified = true;
          if (!prevPath || prevPath !== wt.path) {
            appendEvent(worker, {
              type: 'worktree',
              text: `隔离 worktree: ${wt.branch || basename(wt.path)}`,
            });
          }
        }
      }
      commitWorkerStateLocked(worker, turnId);
    }
  });

  child.stderr.on('data', (chunk) => {
    const text = chunk.toString('utf8');
    stderrBuf = (stderrBuf + text).slice(-MAX_STDERR_BUF_CHARS);
    safeWriteLog(text);
  });

  return new Promise((resolveDone) => {
    child.on('error', (err) => {
      commitWorkerStateLocked(worker, turnId, ({ stoppedExternally }) => {
        if (!stoppedExternally) {
          worker.status = 'error';
          worker.error = err.message;
          appendEvent(worker, { type: 'error', text: err.message });
        }
        worker.pid = null;
        worker.daemonPid = null;
      });
      resolveDone(getWorker(id) || worker);
    });

    child.on('close', (code, signal) => {
      rl.close();
      commitWorkerStateLocked(worker, turnId, ({ stoppedExternally }) => {
        if (worker.status === 'stopped' || stoppedExternally) {
          worker.status = 'stopped';
          worker.pid = null;
          worker.daemonPid = null;
          worker.error = null;
          return;
        }

        if (isWorktree && (!worker.worktreePath || !worker.worktreeVerified)) {
          const wt = detectWorkerWorktree(worker);
          if (wt && wt.verified) {
            worker.worktreePath = wt.path;
            worker.worktreeBranch = wt.branch;
            worker.worktreeVerified = true;
          }
        }

        worker.pid = null;
        worker.daemonPid = null;
        worker.exitCode = code;
        if (code === 0) {
          worker.status = 'done';
        } else {
          worker.status = 'error';
          if (!worker.error) {
            const cleanErr = stderrBuf
              .split(/\r?\n/)
              .filter((l) => l.trim() && !isBenignConfigWarning(l))
              .slice(-6)
              .join('\n');
            worker.error = cleanErr || `Codex exited with code ${code ?? signal ?? 'unknown'}`;
          }
        }
      });
      resolveDone(getWorker(id) || worker);
    });
  });
}

/**
 * 以 detached 独立守护进程启动 Codex 任务（刷新或关闭 MCP Server 不会中断运行中的任务）。
 */
export function spawnDetachedCodexJob(options) {
  const spec = prepareCodexJob(options);
  const jobSpecPath = resolve(join(JOBS_DIR, `${spec.id}-${Date.now()}.json`));
  writeFileSync(jobSpecPath, JSON.stringify(spec, null, 2), { encoding: 'utf8', mode: 0o600 });

  const daemonScript = join(__dirname, 'worker-daemon.mjs');
  const daemon = spawn(process.execPath, [daemonScript, jobSpecPath], {
    cwd: spec.spawnCwd || spec.cwd,
    env: { ...process.env, CODEX_PANEL_DATA_DIR: DATA_DIR },
    detached: true,
    windowsHide: true,
    stdio: 'ignore',
  });
  daemon.on('error', (err) => {
    recordDaemonStartupError(spec.id, spec.turnId, err?.message || String(err));
  });
  daemon.unref();

  const safeId = sanitizeWorkerId(spec.id);
  const w = withFileLock(`worker-${safeId}`, () => {
    const latest = readWorkerRaw(safeId);
    if (latest && daemon.pid && !latest.daemonPid && !latest.pid && latest.turnId === spec.turnId) {
      latest.daemonPid = daemon.pid;
      saveWorker(latest);
    }
    return latest;
  });
  return getWorker(spec.id) || w;
}

/**
 * 同步等待模式（供 Gemini dispatch.mjs 调度脚本使用）。
 */
export function runCodexTurn(options) {
  const spec = prepareCodexJob(options);
  const done = executeCodexJob(spec, { recordDaemonPid: false });
  return { worker: getWorker(spec.id), done };
}

function normalizeDirForMatch(p) {
  const path = String(p || '').trim();
  const raw = IS_WIN ? path.replace(/\\/g, '/') : path;
  if (!raw) return '';
  const trimmed = raw.length > 1 ? raw.replace(/\/+$/, '') : raw;
  return IS_WIN ? trimmed.toLowerCase() : trimmed;
}

function resolveCanonicalProjectRoot(p) {
  const raw = String(p || '').trim();
  if (!raw) return '';
  let canonical = resolve(raw);
  if (existsSync(canonical)) {
    try {
      canonical = realpathSync(canonical);
    } catch {
      // ignore
    }
    try {
      const top = execFileSync(
        'git',
        ['-C', canonical, '--no-optional-locks', 'rev-parse', '--show-toplevel'],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000 }
      ).trim();
      if (top && existsSync(top)) {
        try {
          canonical = realpathSync(top);
        } catch {
          canonical = resolve(top);
        }
      }
    } catch {
      // not a git repo, keep canonical dir
    }
  }
  return normalizeDirForMatch(canonical);
}

export function isSameProjectPath(a, b) {
  const pa = resolveCanonicalProjectRoot(a);
  const pb = resolveCanonicalProjectRoot(b);
  if (!pa || !pb) return false;
  return pa === pb;
}

function sanitizePanelId(panelId) {
  const raw = String(panelId || '').trim();
  if (!raw || !/^[a-zA-Z0-9_-]{4,80}$/.test(raw)) return '';
  return raw;
}

function handoffLockPath(workerId, turnKey) {
  const hash = createHash('sha256')
    .update(`${String(workerId || '')}:${String(turnKey || '')}`)
    .digest('hex')
    .slice(0, 32);
  return join(HANDOFFS_DIR, `${hash}.lock`);
}

/**
 * 记录当前侧边栏/辅助栏面板实例的在线心跳与最近活跃时间，
 * 用于多对话同开时决定由哪一个面板实例接管自动通知。
 */
export function touchPanelPresence({
  panelId,
  cwd = '',
  visible = false,
  lastActiveAt = 0,
  canMessageHost = false,
} = {}) {
  const safeId = sanitizePanelId(panelId);
  if (!safeId) return;
  ensureDirs();
  const now = Date.now();
  const payload = {
    panelId: safeId,
    cwd: normalizeDirForMatch(cwd),
    visible: Boolean(visible),
    lastActiveAt: Number(lastActiveAt) || now,
    canMessageHost: Boolean(canMessageHost),
    heartbeatAt: now,
  };
  const target = join(PANELS_DIR, `${safeId}.json`);
  const tmp = `${target}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(payload), { encoding: 'utf8', mode: 0o600 });
    renameSync(tmp, target);
  } catch {
    try {
      unlinkSync(tmp);
    } catch {
      // ignore
    }
  }
}

function listRecentHostPanels(maxAgeMs = 15000) {
  ensureDirs();
  const now = Date.now();
  const result = [];
  let files = [];
  try {
    files = readdirSync(PANELS_DIR).filter((f) => f.endsWith('.json'));
  } catch {
    return result;
  }
  for (const file of files) {
    const full = join(PANELS_DIR, file);
    try {
      const parsed = JSON.parse(readFileSync(full, 'utf8'));
      const age = now - Number(parsed?.heartbeatAt || 0);
      if (age > 60000) {
        try {
          unlinkSync(full);
        } catch {
          // ignore
        }
        continue;
      }
      if (age <= maxAgeMs && parsed?.panelId && parsed?.canMessageHost) {
        result.push(parsed);
      }
    } catch {
      // ignore corrupted file
    }
  }
  return result;
}

function pruneOldHandoffLocks(maxAgeMs = 7 * 86400_000) {
  try {
    const now = Date.now();
    for (const file of readdirSync(HANDOFFS_DIR)) {
      if (!file.endsWith('.lock')) continue;
      const full = join(HANDOFFS_DIR, file);
      try {
        const st = statSync(full);
        if (now - st.mtimeMs > maxAgeMs) {
          unlinkSync(full);
        }
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }
}

/**
 * 跨面板实例原子认领自动通知权限：
 * - OS 级 O_CREAT | O_EXCL 锁文件确保同一 (workerId, turnKey) 全系统最多只会被自动发回 1 个对话。
 * - 若有更新/可见的同项目面板在线，则让位给更新的对话，避免发回旧对话。
 */
export function claimAutoHandoff({
  workerId,
  turnKey,
  panelId = '',
  workerCwd = '',
  visible = false,
  lastActiveAt = 0,
  force = false,
} = {}) {
  if (!workerId || !turnKey) {
    return { claimed: false, reason: 'invalid_params' };
  }
  ensureDirs();
  const lockFile = handoffLockPath(workerId, turnKey);
  const safePanelId = sanitizePanelId(panelId) || `anon_${process.pid}`;
  const now = Date.now();
  const myActiveAt = Number(lastActiveAt) || now;

  if (force) {
    try {
      writeFileSync(
        lockFile,
        JSON.stringify({ workerId, turnKey, panelId: safePanelId, manual: true, claimedAt: now }),
        { encoding: 'utf8', mode: 0o600 }
      );
    } catch {
      // ignore
    }
    return { claimed: true, reason: 'manual' };
  }

  if (existsSync(lockFile)) {
    return { claimed: false, reason: 'already_claimed' };
  }

  const peers = listRecentHostPanels(15000).filter(
    (p) => p.panelId !== safePanelId && (!workerCwd || !p.cwd || isSameProjectPath(workerCwd, p.cwd))
  );

  for (const peer of peers) {
    // 若当前面板不可见而有可见的同项目面板，让位给可见面板
    if (!visible && peer.visible) {
      return { claimed: false, reason: 'deferred_to_visible_panel' };
    }
    // 同可见性状态下，若对方最近活跃时间明显更新（说明对方是更新/承接任务的对话），让位
    if (Boolean(peer.visible) === Boolean(visible) && Number(peer.lastActiveAt || 0) > myActiveAt + 400) {
      return { claimed: false, reason: 'deferred_to_newer_panel' };
    }
  }

  let fd = null;
  try {
    fd = openSync(lockFile, 'wx', 0o600);
    writeFileSync(
      fd,
      JSON.stringify({ workerId, turnKey, panelId: safePanelId, claimedAt: now }),
      { encoding: 'utf8' }
    );
    closeSync(fd);
    fd = null;
    pruneOldHandoffLocks();
    return { claimed: true, reason: 'claimed' };
  } catch (err) {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // ignore
      }
    }
    if (err?.code === 'EEXIST') {
      return { claimed: false, reason: 'already_claimed' };
    }
    return { claimed: false, reason: err?.message || 'lock_error' };
  }
}

export function releaseAutoHandoff({ workerId, turnKey, panelId = '' } = {}) {
  if (!workerId || !turnKey) return { released: false };
  ensureDirs();
  const lockFile = handoffLockPath(workerId, turnKey);
  if (!existsSync(lockFile)) return { released: false };
  try {
    const data = JSON.parse(readFileSync(lockFile, 'utf8'));
    if (panelId && data?.panelId && data.panelId !== sanitizePanelId(panelId)) {
      return { released: false };
    }
    unlinkSync(lockFile);
    return { released: true };
  } catch {
    return { released: false };
  }
}
