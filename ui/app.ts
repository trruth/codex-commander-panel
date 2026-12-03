import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import { z } from 'zod';

type AutoHandoffMode = 'cwd' | 'all' | 'sidebar' | 'off';

interface EffortOption {
  effort: string;
  description: string;
}

interface ModelInfo {
  slug: string;
  displayName: string;
  description: string;
  defaultEffort: string;
  efforts: EffortOption[];
}

interface CodexMeta {
  loginStatus: string;
  loginState?: 'logged_in' | 'logged_out' | 'checking';
  defaultModel: string;
  defaultEffort: string;
  defaultCwd: string;
  autoHandoff?: AutoHandoffMode;
  workspaces: string[];
  models: ModelInfo[];
}

interface UsageStats {
  input_tokens?: number;
  cached_input_tokens?: number;
  output_tokens?: number;
  reasoning_output_tokens?: number;
}

interface UsageBucket extends UsageStats {
  turns?: number;
}

interface ModelUsageBucket extends UsageBucket {
  model: string;
}

interface UsageSummary {
  todayKey: string;
  today: UsageBucket;
  last7Days: UsageBucket;
  total: UsageBucket;
  byModel: ModelUsageBucket[];
  updatedAt?: string | null;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  source?: string;
  model?: string;
  effort?: string;
  usage?: UsageStats | null;
  ts: string;
}

interface WorkerEvent {
  type: string;
  text: string;
  ts: string;
}

interface ArtifactItem {
  path: string;
  name: string;
  kind: 'image' | 'file';
  size: number;
  mtimeMs: number;
  source: string;
}

interface Worker {
  id: string;
  title: string;
  mode?: 'exec' | 'review';
  source: 'gemini' | 'sidebar';
  cwd: string;
  worktreePath?: string | null;
  worktreeBranch?: string | null;
  model: string;
  effort: string;
  sandbox: string;
  useWorktree: boolean;
  threadId: string | null;
  turnId?: string;
  status: 'running' | 'done' | 'error' | 'stopped';
  turnStartedAt?: string;
  messages: ChatMessage[];
  events: WorkerEvent[];
  changedFiles: string[];
  artifacts?: ArtifactItem[];
  structuredReport?: {
    status: string;
    summary: string;
    modifiedFiles: string[];
    commandsRun: string[];
    checksPassed: boolean;
    blockers: string[];
  } | null;
  usage?: UsageStats | null;
  totalUsage?: UsageStats | null;
  lastMessage: string;
  error: string | null;
  updatedAt: string;
}

interface PanelState {
  meta: CodexMeta;
  workers: Worker[];
  activeWorkerId: string | null;
  usageSummary?: UsageSummary;
  logTail?: string;
}

const ICONS = {
  chart: '<svg class="icon" viewBox="0 0 24 24"><path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/></svg>',
  shield: '<svg class="icon" viewBox="0 0 24 24"><path d="M12 3l7 3v5c0 5-3.5 8.5-7 10-3.5-1.5-7-5-7-10V6l7-3z"/><path d="M9.5 12l1.8 1.8L15 10"/></svg>',
  refresh: '<svg class="icon" viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>',
  trash: '<svg class="icon" viewBox="0 0 24 24"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg>',
  plus: '<svg class="icon sm" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  edit: '<svg class="icon" viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
  diff: '<svg class="icon" viewBox="0 0 24 24"><path d="M12 3v18"/><path d="M5 8h4M7 6v4"/><path d="M15 16h4"/><rect x="3" y="3" width="18" height="18" rx="2"/></svg>',
  terminal: '<svg class="icon" viewBox="0 0 24 24"><path d="M4 17l6-5-6-5"/><path d="M12 19h8"/></svg>',
  folder: '<svg class="icon sm" viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/></svg>',
  sliders: '<svg class="icon sm" viewBox="0 0 24 24"><path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M2 14h4M10 8h4M18 16h4"/></svg>',
  zap: '<svg class="icon sm" viewBox="0 0 24 24"><path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z"/></svg>',
  send: '<svg class="icon sm" viewBox="0 0 24 24"><path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4 20-7z"/></svg>',
  stop: '<svg class="icon sm" viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none"/></svg>',
  chevronRight: '<svg class="icon sm" viewBox="0 0 24 24"><path d="M9 18l6-6-6-6"/></svg>',
  chevronDown: '<svg class="icon sm" viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>',
  sparkles: '<svg class="icon sm" viewBox="0 0 24 24"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/></svg>',
  wrench: '<svg class="icon sm" viewBox="0 0 24 24"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>',
};

const app = new App({ name: 'Codex Commander', version: '1.1.0' }, {});

let state: PanelState = {
  meta: {
    loginStatus: 'Checking...',
    defaultModel: 'gpt-6.2-sol',
    defaultEffort: 'high',
    defaultCwd: '',
    autoHandoff: 'cwd',
    workspaces: [],
    models: [],
  },
  workers: [],
  activeWorkerId: null,
};

let composingNew = false;
let showConfigDrawer = false;
let showUsageDrawer = false;
let confirmResetUsage = false;
let confirmResetTimer: number | null = null;
let confirmDeleteWorkerId: string | null = null;
let confirmDeleteTimer: number | null = null;
let selectedModel = '';
let selectedEffort = '';
let selectedCwd = '';
let selectedSandbox = 'workspace-write';
let selectedWorktree = true;
let showDiffDrawer = false;
let showLogDrawer = false;
let diffContent: {
  stat?: string;
  status?: string;
  diff?: string;
  branch?: string;
  inspectPath?: string;
  isWorktree?: boolean;
  worktrees?: Array<{ path: string; branch?: string }>;
  isGit?: boolean;
  error?: string;
} | null = null;
let canMessageHost = false;
let busySubmit = false;
let pollTimer: number | null = null;
let idlePollTimer: number | null = null;
let elapsedTimer: number | null = null;
let lastRenderedSignature = '';
let lastSyncedKey = '';
let renamingWorkerId: string | null = null;
let renameDraft = '';
let refreshInFlight = false;
let pendingManualRefresh = false;
let receivedToolResult = false;
let pinnedCwd = '';
let stateGeneration = 0;
let diffRequestSeq = 0;
let diffWorkerId: string | null = null;
let logWorkerId: string | null = null;
let lightboxArtifact: ArtifactItem | null = null;
let lightboxReturnFocusPath: string | null = null;
let lightboxReturnFocusId: string | null = null;
let toastText = '';
let toastTimer: number | null = null;
let autoHandoffMode: AutoHandoffMode = 'cwd';
let hasInitialWorkerSnapshot = false;

const expandedMsgIds = new Set<string>();
const expandedTimelineWorkerIds = new Set<string>();
const previousWorkerStates = new Map<string, { status: Worker['status']; turnKey: string }>();
const unreadCompletedWorkers = new Map<
  string,
  {
    status: 'done' | 'error';
    finishedAt: number;
    durationText: string;
    turnKey: string;
    tabUnread: boolean;
    bannerDismissed: boolean;
    autoNotified: boolean;
  }
>();
const autoHandedOffTurns = new Set<string>();
const pendingAutoHandoffTimers = new Map<string, number>();

const LIGHTBOX_FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function getLightboxFocusables(): HTMLElement[] {
  const backdrop = document.getElementById('lightbox-backdrop');
  if (!backdrop || typeof backdrop.querySelectorAll !== 'function') return [];
  return Array.from(backdrop.querySelectorAll<HTMLElement>(LIGHTBOX_FOCUSABLE_SELECTOR));
}

function openLightbox(artifact: ArtifactItem, triggerEl?: HTMLElement | null) {
  lightboxArtifact = artifact;
  lightboxReturnFocusPath = triggerEl?.dataset?.openLightbox || artifact.path;
  lightboxReturnFocusId = triggerEl?.id || null;
  render();
}

function closeLightbox() {
  if (!lightboxArtifact) return;
  const returnPath = lightboxReturnFocusPath;
  const returnId = lightboxReturnFocusId;
  lightboxArtifact = null;
  lightboxReturnFocusPath = null;
  lightboxReturnFocusId = null;
  render();
  let target: HTMLElement | null = null;
  if (returnPath && typeof document.querySelectorAll === 'function') {
    const candidates = Array.from(
      document.querySelectorAll<HTMLElement>('[data-artifact-path], [data-open-lightbox]')
    );
    target =
      candidates.find(
        (el) => el.dataset?.artifactPath === returnPath || el.dataset?.openLightbox === returnPath
      ) || null;
  }
  if (!target && returnId) {
    target = document.getElementById(returnId);
  }
  if (!target) {
    target = document.getElementById('refresh-btn') || document.getElementById('main-scroll');
  }
  target?.focus?.();
}

// 图片缩略图内存缓存 + 有界加载队列
const artifactPreviewCache = new Map<string, string>();
const artifactLoadingSet = new Set<string>();
const artifactFailedSet = new Set<string>();
const previewQueue: Array<{ item: ArtifactItem; workerId: string }> = [];
const MAX_PREVIEW_IN_FLIGHT = 2;

const draftPrompts = new Map<string, string>();
let draftNewTitle = '';

const AUX_PANE_RESULT_SCHEMA = z.object({ isError: z.boolean().optional() }).passthrough();

function currentDraftKey(): string {
  const w = activeWorker();
  return w ? w.id : 'NEW';
}

function artifactCacheKey(item: ArtifactItem): string {
  return `${item.path}:${item.mtimeMs || 0}`;
}

function esc(str: string): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(msg: string) {
  toastText = msg;
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  render();
  toastTimer = window.setTimeout(() => {
    toastText = '';
    render();
  }, 2400);
}

function renderInlineMd(text: string): string {
  const codeSpans: string[] = [];
  const withPlaceholders = esc(text).replace(/`([^`\n]+)`/g, (_m, code) => {
    const idx = codeSpans.push(`<code>${code}</code>`) - 1;
    return `\u0000CODE${idx}\u0000`;
  });
  return withPlaceholders
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*\n]+)\*/g, '<em>$1</em>')
    .replace(/\u0000CODE(\d+)\u0000/g, (_m, i) => codeSpans[Number(i)] || '');
}

function isTableSeparatorLine(line: string): boolean {
  return /^\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?$/.test(line.trim());
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

function renderMessageHtml(raw: string): string {
  const parts = String(raw || '').split(/```([a-zA-Z0-9_+-]*)\n?([\s\S]*?)```/g);
  let html = '';
  for (let i = 0; i < parts.length; i += 3) {
    const block = parts[i] || '';
    const lines = block.split(/\r?\n/);
    let listType: 'ul' | 'ol' | null = null;
    const closeList = () => {
      if (listType) {
        html += `</${listType}>`;
        listType = null;
      }
    };

    for (let li = 0; li < lines.length; li += 1) {
      const trimmed = lines[li].trim();
      if (!trimmed) {
        closeList();
        continue;
      }

      // Markdown table
      if (trimmed.includes('|') && li + 1 < lines.length && isTableSeparatorLine(lines[li + 1])) {
        closeList();
        const headers = splitTableRow(trimmed);
        li += 2;
        const rows: string[][] = [];
        while (li < lines.length && lines[li].trim().includes('|')) {
          rows.push(splitTableRow(lines[li]));
          li += 1;
        }
        li -= 1;
        html += `
          <div class="md-table-wrap">
            <table class="md-table">
              <thead><tr>${headers.map((h) => `<th>${renderInlineMd(h)}</th>`).join('')}</tr></thead>
              <tbody>${rows
                .map((r) => `<tr>${headers.map((_, idx) => `<td>${renderInlineMd(r[idx] || '')}</td>`).join('')}</tr>`)
                .join('')}</tbody>
            </table>
          </div>
        `;
        continue;
      }

      if (/^[-*_]{3,}$/.test(trimmed)) {
        closeList();
        html += '<hr />';
      } else if (/^[-*]\s+/.test(trimmed)) {
        if (listType !== 'ul') {
          closeList();
          html += '<ul>';
          listType = 'ul';
        }
        html += `<li>${renderInlineMd(trimmed.replace(/^[-*]\s+/, ''))}</li>`;
      } else if (/^\d+\.\s+/.test(trimmed)) {
        if (listType !== 'ol') {
          closeList();
          html += '<ol>';
          listType = 'ol';
        }
        html += `<li>${renderInlineMd(trimmed.replace(/^\d+\.\s+/, ''))}</li>`;
      } else {
        closeList();
        if (/^#{1,3}\s+/.test(trimmed)) {
          html += `<h3>${renderInlineMd(trimmed.replace(/^#{1,3}\s+/, ''))}</h3>`;
        } else if (/^>\s+/.test(trimmed)) {
          html += `<blockquote>${renderInlineMd(trimmed.replace(/^>\s+/, ''))}</blockquote>`;
        } else {
          html += `<p>${renderInlineMd(trimmed)}</p>`;
        }
      }
    }
    closeList();

    if (i + 2 < parts.length) {
      const lang = esc(parts[i + 1] || 'code');
      const code = parts[i + 2] || '';
      const encoded = encodeURIComponent(code);
      html += `
        <div class="code-wrap">
          <div class="code-head">
            <span>${lang}</span>
            <button type="button" class="btn btn-xs btn-ghost" data-copy-code="${encoded}">复制</button>
          </div>
          <pre>${esc(code)}</pre>
        </div>
      `;
    }
  }
  return html;
}

function renderHighlightedDiff(raw: string): string {
  return String(raw || '')
    .split(/\r?\n/)
    .map((line) => {
      let cls = '';
      if (line.startsWith('diff --git ') || line.startsWith('+++ ') || line.startsWith('--- ')) {
        cls = 'file';
      } else if (line.startsWith('@@')) {
        cls = 'hunk';
      } else if (line.startsWith('+')) {
        cls = 'add';
      } else if (line.startsWith('-')) {
        cls = 'del';
      } else if (line.startsWith('index ') || line.startsWith('检查路径:') || line.startsWith('活跃 Worktrees')) {
        cls = 'meta';
      }
      return `<span class="diff-line ${cls}">${esc(line || ' ')}</span>`;
    })
    .join('');
}

function formatTime(iso?: string): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function formatElapsed(iso?: string): string {
  if (!iso) return '0s';
  const sec = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}m${String(s).padStart(2, '0')}s` : `${s}s`;
}

function formatDuration(startIso?: string, endIso?: string): string {
  const startMs = startIso ? Date.parse(startIso) : NaN;
  const endMs = endIso ? Date.parse(endIso) : Date.now();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return '';
  const sec = Math.max(0, Math.floor((endMs - startMs) / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}m${String(s).padStart(2, '0')}s` : `${s}s`;
}

function workerTurnKey(w: Worker): string {
  return String(w.turnId || w.turnStartedAt || w.updatedAt || '');
}

function normalizeDirPath(p?: string): string {
  const raw = String(p || '').trim();
  if (!raw) return '';
  return raw.length > 1 ? raw.replace(/\/+$/, '') : raw;
}

function effectiveProjectCwd(): string {
  return normalizeDirPath(pinnedCwd || selectedCwd || state.meta.defaultCwd);
}

function isSameProjectCwd(workerCwd?: string, targetCwd?: string): boolean {
  const wPath = normalizeDirPath(workerCwd);
  const tPath = normalizeDirPath(targetCwd);
  if (!wPath || !tPath) return false;
  return wPath === tPath || wPath.startsWith(`${tPath}/`) || tPath.startsWith(`${wPath}/`);
}

function syncAutoHandoffFromMeta(meta?: CodexMeta | null) {
  const mode = meta?.autoHandoff;
  if (mode === 'cwd' || mode === 'all' || mode === 'sidebar' || mode === 'off') {
    autoHandoffMode = mode;
  }
}

function autoHandoffLabel(mode: AutoHandoffMode): string {
  if (mode === 'cwd') return '自动接管: 当前项目';
  if (mode === 'all') return '自动接管: 全部';
  if (mode === 'sidebar') return '自动接管: 仅面板';
  return '自动接管: 关';
}

function shouldAutoHandoff(w: Worker): boolean {
  if (!canMessageHost || autoHandoffMode === 'off') return false;
  if (autoHandoffMode === 'cwd') {
    return isSameProjectCwd(w.cwd, effectiveProjectCwd());
  }
  if (autoHandoffMode === 'sidebar') {
    return w.source === 'sidebar' && isSameProjectCwd(w.cwd, effectiveProjectCwd());
  }
  return true;
}

function cancelPendingAutoHandoff(workerId: string) {
  const timerId = pendingAutoHandoffTimers.get(workerId);
  if (timerId !== undefined) {
    window.clearTimeout(timerId);
    pendingAutoHandoffTimers.delete(workerId);
  }
}

function scheduleAutoHandoff(w: Worker, turnKey: string) {
  const dedupKey = `${w.id}:${turnKey}`;
  if (autoHandedOffTurns.has(dedupKey) || pendingAutoHandoffTimers.has(w.id)) {
    return;
  }
  const delayMs = w.source === 'sidebar' ? 350 : 2500;
  const timerId = window.setTimeout(async () => {
    pendingAutoHandoffTimers.delete(w.id);
    const latest = state.workers.find((x) => x.id === w.id);
    if (!latest || (latest.status !== 'done' && latest.status !== 'error')) return;
    const latestKey = `${latest.id}:${workerTurnKey(latest)}`;
    if (latestKey !== dedupKey || autoHandedOffTurns.has(dedupKey)) return;
    if (!shouldAutoHandoff(latest)) return;

    autoHandedOffTurns.add(dedupKey);
    const ok = await handleHandoffToGemini(latest, { auto: true });
    if (ok) {
      const notice = unreadCompletedWorkers.get(latest.id);
      if (notice && notice.turnKey === turnKey) {
        notice.autoNotified = true;
        render();
      }
    } else {
      autoHandedOffTurns.delete(dedupKey);
    }
  }, delayMs);
  pendingAutoHandoffTimers.set(w.id, timerId);
}

function detectWorkerTransitions(workers: Worker[]) {
  const currentIds = new Set(workers.map((w) => w.id));
  for (const existingId of Array.from(previousWorkerStates.keys())) {
    if (!currentIds.has(existingId)) {
      previousWorkerStates.delete(existingId);
      unreadCompletedWorkers.delete(existingId);
      cancelPendingAutoHandoff(existingId);
    }
  }

  if (!hasInitialWorkerSnapshot) {
    for (const w of workers) {
      previousWorkerStates.set(w.id, { status: w.status, turnKey: workerTurnKey(w) });
    }
    hasInitialWorkerSnapshot = true;
    return;
  }

  for (const w of workers) {
    const turnKey = workerTurnKey(w);
    const prev = previousWorkerStates.get(w.id);

    if (w.status === 'running') {
      unreadCompletedWorkers.delete(w.id);
      cancelPendingAutoHandoff(w.id);
    } else if (prev?.status === 'running' && (w.status === 'done' || w.status === 'error')) {
      const durationText = formatDuration(w.turnStartedAt, w.updatedAt);
      const isCurrentlyViewed = !composingNew && state.activeWorkerId === w.id;
      unreadCompletedWorkers.set(w.id, {
        status: w.status,
        finishedAt: Date.now(),
        durationText,
        turnKey,
        tabUnread: !isCurrentlyViewed,
        bannerDismissed: false,
        autoNotified: false,
      });
      const shortTitle = w.title.length > 22 ? `${w.title.slice(0, 22)}…` : w.title;
      showToast(
        `${w.status === 'done' ? '✓' : '✕'} ${shortTitle} ${w.status === 'done' ? '已完成' : '执行出错'}${
          durationText ? ` (${durationText})` : ''
        }`
      );
      if (shouldAutoHandoff(w)) {
        scheduleAutoHandoff(w, turnKey);
      }
    }

    previousWorkerStates.set(w.id, { status: w.status, turnKey });
  }
}

function shortPathName(p: string): string {
  if (!p) return '未设置目录';
  const segs = p.split('/').filter(Boolean);
  return segs[segs.length - 1] || p;
}

function resolveWorkerFilePath(w: Worker, filePath: string): string {
  if (!filePath) return '';
  if (filePath.startsWith('/')) return filePath;
  const base = (w.worktreePath || w.cwd || '').replace(/\/+$/, '');
  return base ? `${base}/${filePath.replace(/^\.\//, '')}` : filePath;
}

function formatCount(n?: number): string {
  const num = Number(n || 0);
  if (num >= 1000000) return `${(num / 1000000).toFixed(1)}M`;
  if (num >= 1000) return `${(num / 1000).toFixed(1)}k`;
  return String(num);
}

function formatUsageBadge(u?: UsageStats | null): string {
  if (!u || (!u.input_tokens && !u.output_tokens)) return '';
  const input = Number(u.input_tokens || 0);
  const cached = Number(u.cached_input_tokens || 0);
  const output = Number(u.output_tokens || 0);
  const cachePct = input > 0 && cached > 0 ? ` · 缓存${Math.round((cached / input) * 100)}%` : '';
  return `<span class="usage-pill" title="输入 ${input} / 命中缓存 ${cached} / 输出 ${output}">↑${formatCount(
    input
  )}${cachePct} · ↓${formatCount(output)}</span>`;
}

function formatBucketMetrics(b?: UsageBucket | null) {
  const input = Number(b?.input_tokens || 0);
  const cached = Number(b?.cached_input_tokens || 0);
  const output = Number(b?.output_tokens || 0);
  const turns = Number(b?.turns || 0);
  const total = input + output;
  const cachePct = input > 0 ? Math.round((cached / input) * 100) : 0;
  return { input, cached, output, turns, total, cachePct };
}

function renderUsageDrawerHtml(): string {
  if (!showUsageDrawer) return '';
  const summary = state.usageSummary;
  const today = formatBucketMetrics(summary?.today);
  const week = formatBucketMetrics(summary?.last7Days);
  const all = formatBucketMetrics(summary?.total);
  const models = summary?.byModel || [];

  const renderCard = (label: string, m: ReturnType<typeof formatBucketMetrics>) => `
    <div class="usage-card">
      <div class="usage-card-label">${label}</div>
      <div class="usage-card-value">${formatCount(m.total)}</div>
      <div class="usage-card-sub">↑${formatCount(m.input)} · ↓${formatCount(m.output)}</div>
      <div class="usage-card-meta">缓存 ${m.cachePct}% · ${m.turns} 轮</div>
    </div>
  `;

  const modelsHtml =
    models.length > 0
      ? `<div class="usage-models">
          ${models
            .slice(0, 6)
            .map((item) => {
              const m = formatBucketMetrics(item);
              return `
                <div class="usage-model-row">
                  <span class="usage-model-name" title="${esc(item.model)}">${esc(item.model)}</span>
                  <span class="usage-model-val">↑${formatCount(m.input)} · ↓${formatCount(m.output)} · 缓存${m.cachePct}% · ${m.turns}轮</span>
                </div>
              `;
            })
            .join('')}
        </div>`
      : '<div class="hint" style="padding:2px 0;">暂无历史调用记录</div>';

  return `
    <section class="usage-drawer">
      <div class="usage-drawer-head">
        <span>Codex Token 用量统计（持久累计）</span>
        <div class="action-bar">
          <button type="button" class="btn btn-xs ${confirmResetUsage ? 'btn-danger' : 'btn-ghost'}" id="reset-usage-btn">
            ${confirmResetUsage ? '确认重置?' : '重置'}
          </button>
          <button type="button" class="btn btn-xs btn-ghost" id="close-usage-btn">收起</button>
        </div>
      </div>
      <div class="usage-grid">
        ${renderCard('今日', today)}
        ${renderCard('近 7 天', week)}
        ${renderCard('累计总计', all)}
      </div>
      ${modelsHtml}
      <div class="hint">已完成会话自动保留最近 20 条（7 天内），删除或清空会话不影响历史用量统计。</div>
    </section>
  `;
}

function renderStructuredReportCard(w: Worker): string {
  const r = w.structuredReport;
  if (!r) return '';
  const passed = Boolean(r.checksPassed);
  const blockers = Array.isArray(r.blockers) ? r.blockers.filter(Boolean) : [];
  const commands = Array.isArray(r.commandsRun) ? r.commandsRun.filter(Boolean) : [];
  const files = Array.isArray(r.modifiedFiles) ? r.modifiedFiles.filter(Boolean) : [];
  const needsFix = !passed || blockers.length > 0 || w.status === 'error';

  return `
    <section class="report-card">
      <div class="report-head">
        <span class="report-head-left">
          <span class="badge ${passed ? 'badge-ok' : 'badge-warn'}">${passed ? '✓ 自检通过' : '! 需关注'}</span>
          <span>结构化交卷报告</span>
        </span>
        ${
          needsFix && w.status !== 'running'
            ? `<button type="button" class="btn btn-xs btn-danger" id="quick-fix-btn" title="让 Codex 立即修复未通过项或阻塞问题">${ICONS.wrench} 一键修复</button>`
            : ''
        }
      </div>
      <div class="report-body">
        ${r.summary ? `<p class="report-summary">${renderInlineMd(r.summary)}</p>` : ''}
        ${
          blockers.length > 0
            ? `<div class="report-blockers">
                <strong>阻塞 / 待确认项：</strong>
                ${blockers.map((b) => `<span>• ${esc(b)}</span>`).join('')}
              </div>`
            : ''
        }
        ${
          commands.length > 0
            ? `<div class="report-block">
                <span class="report-label">已执行验证 (${commands.length})</span>
                <div class="report-cmds">
                  ${commands.map((cmd) => `<div class="report-cmd">$ ${esc(cmd)}</div>`).join('')}
                </div>
              </div>`
            : ''
        }
        ${
          files.length > 0
            ? `<div class="report-block">
                <span class="report-label">改动文件 (${files.length})</span>
                <div class="files-row">
                  ${files
                    .map((f) => {
                      const abs = resolveWorkerFilePath(w, f);
                      return `<button type="button" class="file-chip" data-open-native="${esc(abs)}" title="${esc(abs)}">${esc(shortPathName(f))}</button>`;
                    })
                    .join('')}
                </div>
              </div>`
            : ''
        }
      </div>
    </section>
  `;
}

function renderTimelineCard(w: Worker): string {
  const events = w.events || [];
  if (events.length === 0) return '';
  const expanded = expandedTimelineWorkerIds.has(w.id);
  const latest = events[events.length - 1];
  return `
    <section class="timeline-card">
      <button type="button" class="timeline-toggle" id="toggle-timeline-btn">
        <span class="timeline-toggle-left">
          ${expanded ? ICONS.chevronDown : ICONS.chevronRight}
          <strong>执行轨迹 (${events.length} 步)</strong>
          ${!expanded && latest ? `<span class="timeline-preview">· ${esc(latest.text)}</span>` : ''}
        </span>
        <span class="hint">${expanded ? '收起' : '展开'}</span>
      </button>
      ${
        expanded
          ? `<div class="timeline-list">
              ${events
                .map(
                  (evt) => `
                    <div class="timeline-item">
                      <span class="live-event-text" title="${esc(evt.text)}">${esc(evt.text)}</span>
                      <span class="live-event-ts">${esc(formatTime(evt.ts))}</span>
                    </div>
                  `
                )
                .join('')}
            </div>`
          : ''
      }
    </section>
  `;
}

function activeWorker(): Worker | null {
  if (composingNew) return null;
  return state.workers.find((w) => w.id === state.activeWorkerId) || null;
}

function syncFormFromContext(force = false) {
  const w = activeWorker();
  const key = w ? w.id : 'NEW';
  if (!force && lastSyncedKey === key) {
    if (!selectedModel) selectedModel = state.meta.defaultModel;
    if (!selectedEffort) selectedEffort = state.meta.defaultEffort;
    if (!selectedCwd) selectedCwd = state.meta.defaultCwd;
    return;
  }
  lastSyncedKey = key;
  if (w) {
    selectedModel = w.model || state.meta.defaultModel;
    selectedEffort = w.effort || state.meta.defaultEffort;
    selectedCwd = w.cwd || state.meta.defaultCwd;
    selectedSandbox = w.sandbox || 'workspace-write';
    selectedWorktree = Boolean(w.useWorktree);
  } else {
    selectedModel = state.meta.defaultModel;
    selectedEffort = state.meta.defaultEffort;
    selectedCwd = pinnedCwd || state.meta.defaultCwd;
    selectedSandbox = 'workspace-write';
    selectedWorktree = true;
  }
}

function getEffortsForModel(modelSlug: string): EffortOption[] {
  const found = state.meta.models.find((m) => m.slug === modelSlug);
  if (found && found.efforts.length > 0) return found.efforts;
  return [
    { effort: 'low', description: '快速' },
    { effort: 'medium', description: '均衡' },
    { effort: 'high', description: '深度' },
    { effort: 'max', description: '极限' },
  ];
}

function statusDotClass(status: Worker['status']): string {
  if (status === 'running') return 'running';
  if (status === 'done') return 'ok';
  if (status === 'error') return 'error';
  return 'stopped';
}

function statusLabel(status: Worker['status']): string {
  switch (status) {
    case 'running':
      return '执行中';
    case 'done':
      return '已完成';
    case 'error':
      return '出错';
    default:
      return '已停止';
  }
}

async function callServer(name: string, args: Record<string, unknown>) {
  const res = await app.callServerTool({ name, arguments: args });
  return res as { isError?: boolean; content?: Array<{ text?: string }>; structuredContent?: any };
}

function drainPreviewQueue() {
  while (artifactLoadingSet.size < MAX_PREVIEW_IN_FLIGHT && previewQueue.length > 0) {
    const next = previewQueue.shift()!;
    const key = artifactCacheKey(next.item);
    if (artifactPreviewCache.has(key) || artifactLoadingSet.has(key) || artifactFailedSet.has(key)) {
      continue;
    }
    artifactLoadingSet.add(key);
    callServer('app_get_artifact', { path: next.item.path, workerId: next.workerId })
      .then((res) => {
        const uri = res?.structuredContent?.dataUri;
        if (!res?.isError && typeof uri === 'string' && uri.startsWith('data:')) {
          artifactFailedSet.delete(key);
          artifactPreviewCache.set(key, uri);
        } else {
          artifactFailedSet.add(key);
        }
        render();
      })
      .catch(() => {
        artifactFailedSet.add(key);
        render();
      })
      .finally(() => {
        artifactLoadingSet.delete(key);
        drainPreviewQueue();
      });
  }
}

function prunePreviewQueue(keepWorkerId: string | null) {
  for (let i = previewQueue.length - 1; i >= 0; i -= 1) {
    if (!keepWorkerId || previewQueue[i].workerId !== keepWorkerId) {
      previewQueue.splice(i, 1);
    }
  }
}

async function ensureImagePreviews(artifacts: ArtifactItem[], workerId: string) {
  prunePreviewQueue(workerId);
  for (const item of artifacts) {
    if (item.kind !== 'image') continue;
    const key = artifactCacheKey(item);
    if (
      artifactPreviewCache.has(key) ||
      artifactLoadingSet.has(key) ||
      artifactFailedSet.has(key) ||
      previewQueue.some((q) => artifactCacheKey(q.item) === key)
    ) {
      continue;
    }
    previewQueue.push({ item, workerId });
  }
  drainPreviewQueue();
}

function ensureTimers() {
  const hasRunning = state.workers.some((w) => w.status === 'running');
  if (hasRunning) {
    if (idlePollTimer !== null) {
      window.clearInterval(idlePollTimer);
      idlePollTimer = null;
    }
    if (pollTimer === null) {
      pollTimer = window.setInterval(() => refreshState(false), 1400);
    }
  } else {
    if (pollTimer !== null) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
    if (idlePollTimer === null) {
      idlePollTimer = window.setInterval(() => refreshState(false), 2500);
    }
  }

  if (hasRunning && elapsedTimer === null) {
    elapsedTimer = window.setInterval(() => {
      const w = activeWorker();
      if (w?.status === 'running') {
        const elapsedText = formatElapsed(w.turnStartedAt || w.updatedAt);
        const el = document.getElementById('live-timer');
        if (el) el.textContent = elapsedText;
        const cardEl = document.getElementById('live-card-timer');
        if (cardEl) cardEl.textContent = elapsedText;
      }
      document.querySelectorAll<HTMLElement>('[data-tab-timer]').forEach((node) => {
        const id = node.dataset.tabTimer;
        const target = state.workers.find((x) => x.id === id);
        if (target?.status === 'running') {
          node.textContent = formatElapsed(target.turnStartedAt || target.updatedAt);
        }
      });
    }, 1000);
  } else if (!hasRunning && elapsedTimer !== null) {
    window.clearInterval(elapsedTimer);
    elapsedTimer = null;
  }
}

async function refreshState(manual = false) {
  if (refreshInFlight) {
    if (manual) pendingManualRefresh = true;
    return;
  }
  refreshInFlight = true;
  const startedBeforeToolResult = !receivedToolResult;
  const genAtStart = stateGeneration;
  const reqWorkerId = state.activeWorkerId;
  const reqLogFor = showLogDrawer && reqWorkerId ? reqWorkerId : undefined;
  try {
    const res = await callServer('app_get_state', {
      activeWorkerId: reqWorkerId,
      includeLogFor: reqLogFor,
    });
    if (res?.structuredContent) {
      if (startedBeforeToolResult && receivedToolResult && !manual) {
        return;
      }
      if (genAtStart !== stateGeneration) {
        if (manual) pendingManualRefresh = true;
        return;
      }
      const incoming = res.structuredContent as PanelState;
      if (pinnedCwd && incoming.meta && !incoming.meta.workspaces.includes(pinnedCwd)) {
        incoming.meta.workspaces.unshift(pinnedCwd);
      }
      const keepActive = state.activeWorkerId;
      state = incoming;
      syncAutoHandoffFromMeta(state.meta);
      if (reqLogFor) {
        logWorkerId = reqLogFor;
      }
      if (keepActive && state.workers.some((w) => w.id === keepActive)) {
        state.activeWorkerId = keepActive;
      } else if (!composingNew) {
        state.activeWorkerId = state.workers[0]?.id || null;
      }
      detectWorkerTransitions(state.workers);
      syncFormFromContext(false);
      ensureTimers();
      const w = activeWorker();
      if (w?.artifacts?.length) {
        ensureImagePreviews(w.artifacts, w.id);
      }
      const sig = JSON.stringify({
        workers: state.workers,
        activeWorkerId: state.activeWorkerId,
        logTail: state.logTail || '',
      });
      if (manual || sig !== lastRenderedSignature) {
        lastRenderedSignature = sig;
        render();
      }
    }
  } catch (err) {
    if (manual) console.error(err);
  } finally {
    refreshInFlight = false;
    if (pendingManualRefresh) {
      pendingManualRefresh = false;
      refreshState(true);
    }
  }
}

function toFileUrl(filePath: string): string {
  const normalized = filePath.startsWith('/') ? filePath : `/${filePath}`;
  return `file://${encodeURI(normalized).replace(/#/g, '%23').replace(/\?/g, '%3F')}`;
}

async function openNativeFile(filePath: string) {
  try {
    const res = await app.request(
      {
        method: 'com.google.antigravity/toggle-aux-pane',
        params: { tabType: 'fileView', uri: toFileUrl(filePath) },
      },
      AUX_PANE_RESULT_SCHEMA
    );
    if (res?.isError) {
      await copyText(filePath, '已复制路径（当前视图不支持原生标签打开）');
    }
  } catch {
    await copyText(filePath, '已复制路径（当前视图不支持原生标签打开）');
  }
}

async function copyText(text: string, notice = '已复制到剪贴板') {
  try {
    await navigator.clipboard.writeText(text);
    showToast(notice);
    return;
  } catch {
    // fallback
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    if (ok) {
      showToast(notice);
      return;
    }
  } catch {
    // ignore
  }
  showToast('复制失败，请手动复制');
}

function autoResizePrompt(el?: HTMLTextAreaElement | null) {
  const target = el || (document.getElementById('prompt-input') as HTMLTextAreaElement | null);
  if (!target) return;
  target.style.height = 'auto';
  target.style.height = `${Math.min(150, Math.max(44, target.scrollHeight))}px`;
}

async function sendPromptToWorker(workerId: string, prompt: string) {
  if (!prompt.trim() || busySubmit) return;
  busySubmit = true;
  render();
  try {
    const res = await callServer('app_send_reply', {
      workerId,
      prompt: prompt.trim(),
      model: selectedModel,
      effort: selectedEffort,
    });
    if (res?.isError) {
      showToast(res.content?.[0]?.text || '发送失败');
    } else if (res?.structuredContent?.state) {
      stateGeneration += 1;
      state = res.structuredContent.state;
      syncAutoHandoffFromMeta(state.meta);
      detectWorkerTransitions(state.workers);
    }
    syncFormFromContext(true);
    ensureTimers();
  } finally {
    busySubmit = false;
    render();
    const main = document.getElementById('main-scroll');
    if (main) main.scrollTop = main.scrollHeight;
  }
}

async function handleSubmitPrompt() {
  const promptEl = document.getElementById('prompt-input') as HTMLTextAreaElement | null;
  const titleEl = document.getElementById('title-input') as HTMLInputElement | null;
  const cwdInputEl = document.getElementById('cwd-input') as HTMLInputElement | null;
  if (!promptEl) return;
  const submitKey = promptEl.dataset?.draftKey || currentDraftKey();
  const submittedRaw = promptEl.value;
  const prompt = submittedRaw.trim();
  if (!prompt || busySubmit) return;

  const w = activeWorker();
  if (w && !composingNew && w.status === 'running') {
    showToast('当前 Worker 执行中，请等待完成或先点击停止');
    return;
  }

  draftPrompts.set(submitKey, submittedRaw);
  if (titleEl) draftNewTitle = titleEl.value;
  const titleVal = titleEl ? titleEl.value.trim() : draftNewTitle.trim();
  const cwdVal = cwdInputEl ? cwdInputEl.value.trim() : selectedCwd;
  if (cwdVal) selectedCwd = cwdVal;

  busySubmit = true;
  render();

  try {
    if (!w || composingNew) {
      const res = await callServer('app_start_worker', {
        title: titleVal || undefined,
        prompt,
        cwd: selectedCwd || undefined,
        model: selectedModel,
        effort: selectedEffort,
        sandbox: selectedSandbox,
        useWorktree: selectedWorktree,
      });
      if (res?.isError) {
        showToast(res.content?.[0]?.text || '启动失败');
      } else if (res?.structuredContent?.state) {
        stateGeneration += 1;
        state = res.structuredContent.state;
        syncAutoHandoffFromMeta(state.meta);
        detectWorkerTransitions(state.workers);
        composingNew = false;
        showConfigDrawer = false;
        showDiffDrawer = false;
        showLogDrawer = false;
        renamingWorkerId = null;
        if (draftPrompts.get('NEW') === submittedRaw) draftPrompts.delete('NEW');
        if (draftNewTitle.trim() === titleVal) draftNewTitle = '';
        const curPrompt = document.getElementById('prompt-input') as HTMLTextAreaElement | null;
        const curTitle = document.getElementById('title-input') as HTMLInputElement | null;
        if (curPrompt && curPrompt.dataset?.draftKey === 'NEW' && curPrompt.value === submittedRaw) {
          curPrompt.value = '';
        }
        if (curTitle && curTitle.value.trim() === titleVal) {
          curTitle.value = '';
        }
      }
    } else {
      const targetWorkerId = w.id;
      const res = await callServer('app_send_reply', {
        workerId: targetWorkerId,
        prompt,
        model: selectedModel,
        effort: selectedEffort,
      });
      if (res?.isError) {
        showToast(res.content?.[0]?.text || '发送失败');
      } else if (res?.structuredContent?.state) {
        stateGeneration += 1;
        state = res.structuredContent.state;
        syncAutoHandoffFromMeta(state.meta);
        detectWorkerTransitions(state.workers);
        if (draftPrompts.get(targetWorkerId) === submittedRaw) {
          draftPrompts.delete(targetWorkerId);
        }
        const curPrompt = document.getElementById('prompt-input') as HTMLTextAreaElement | null;
        if (curPrompt && curPrompt.dataset?.draftKey === targetWorkerId && curPrompt.value === submittedRaw) {
          curPrompt.value = '';
        }
      }
    }
    syncFormFromContext(true);
    ensureTimers();
  } finally {
    busySubmit = false;
    render();
    const main = document.getElementById('main-scroll');
    if (main) main.scrollTop = main.scrollHeight;
  }
}

async function handleHandoffToGemini(w: Worker, options: { auto?: boolean } = {}): Promise<boolean> {
  if (!canMessageHost) return false;
  const isAuto = Boolean(options.auto);
  const imageArtifacts = (w.artifacts || []).filter((a) => a.kind === 'image').map((a) => a.path);
  const fileArtifacts = (w.artifacts || []).filter((a) => a.kind === 'file').map((a) => a.path);
  const summary = (w.lastMessage || w.error || '').slice(0, 1200);
  const statusDesc =
    w.status === 'done'
      ? '已完成'
      : w.status === 'running'
      ? '仍在执行中（当前为中途汇报）'
      : `状态为 ${statusLabel(w.status)}`;
  const durationText = formatDuration(w.turnStartedAt, w.updatedAt);
  const remainingRunning = state.workers.filter((x) => x.status === 'running' && x.id !== w.id).length;

  const text = [
    `${isAuto ? '[自动通知] ' : ''}Codex Worker [${w.title}] (${w.id}, 模型 ${w.model}/${w.effort}${w.mode === 'review' ? ', Review' : ''}) ${statusDesc}${durationText ? `（耗时 ${durationText}）` : ''}，请 Gemini 立即接管并验收：`,
    `- 工作目录: \`${w.cwd}\``,
    w.worktreePath ? `- 隔离 Worktree: \`${w.worktreePath}\`${w.worktreeBranch ? ` (分支 \`${w.worktreeBranch}\`)` : ''}` : '',
    `- 状态: ${statusLabel(w.status)}${remainingRunning > 0 ? `（另有 ${remainingRunning} 个并行 Worker 仍在运行中）` : '（当前无其他运行中 Worker，可直接推进下一步）'}`,
    imageArtifacts.length ? `- 生成图片产物:\n  ${imageArtifacts.map((p) => `\`${p}\``).join('\n  ')}` : '',
    fileArtifacts.length ? `- 变更文件:\n  ${fileArtifacts.map((p) => `\`${p}\``).join('\n  ')}` : '',
    summary ? `\nCodex 汇报摘要：\n${summary}` : '',
    `\n请立即审阅产物或 \`git diff\`（worktree 改动需经审核后再决定是否合并），并继续执行下一步计划；如有前端或图片产物，请亲自把关视觉审美。`,
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const res = await app.sendMessage({
      role: 'user',
      content: [{ type: 'text', text }],
    });
    if (res?.isError) {
      if (!isAuto) showToast('发送到主对话被拒绝');
      return false;
    }
    showToast(isAuto ? `已自动通知 Gemini 接管 [${w.title}]` : '已发送给 Gemini 主对话');
    return true;
  } catch {
    if (!isAuto) showToast('发送到主对话失败');
    return false;
  }
}

async function handleHandoffAllDoneToGemini() {
  if (!canMessageHost) return;
  const doneWorkers = state.workers.filter((w) => w.status === 'done');
  if (doneWorkers.length === 0) return;
  const blocks = doneWorkers.map((w, idx) => {
    const files = (w.structuredReport?.modifiedFiles || w.changedFiles || []).slice(0, 8);
    const summary = (w.structuredReport?.summary || w.lastMessage || '').slice(0, 420);
    return [
      `${idx + 1}. **${w.title}** (\`${w.id}\`, ${w.model}/${w.effort})`,
      `   - 目录: \`${w.worktreePath || w.cwd}\`${w.worktreeBranch ? ` (分支 \`${w.worktreeBranch}\`)` : ''}`,
      files.length ? `   - 改动文件: ${files.map((f) => `\`${f}\``).join(', ')}` : '',
      summary ? `   - 摘要: ${summary}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  });

  const text = [
    `以下 ${doneWorkers.length} 个 Codex Worker 已全部完成，请 Gemini 统一审阅验收并推进下一步：`,
    '',
    ...blocks,
    '',
    '请逐一核查 `git diff`（worktree 改动需经审核后再合并），运行构建/测试验证，并继续下一步计划。',
  ].join('\n');

  try {
    const res = await app.sendMessage({
      role: 'user',
      content: [{ type: 'text', text }],
    });
    if (res?.isError) {
      showToast('批量转交被主对话拒绝');
      return;
    }
    for (const w of doneWorkers) {
      cancelPendingAutoHandoff(w.id);
      autoHandedOffTurns.add(`${w.id}:${workerTurnKey(w)}`);
      const notice = unreadCompletedWorkers.get(w.id);
      if (notice) {
        notice.bannerDismissed = true;
        notice.tabUnread = false;
      }
    }
    showToast(`已将 ${doneWorkers.length} 个已完成任务全部交给 Gemini`);
    render();
  } catch {
    showToast('批量转交失败');
  }
}

function render() {
  const root = document.getElementById('app');
  if (!root) return;

  const prevPrompt = document.getElementById('prompt-input') as HTMLTextAreaElement | null;
  const prevTitle = document.getElementById('title-input') as HTMLInputElement | null;
  const prevCwd = document.getElementById('cwd-input') as HTMLInputElement | null;
  const prevRename = document.getElementById('rename-input') as HTMLInputElement | null;
  const prevMain = document.getElementById('main-scroll') as HTMLElement | null;
  const prevBackdrop = document.getElementById('lightbox-backdrop');
  const prevActiveEl = document.activeElement as HTMLElement | null;
  const activeElId = prevActiveEl?.id || '';
  let prevLightboxFocusIdx = -1;
  if (prevBackdrop && prevActiveEl && prevBackdrop.contains?.(prevActiveEl)) {
    const prevFocusables = getLightboxFocusables();
    prevLightboxFocusIdx = prevFocusables.indexOf(prevActiveEl);
  }
  const draftCwd = prevCwd ? prevCwd.value : '';
  if (prevRename) renameDraft = prevRename.value;
  const selStart = prevPrompt?.selectionStart ?? null;
  const selEnd = prevPrompt?.selectionEnd ?? null;
  const prevScrollTop = prevMain ? prevMain.scrollTop : 0;
  const wasAtBottom = prevMain
    ? prevMain.scrollHeight - prevMain.scrollTop - prevMain.clientHeight < 28
    : true;

  const w = activeWorker();
  const draftKey = w ? w.id : 'NEW';
  if (prevPrompt) {
    const prevDraftKey = prevPrompt.dataset?.draftKey || draftKey;
    draftPrompts.set(prevDraftKey, prevPrompt.value);
  }
  if (prevTitle) draftNewTitle = prevTitle.value;
  const draftPrompt = draftPrompts.get(draftKey) || '';
  const draftTitle = draftNewTitle;

  const runningCount = state.workers.filter((x) => x.status === 'running').length;
  const doneCount = state.workers.filter((x) => x.status === 'done').length;
  const finishedCount = state.workers.filter((x) => x.status !== 'running').length;
  const efforts = getEffortsForModel(selectedModel || state.meta.defaultModel);
  if (!efforts.some((e) => e.effort === selectedEffort)) {
    selectedEffort = efforts[0]?.effort || 'high';
  }

  if (w?.artifacts?.length) {
    ensureImagePreviews(w.artifacts, w.id);
  }

  const tabsHtml = state.workers
    .map((item) => {
      const isActive = !composingNew && item.id === state.activeWorkerId;
      const isRunning = item.status === 'running';
      const notice = unreadCompletedWorkers.get(item.id);
      const isUnread = Boolean(notice?.tabUnread && !isRunning);
      const isConfirmingDel = confirmDeleteWorkerId === item.id;
      const tabStateClass = isRunning
        ? 'is-running'
        : isUnread
        ? notice?.status === 'error'
          ? 'is-unread-error'
          : 'is-unread-done'
        : '';
      const leadingIndicator = isRunning
        ? '<span class="spinner sm" aria-hidden="true"></span>'
        : `<span class="dot ${statusDotClass(item.status)}"></span>`;
      const trailingIndicator = isRunning
        ? `<span class="tab-elapsed" data-tab-timer="${esc(item.id)}">${formatElapsed(
            item.turnStartedAt || item.updatedAt
          )}</span>`
        : isUnread
        ? `<span class="tab-done-badge ${notice?.status === 'error' ? 'error' : ''}" title="${
            notice?.status === 'error' ? '执行出错' : '刚刚完成'
          }">${notice?.status === 'error' ? '!' : '✓'}</span>`
        : '';
      return `
        <div class="worker-tab ${isActive ? 'active' : ''} ${tabStateClass}">
          <button type="button" class="worker-tab-select" data-select-worker="${esc(item.id)}" title="${esc(item.title)} (${esc(item.model)} · ${statusLabel(item.status)})">
            ${leadingIndicator}
            <span class="worker-tab-title">${esc(item.title)}</span>
            ${trailingIndicator}
          </button>
          <button type="button" class="worker-tab-close ${isConfirmingDel ? 'confirming' : ''}" data-delete-worker="${esc(item.id)}" aria-label="关闭 ${esc(item.title)}" title="${isConfirmingDel ? '再次点击确认关闭' : '关闭'}">${isConfirmingDel ? '确认?' : '×'}</button>
        </div>
      `;
    })
    .join('');

  const modelsOptionsHtml = state.meta.models
    .map(
      (m) =>
        `<option value="${esc(m.slug)}" ${m.slug === selectedModel ? 'selected' : ''}>${esc(m.displayName)}</option>`
    )
    .join('');

  const effortsOptionsHtml = efforts
    .map(
      (e) =>
        `<option value="${esc(e.effort)}" ${e.effort === selectedEffort ? 'selected' : ''}>${esc(e.effort)}</option>`
    )
    .join('');

  const workspaceDatalist = state.meta.workspaces
    .map((ws) => `<option value="${esc(ws)}"></option>`)
    .join('');

  let mainHtml = '';
  if (!w || composingNew) {
    mainHtml = `
      <div class="empty-state">
        <div class="empty-icon">&gt;_</div>
        <p class="empty-title">${composingNew ? '新建并行 Codex Worker' : 'Codex Studio 已就绪'}</p>
        <p class="empty-desc">
          输入指令即可调用本机 Codex（走你的 ChatGPT 订阅）。<br/>
          支持随时多开并行；模型、目录与自动接管设置均可在底部工具栏快速切换。
        </p>
      </div>
    `;
  } else {
    const imageArtifacts = (w.artifacts || []).filter((a) => a.kind === 'image');
    const fileArtifacts = (w.artifacts || []).filter((a) => a.kind !== 'image');

    const artifactsHtml =
      imageArtifacts.length > 0 || fileArtifacts.length > 0
        ? `
          <div class="artifacts-section">
            <div class="artifacts-head">
              <span>产物输出 (${imageArtifacts.length} 图 · ${fileArtifacts.length} 文件)</span>
              ${imageArtifacts.length > 0 ? '<span class="hint">点击图片放大</span>' : ''}
            </div>
            ${
              imageArtifacts.length > 0
                ? `<div class="image-grid">
                    ${imageArtifacts
                      .map((img) => {
                        const cacheKey = artifactCacheKey(img);
                        const uri = artifactPreviewCache.get(cacheKey);
                        const failed = artifactFailedSet.has(cacheKey);
                        return `
                          <div class="image-card">
                            <button type="button" class="image-thumb-wrap" data-artifact-path="${esc(img.path)}" ${
                              failed ? `data-retry-artifact="${esc(img.path)}"` : `data-open-lightbox="${esc(img.path)}"`
                            } title="${failed ? '预览加载失败，点击重试' : '点击放大预览'}">
                              ${
                                uri
                                  ? `<img src="${uri}" alt="${esc(img.name)}" />`
                                  : failed
                                  ? '<span class="image-thumb-loading">加载失败 · 重试</span>'
                                  : '<span class="image-thumb-loading">加载中…</span>'
                              }
                            </button>
                            <div class="image-card-foot">
                              <span class="image-name" title="${esc(img.path)}">${esc(img.name)}</span>
                              <div class="action-bar">
                                <button type="button" class="btn btn-xs btn-ghost" data-save-artifact="${esc(img.path)}" title="复制到当前项目目录">存项目</button>
                                <button type="button" class="btn btn-xs btn-ghost" data-open-native="${esc(img.path)}" title="在标签页打开原图">打开</button>
                              </div>
                            </div>
                          </div>
                        `;
                      })
                      .join('')}
                  </div>`
                : ''
            }
            ${
              fileArtifacts.length > 0
                ? `<div class="files-row">
                    ${fileArtifacts
                      .map(
                        (f) =>
                          `<button type="button" class="file-chip" data-open-native="${esc(f.path)}" title="${esc(f.path)}">${esc(f.name)}</button>`
                      )
                      .join('')}
                  </div>`
                : ''
            }
          </div>
        `
        : '';

    const msgsHtml = (w.messages || [])
      .map((m) => {
        const who =
          m.role === 'user'
            ? m.source === 'gemini'
              ? '<span class="badge badge-accent">Gemini 派单</span>'
              : '<span class="badge badge-neutral">我</span>'
            : `<span class="badge badge-neutral">${esc(m.model || w.model)} · ${esc(m.effort || w.effort)}</span>`;
        const isLongUserPrompt =
          m.role === 'user' && (m.text.length > 280 || m.text.split(/\r?\n/).length > 5);
        const msgKey = `${w.id}:${m.id}`;
        const isCollapsed = isLongUserPrompt && !expandedMsgIds.has(msgKey);
        return `
          <div class="msg ${m.role}">
            <div class="msg-head">
              <span>${who}</span>
              <span class="action-bar">${m.role === 'assistant' ? formatUsageBadge(m.usage) : ''}<span>${esc(
          formatTime(m.ts)
        )}</span></span>
            </div>
            <div class="msg-body ${isCollapsed ? 'collapsed' : ''}">${renderMessageHtml(m.text)}</div>
            ${
              isLongUserPrompt
                ? `<button type="button" class="msg-expand-btn" data-toggle-msg="${esc(msgKey)}">${
                    isCollapsed ? '展开完整指令' : '收起指令'
                  }</button>`
                : ''
            }
          </div>
        `;
      })
      .join('');

    const errHtml = w.error ? `<div class="error-box">${esc(w.error)}</div>` : '';

    const diffDrawerHtml =
      showDiffDrawer && diffContent && diffWorkerId === w.id
        ? (() => {
            const rawDiff =
              diffContent.error ||
              (!diffContent.isGit
                ? '当前目录不是 Git 仓库'
                : [
                    diffContent.inspectPath ? `检查路径: ${diffContent.inspectPath}` : '',
                    diffContent.worktrees && diffContent.worktrees.length > 1
                      ? `活跃 Worktrees (${diffContent.worktrees.length}):\n${diffContent.worktrees
                          .map((wt) => `  • ${wt.branch || '(detached)'} -> ${wt.path}`)
                          .join('\n')}`
                      : '',
                    diffContent.status,
                    diffContent.stat,
                    diffContent.diff,
                  ]
                    .filter(Boolean)
                    .join('\n\n') || '工作区干净，暂无未提交改动');
            return `
              <div class="drawer-box">
                <div class="drawer-head">
                  <span>${diffContent.isWorktree ? 'Worktree Diff' : 'Git Diff'} (${esc(
              diffContent.branch || '非 Git 目录'
            )})</span>
                  <button type="button" class="btn btn-xs btn-ghost" id="close-diff-btn">收起</button>
                </div>
                <pre class="drawer-pre">${renderHighlightedDiff(rawDiff)}</pre>
              </div>
            `;
          })()
        : '';

    const logDrawerHtml =
      showLogDrawer && logWorkerId === w.id
        ? `
          <div class="drawer-box">
            <div class="drawer-head">
              <span>原始执行日志（末尾 100 行）</span>
              <button type="button" class="btn btn-xs btn-ghost" id="close-log-btn">收起</button>
            </div>
            <pre class="drawer-pre plain">${esc(state.logTail || '暂无日志')}</pre>
          </div>
        `
        : '';

    const completionNotice = unreadCompletedWorkers.get(w.id);
    const showCompletionBanner = Boolean(
      completionNotice && !completionNotice.bannerDismissed && (w.status === 'done' || w.status === 'error')
    );
    const completionBannerHtml = showCompletionBanner
      ? (() => {
          const isErr = w.status === 'error';
          const changedCount = (w.changedFiles || []).length;
          const subParts = [
            completionNotice?.durationText ? `耗时 ${completionNotice.durationText}` : '',
            changedCount > 0 ? `变更 ${changedCount} 个文件` : '',
            completionNotice?.autoNotified
              ? '已自动通知 Gemini 主对话接管'
              : canMessageHost && shouldAutoHandoff(w)
              ? '即将自动通知 Gemini 主对话…'
              : canMessageHost
              ? '可点击右侧按钮交由 Gemini 验收'
              : '',
          ].filter(Boolean);
          return `
            <div class="completion-banner ${isErr ? 'error' : ''}">
              <div class="completion-banner-main">
                <span class="completion-banner-title">
                  <span class="tab-done-badge ${isErr ? 'error' : ''}">${isErr ? '!' : '✓'}</span>
                  <span>${isErr ? 'Codex 任务执行出错' : 'Codex 任务已完成'}</span>
                </span>
                ${subParts.length ? `<span class="completion-banner-sub">${esc(subParts.join(' · '))}</span>` : ''}
              </div>
              <div class="action-bar">
                ${
                  canMessageHost
                    ? `<button type="button" class="btn btn-xs btn-primary" id="banner-handoff-btn">${ICONS.sparkles} 交给 Gemini</button>`
                    : ''
                }
                <button type="button" class="btn btn-xs btn-ghost" id="dismiss-banner-btn">知道了</button>
              </div>
            </div>
          `;
        })()
      : '';

    const liveRunningCardHtml =
      w.status === 'running'
        ? (() => {
            const recentEvents = (w.events || []).slice(-3);
            return `
              <div class="live-running-card">
                <div class="running-progress-bar"></div>
                <div class="live-running-head">
                  <span class="live-running-head-left">
                    <span class="spinner" aria-hidden="true"></span>
                    <span>Codex 正在执行中…</span>
                  </span>
                  <span class="timer-pill" id="live-card-timer">${formatElapsed(w.turnStartedAt || w.updatedAt)}</span>
                </div>
                <div class="live-running-events">
                  ${
                    recentEvents.length > 0
                      ? recentEvents
                          .map(
                            (evt) => `
                              <div class="live-event-row">
                                <span class="live-event-text" title="${esc(evt.text)}">• ${esc(evt.text)}</span>
                                <span class="live-event-ts">${esc(formatTime(evt.ts))}</span>
                              </div>
                            `
                          )
                          .join('')
                      : '<div class="live-event-row"><span class="live-event-text">• 正在等待 Codex 输出执行事件…</span></div>'
                  }
                </div>
              </div>
            `;
          })()
        : '';

    mainHtml = `
      ${completionBannerHtml}
      <div class="status-card">
        <div class="status-left">
          ${
            w.status === 'running'
              ? '<span class="spinner sm" aria-hidden="true"></span>'
              : `<span class="dot ${statusDotClass(w.status)}"></span>`
          }
          <strong>${statusLabel(w.status)}</strong>
          ${
            w.status === 'running'
              ? `<span class="timer-pill" id="live-timer">${formatElapsed(w.turnStartedAt || w.updatedAt)}</span>`
              : ''
          }
          ${w.mode === 'review' ? '<span class="badge badge-neutral">Review</span>' : ''}
          ${
            w.useWorktree
              ? `<span class="badge badge-neutral" title="${esc(w.worktreePath || '独立 worktree')}">${esc(
                  w.worktreeBranch || 'worktree'
                )}</span>`
              : ''
          }
          ${formatUsageBadge(w.totalUsage || w.usage)}
        </div>
        <div class="action-bar">
          ${
            w.status === 'running'
              ? `<button type="button" class="btn btn-xs btn-danger" id="stop-worker-btn">${ICONS.stop} 停止</button>`
              : ''
          }
          <button type="button" class="btn btn-icon" id="rename-worker-btn" title="重命名会话">${ICONS.edit}</button>
          <button type="button" class="btn btn-icon ${showDiffDrawer && diffWorkerId === w.id ? 'active' : ''}" id="toggle-diff-btn" title="查看 Git Diff">${ICONS.diff}</button>
          <button type="button" class="btn btn-icon ${showLogDrawer && logWorkerId === w.id ? 'active' : ''}" id="toggle-log-btn" title="查看原始执行日志">${ICONS.terminal}</button>
          <button type="button" class="btn btn-xs btn-handoff" id="handoff-btn" ${
            canMessageHost ? '' : 'disabled title="请在对话右侧辅助栏中打开以启用一键转交"'
          }>${ICONS.sparkles} 交给 Gemini</button>
        </div>
        ${
          renamingWorkerId === w.id
            ? `<div class="rename-inline">
                <input class="input" id="rename-input" value="${esc(renameDraft)}" placeholder="输入新的会话标题…" />
                <button type="button" class="btn btn-xs btn-primary" id="save-rename-btn">保存</button>
                <button type="button" class="btn btn-xs btn-ghost" id="cancel-rename-btn">取消</button>
              </div>`
            : ''
        }
      </div>
      ${renderStructuredReportCard(w)}
      ${artifactsHtml}
      ${errHtml}
      ${diffDrawerHtml}
      ${logDrawerHtml}
      ${renderTimelineCard(w)}
      <div class="chat-list">${msgsHtml}</div>
      ${liveRunningCardHtml}
    `;
  }

  const lightboxHtml = lightboxArtifact
    ? (() => {
        const key = artifactCacheKey(lightboxArtifact);
        const uri = artifactPreviewCache.get(key) || '';
        const failed = artifactFailedSet.has(key);
        return `
          <div class="lightbox" id="lightbox-backdrop" role="dialog" aria-modal="true" aria-label="产物预览" tabindex="-1">
            <div class="lightbox-bar">
              <span class="lightbox-title">${esc(lightboxArtifact.path)}</span>
              <div class="action-bar">
                <button type="button" class="btn btn-xs" data-save-artifact="${esc(lightboxArtifact.path)}">存到项目</button>
                <button type="button" class="btn btn-xs" data-open-native="${esc(lightboxArtifact.path)}">原生打开原图</button>
                <button type="button" class="btn btn-xs" data-copy-path="${esc(lightboxArtifact.path)}">复制路径</button>
                <button type="button" class="btn btn-xs btn-primary" id="close-lightbox-btn">关闭</button>
              </div>
            </div>
            <div class="lightbox-stage">
              ${
                uri
                  ? `<img src="${uri}" alt="${esc(lightboxArtifact.name)}" />`
                  : failed
                  ? `<div style="display:flex;flex-direction:column;align-items:center;gap:8px;"><span class="hint">预览加载失败</span><button type="button" class="btn btn-xs" data-retry-artifact="${esc(lightboxArtifact.path)}">重试加载</button></div>`
                  : '<span class="hint">加载中...</span>'
              }
            </div>
          </div>
        `;
      })()
    : '';

  const loginRaw = state.meta.loginStatus || '';
  const loginState = state.meta.loginState;
  const isLoggedIn =
    loginState === 'logged_in' ||
    (!loginState && /^(?!.*\bnot\s+logged\s+in\b).*\blogged\s+in\b/i.test(loginRaw));
  const isCheckingLogin = loginState === 'checking' || (!loginState && loginRaw === 'Checking...');
  const authDotClass = runningCount > 0 ? 'running' : isLoggedIn || isCheckingLogin ? 'ok' : 'error';
  const authLabel = isLoggedIn
    ? 'ChatGPT 订阅'
    : isCheckingLogin
    ? '检查登录中…'
    : '未登录 Codex';

  const isCurrentRunning = Boolean(w && !composingNew && w.status === 'running');

  root.innerHTML = `
    <div class="app-shell" ${lightboxArtifact ? 'aria-hidden="true" inert' : ''}>
      <header class="topbar">
        <div class="brand">
          <div class="brand-mark">&gt;_</div>
          <div class="brand-meta">
            <span class="brand-title">Codex</span>
            ${
              runningCount > 0
                ? `<span class="brand-running-pill" title="当前有 ${runningCount} 个 Codex 任务正在后台运行">
                    <span class="spinner sm" aria-hidden="true"></span>
                    <span>${runningCount} 进行中</span>
                  </span>`
                : `<span class="brand-sub" title="${esc(loginRaw)}">
                    <span class="dot ${authDotClass}"></span>
                    <span>${esc(authLabel)}</span>
                  </span>`
            }
          </div>
        </div>
        <div class="topbar-actions">
          ${
            finishedCount > 0
              ? `<button type="button" class="btn btn-icon" id="clear-finished-btn" title="清理已完成会话">${ICONS.trash}</button>`
              : ''
          }
          <button type="button" class="btn btn-icon ${showUsageDrawer ? 'active' : ''}" id="toggle-usage-btn" title="Token 用量统计">${ICONS.chart}</button>
          <button type="button" class="btn btn-icon" id="start-review-btn" title="只读对抗代码审查 (codex exec review)">${ICONS.shield}</button>
          <button type="button" class="btn btn-icon" id="refresh-btn" title="刷新状态">${ICONS.refresh}</button>
          <button type="button" class="btn btn-xs btn-primary" id="new-worker-btn">${ICONS.plus} 新建</button>
        </div>
      </header>
      ${runningCount > 0 ? '<div class="running-progress-bar" aria-label="任务运行中"></div>' : ''}

      <div class="worker-bar">
        <div class="worker-strip">
          ${tabsHtml || '<span class="hint">暂无会话 · 点右上角新建或直接输入指令</span>'}
        </div>
        ${
          canMessageHost && doneCount >= 2
            ? `<button type="button" class="btn btn-xs btn-handoff" id="handoff-all-btn" title="将所有已完成的 Worker 汇总交给 Gemini 统一验收">${ICONS.sparkles} 全部验收 (${doneCount})</button>`
            : ''
        }
      </div>

      ${renderUsageDrawerHtml()}

      <main class="main-body" id="main-scroll">
        ${mainHtml}
      </main>

      <footer class="composer">
        ${
          showConfigDrawer
            ? `
          <div class="composer-settings-drawer">
            <div class="controls-grid">
              <div>
                <label class="field-label">模型</label>
                <select class="select" id="model-select">${modelsOptionsHtml}</select>
              </div>
              <div>
                <label class="field-label">推理强度</label>
                <select class="select" id="effort-select">${effortsOptionsHtml}</select>
              </div>
            </div>
            <div class="controls-row">
              <input class="input" id="cwd-input" list="workspace-list" placeholder="项目工作目录路径" value="${esc(selectedCwd)}" style="flex:1;min-width:140px;" />
              <datalist id="workspace-list">${workspaceDatalist}</datalist>
              ${
                !w || composingNew
                  ? `<label class="check-pill" title="Git 仓库下开启独立 worktree，避免多开冲突">
                      <input type="checkbox" id="worktree-check" ${selectedWorktree ? 'checked' : ''} />
                      worktree
                    </label>`
                  : ''
              }
            </div>
          </div>
        `
            : ''
        }
        ${toastText ? `<div class="composer-toast">${esc(toastText)}</div>` : ''}
        ${
          !w || composingNew
            ? `<input class="input" id="title-input" placeholder="会话标题（可选，如：后端 API）" />`
            : ''
        }
        <div class="composer-box">
          <textarea class="textarea" id="prompt-input" rows="2" data-draft-key="${esc(draftKey)}" placeholder="${
            !w || composingNew
              ? '给 Codex 下达指令（Enter 发送，Shift+Enter 换行）...'
              : isCurrentRunning
              ? '任务执行中，可先在此预写下一轮追问…'
              : '继续向当前 Codex 追问或下发下一步（Enter 发送）...'
          }"></textarea>
          <div class="composer-toolbar">
            <div class="pill-group">
              <button type="button" class="meta-pill" id="toggle-config-btn" title="切换模型与推理强度">
                ${ICONS.sliders} ${esc(selectedModel)} · ${esc(selectedEffort)}
              </button>
              <button type="button" class="meta-pill" id="toggle-config-cwd-btn" title="${esc(selectedCwd)}">
                ${ICONS.folder} ${esc(shortPathName(selectedCwd))}
              </button>
              <button
                type="button"
                class="meta-pill ${autoHandoffMode === 'off' ? 'auto-off' : 'auto-on'}"
                id="toggle-auto-handoff-btn"
                title="${esc(
                  autoHandoffMode === 'cwd'
                    ? `仅自动接管当前项目 (${shortPathName(effectiveProjectCwd())}) 的完成任务，避免跨对话串通知；点击切换模式`
                    : autoHandoffMode === 'sidebar'
                    ? `仅自动接管当前项目 (${shortPathName(effectiveProjectCwd())}) 在侧边栏发起的任务；点击切换模式`
                    : autoHandoffMode === 'all'
                    ? '所有项目的 Codex 任务完成后都会自动通知当前主对话；点击切换模式'
                    : '已关闭自动接管，仅手动点击「交给 Gemini」；点击开启'
                )}"
              >
                ${ICONS.zap} ${esc(autoHandoffLabel(autoHandoffMode))}
              </button>
              ${
                (!w || composingNew) && selectedWorktree
                  ? '<span class="badge badge-neutral">worktree</span>'
                  : ''
              }
            </div>
            ${
              isCurrentRunning
                ? `<button type="button" class="btn btn-xs btn-danger" id="composer-stop-btn" title="停止当前运行中的 Codex">${ICONS.stop} 停止</button>`
                : `<button type="button" class="btn btn-xs btn-primary" id="send-btn" ${busySubmit ? 'disabled' : ''}>
                    ${ICONS.send} ${busySubmit ? '启动中...' : w && !composingNew ? '发送' : '启动'}
                  </button>`
            }
          </div>
        </div>
      </footer>
    </div>
    ${lightboxHtml}
  `;

  bindEvents();

  const nextPrompt = document.getElementById('prompt-input') as HTMLTextAreaElement | null;
  const nextTitle = document.getElementById('title-input') as HTMLInputElement | null;
  const nextCwd = document.getElementById('cwd-input') as HTMLInputElement | null;
  const nextMain = document.getElementById('main-scroll') as HTMLElement | null;
  if (nextPrompt && draftPrompt) nextPrompt.value = draftPrompt;
  autoResizePrompt(nextPrompt);
  if (nextTitle && draftTitle) nextTitle.value = draftTitle;
  if (nextCwd && draftCwd && activeElId === 'cwd-input') nextCwd.value = draftCwd;
  if (lightboxArtifact) {
    const focusables = getLightboxFocusables();
    const target =
      (prevLightboxFocusIdx >= 0 ? focusables[prevLightboxFocusIdx] : null) ||
      document.getElementById('close-lightbox-btn') ||
      focusables[0] ||
      document.getElementById('lightbox-backdrop');
    target?.focus?.();
  } else if (activeElId) {
    const refocus = document.getElementById(activeElId) as HTMLTextAreaElement | HTMLInputElement | null;
    if (refocus) {
      refocus.focus();
      if (activeElId === 'prompt-input' && selStart !== null && selEnd !== null && nextPrompt) {
        nextPrompt.setSelectionRange(selStart, selEnd);
      }
    }
  }
  if (nextMain) {
    nextMain.scrollTop = wasAtBottom ? nextMain.scrollHeight : prevScrollTop;
  }
}

function bindEvents() {
  document.getElementById('refresh-btn')?.addEventListener('click', () => refreshState(true));
  document.getElementById('toggle-usage-btn')?.addEventListener('click', () => {
    showUsageDrawer = !showUsageDrawer;
    if (!showUsageDrawer) confirmResetUsage = false;
    render();
  });
  document.getElementById('close-usage-btn')?.addEventListener('click', () => {
    showUsageDrawer = false;
    confirmResetUsage = false;
    render();
  });
  document.getElementById('reset-usage-btn')?.addEventListener('click', async () => {
    if (!confirmResetUsage) {
      confirmResetUsage = true;
      if (confirmResetTimer !== null) window.clearTimeout(confirmResetTimer);
      confirmResetTimer = window.setTimeout(() => {
        confirmResetUsage = false;
        render();
      }, 3000);
      render();
      return;
    }
    confirmResetUsage = false;
    if (confirmResetTimer !== null) {
      window.clearTimeout(confirmResetTimer);
      confirmResetTimer = null;
    }
    const res = await callServer('app_reset_usage', { activeWorkerId: state.activeWorkerId || undefined });
    if (res?.isError) {
      showToast(res.content?.[0]?.text || '重置失败');
    } else if (res?.structuredContent?.state) {
      stateGeneration += 1;
      state = res.structuredContent.state;
      showToast('已重置 Token 用量统计');
      render();
    }
  });

  document.getElementById('start-review-btn')?.addEventListener('click', async () => {
    if (busySubmit) return;
    const targetCwd = selectedCwd || state.meta.defaultCwd;
    busySubmit = true;
    render();
    try {
      const res = await callServer('app_start_review', {
        cwd: targetCwd,
        model: selectedModel || state.meta.defaultModel,
        effort: selectedEffort || state.meta.defaultEffort,
        reviewTarget: 'uncommitted',
      });
      if (res?.isError) {
        showToast(res.content?.[0]?.text || '审查启动失败');
      } else if (res?.structuredContent?.state) {
        stateGeneration += 1;
        state = res.structuredContent.state;
        syncAutoHandoffFromMeta(state.meta);
        detectWorkerTransitions(state.workers);
        composingNew = false;
        showDiffDrawer = false;
        showLogDrawer = false;
        diffWorkerId = null;
        logWorkerId = null;
        renamingWorkerId = null;
        syncFormFromContext(true);
        ensureTimers();
      }
    } finally {
      busySubmit = false;
      render();
    }
  });

  document.getElementById('clear-finished-btn')?.addEventListener('click', async () => {
    const res = await callServer('app_clear_finished', {});
    if (res?.structuredContent?.state) {
      stateGeneration += 1;
      state = res.structuredContent.state;
      detectWorkerTransitions(state.workers);
      renamingWorkerId = null;
      diffWorkerId = null;
      logWorkerId = null;
      syncFormFromContext(true);
      ensureTimers();
      render();
    }
  });

  document.getElementById('handoff-all-btn')?.addEventListener('click', () => {
    handleHandoffAllDoneToGemini();
  });

  const toggleConfig = () => {
    showConfigDrawer = !showConfigDrawer;
    render();
  };
  document.getElementById('toggle-config-btn')?.addEventListener('click', toggleConfig);
  document.getElementById('toggle-config-cwd-btn')?.addEventListener('click', toggleConfig);

  document.getElementById('toggle-auto-handoff-btn')?.addEventListener('click', () => {
    const order: AutoHandoffMode[] = ['cwd', 'all', 'sidebar', 'off'];
    const nextMode = order[(order.indexOf(autoHandoffMode) + 1) % order.length];
    autoHandoffMode = nextMode;
    if (nextMode === 'off') {
      for (const workerId of Array.from(pendingAutoHandoffTimers.keys())) {
        cancelPendingAutoHandoff(workerId);
      }
    }
    callServer('app_save_prefs', { autoHandoff: nextMode }).catch(() => {});
    const projName = shortPathName(effectiveProjectCwd());
    showToast(
      nextMode === 'cwd'
        ? `已开启：仅自动接管当前项目 (${projName}) 的任务`
        : nextMode === 'all'
        ? '已切换：所有项目任务完成后都自动通知 Gemini'
        : nextMode === 'sidebar'
        ? `已切换：仅当前项目 (${projName}) 侧边栏发起的任务自动通知`
        : '已关闭自动通知，仅手动点击「交给 Gemini」'
    );
    render();
  });

  document.getElementById('new-worker-btn')?.addEventListener('click', () => {
    composingNew = true;
    prunePreviewQueue(null);
    showDiffDrawer = false;
    showLogDrawer = false;
    diffWorkerId = null;
    logWorkerId = null;
    renamingWorkerId = null;
    syncFormFromContext(true);
    render();
    document.getElementById('prompt-input')?.focus();
  });

  document.querySelectorAll('[data-select-worker]').forEach((el) => {
    el.addEventListener('click', () => {
      const id = (el as HTMLElement).dataset.selectWorker;
      if (!id) return;
      composingNew = false;
      state.activeWorkerId = id;
      const notice = unreadCompletedWorkers.get(id);
      if (notice) notice.tabUnread = false;
      prunePreviewQueue(id);
      showDiffDrawer = false;
      showLogDrawer = false;
      diffWorkerId = null;
      logWorkerId = null;
      renamingWorkerId = null;
      diffContent = null;
      syncFormFromContext(true);
      render();
    });
  });

  document.querySelectorAll('[data-delete-worker]').forEach((el) => {
    el.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = (el as HTMLElement).dataset.deleteWorker;
      if (!id) return;
      const target = state.workers.find((x) => x.id === id);
      const notice = unreadCompletedWorkers.get(id);
      const needsConfirm = Boolean(target?.status === 'running' || (notice && !notice.bannerDismissed));
      if (needsConfirm && confirmDeleteWorkerId !== id) {
        confirmDeleteWorkerId = id;
        if (confirmDeleteTimer !== null) window.clearTimeout(confirmDeleteTimer);
        confirmDeleteTimer = window.setTimeout(() => {
          confirmDeleteWorkerId = null;
          render();
        }, 3000);
        showToast('任务正在运行或尚未验收，再点一次确认关闭');
        return;
      }
      confirmDeleteWorkerId = null;
      if (confirmDeleteTimer !== null) {
        window.clearTimeout(confirmDeleteTimer);
        confirmDeleteTimer = null;
      }
      const res = await callServer('app_delete_worker', { workerId: id });
      if (res?.structuredContent?.state) {
        stateGeneration += 1;
        state = res.structuredContent.state;
        detectWorkerTransitions(state.workers);
        draftPrompts.delete(id);
        prunePreviewQueue(state.activeWorkerId);
        if (renamingWorkerId === id) renamingWorkerId = null;
        if (diffWorkerId === id) {
          diffWorkerId = null;
          diffContent = null;
          showDiffDrawer = false;
        }
        if (logWorkerId === id) {
          logWorkerId = null;
          showLogDrawer = false;
        }
        syncFormFromContext(true);
        ensureTimers();
        render();
      }
    });
  });

  document.querySelectorAll('[data-toggle-msg]').forEach((el) => {
    el.addEventListener('click', () => {
      const key = (el as HTMLElement).dataset.toggleMsg;
      if (!key) return;
      if (expandedMsgIds.has(key)) expandedMsgIds.delete(key);
      else expandedMsgIds.add(key);
      render();
    });
  });

  document.getElementById('toggle-timeline-btn')?.addEventListener('click', () => {
    const w = activeWorker();
    if (!w) return;
    if (expandedTimelineWorkerIds.has(w.id)) expandedTimelineWorkerIds.delete(w.id);
    else expandedTimelineWorkerIds.add(w.id);
    render();
  });

  document.getElementById('quick-fix-btn')?.addEventListener('click', () => {
    const w = activeWorker();
    if (!w || w.status === 'running') return;
    const blockers = w.structuredReport?.blockers?.filter(Boolean) || [];
    const fixPrompt = [
      '请立即修复上一轮交卷报告中未通过的校验项或阻塞问题：',
      blockers.length ? blockers.map((b) => `- ${b}`).join('\n') : '- 请重新核查构建/单测失败原因并修复。',
      '修复完成后重新执行验证命令并汇报结果。',
    ].join('\n');
    sendPromptToWorker(w.id, fixPrompt);
  });

  const commitRename = async () => {
    const w = activeWorker();
    const input = document.getElementById('rename-input') as HTMLInputElement | null;
    const nextTitle = (input ? input.value : renameDraft).trim();
    if (!w || !nextTitle) {
      renamingWorkerId = null;
      render();
      return;
    }
    const res = await callServer('app_rename_worker', { workerId: w.id, title: nextTitle });
    renamingWorkerId = null;
    if (res?.isError) {
      showToast(res.content?.[0]?.text || '重命名失败');
    } else if (res?.structuredContent?.state) {
      stateGeneration += 1;
      state = res.structuredContent.state;
    }
    render();
  };

  document.getElementById('rename-worker-btn')?.addEventListener('click', () => {
    const w = activeWorker();
    if (!w) return;
    if (renamingWorkerId === w.id) {
      renamingWorkerId = null;
      render();
      return;
    }
    renamingWorkerId = w.id;
    renameDraft = w.title;
    render();
    const input = document.getElementById('rename-input') as HTMLInputElement | null;
    input?.focus();
    input?.select();
  });

  document.getElementById('save-rename-btn')?.addEventListener('click', commitRename);
  document.getElementById('cancel-rename-btn')?.addEventListener('click', () => {
    renamingWorkerId = null;
    render();
  });
  document.getElementById('rename-input')?.addEventListener('keydown', (e) => {
    if (e.isComposing || (e as KeyboardEvent).keyCode === 229) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      commitRename();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      renamingWorkerId = null;
      render();
    }
  });

  document.getElementById('model-select')?.addEventListener('change', (e) => {
    selectedModel = (e.target as HTMLSelectElement).value;
    const efforts = getEffortsForModel(selectedModel);
    if (!efforts.some((x) => x.effort === selectedEffort)) {
      selectedEffort = efforts[0]?.effort || 'high';
    }
    callServer('app_save_prefs', { defaultModel: selectedModel, defaultEffort: selectedEffort }).catch(() => {});
    render();
  });

  document.getElementById('effort-select')?.addEventListener('change', (e) => {
    selectedEffort = (e.target as HTMLSelectElement).value;
    callServer('app_save_prefs', { defaultEffort: selectedEffort }).catch(() => {});
    render();
  });

  document.getElementById('cwd-input')?.addEventListener('change', (e) => {
    selectedCwd = (e.target as HTMLInputElement).value.trim();
    if (selectedCwd) {
      callServer('app_save_prefs', { defaultCwd: selectedCwd }).catch(() => {});
    }
    render();
  });

  document.getElementById('worktree-check')?.addEventListener('change', (e) => {
    selectedWorktree = (e.target as HTMLInputElement).checked;
    render();
  });

  const stopActiveWorker = async () => {
    const w = activeWorker();
    if (!w) return;
    const res = await callServer('app_stop_worker', { workerId: w.id });
    if (res?.structuredContent?.state) {
      stateGeneration += 1;
      state = res.structuredContent.state;
      detectWorkerTransitions(state.workers);
      ensureTimers();
      render();
    }
  };
  document.getElementById('stop-worker-btn')?.addEventListener('click', stopActiveWorker);
  document.getElementById('composer-stop-btn')?.addEventListener('click', stopActiveWorker);

  document.getElementById('toggle-diff-btn')?.addEventListener('click', async () => {
    const w = activeWorker();
    if (!w) return;
    if (showDiffDrawer && diffWorkerId === w.id) {
      showDiffDrawer = false;
      diffWorkerId = null;
      render();
      return;
    }
    const seq = ++diffRequestSeq;
    const targetId = w.id;
    const res = await callServer('app_get_diff', { workerId: targetId });
    if (seq !== diffRequestSeq || activeWorker()?.id !== targetId) return;
    diffContent = res?.structuredContent?.diffInfo || { error: '无法获取 diff' };
    diffWorkerId = targetId;
    showDiffDrawer = true;
    render();
  });

  document.getElementById('close-diff-btn')?.addEventListener('click', () => {
    showDiffDrawer = false;
    diffWorkerId = null;
    render();
  });

  document.getElementById('toggle-log-btn')?.addEventListener('click', async () => {
    const w = activeWorker();
    if (!w) return;
    showLogDrawer = !(showLogDrawer && logWorkerId === w.id);
    if (showLogDrawer) {
      logWorkerId = w.id;
      await refreshState(true);
    } else {
      logWorkerId = null;
      render();
    }
  });

  document.getElementById('close-log-btn')?.addEventListener('click', () => {
    showLogDrawer = false;
    logWorkerId = null;
    render();
  });

  const handoffActive = async () => {
    const w = activeWorker();
    if (!w) return;
    cancelPendingAutoHandoff(w.id);
    autoHandedOffTurns.add(`${w.id}:${workerTurnKey(w)}`);
    const ok = await handleHandoffToGemini(w);
    if (ok) {
      const notice = unreadCompletedWorkers.get(w.id);
      if (notice) {
        notice.bannerDismissed = true;
        notice.tabUnread = false;
        render();
      }
    }
  };
  document.getElementById('handoff-btn')?.addEventListener('click', handoffActive);
  document.getElementById('banner-handoff-btn')?.addEventListener('click', handoffActive);

  document.getElementById('dismiss-banner-btn')?.addEventListener('click', () => {
    const w = activeWorker();
    if (!w) return;
    const notice = unreadCompletedWorkers.get(w.id);
    if (notice) {
      notice.bannerDismissed = true;
      notice.tabUnread = false;
      render();
    }
  });

  document.querySelectorAll('[data-open-lightbox]').forEach((el) => {
    el.addEventListener('click', () => {
      const path = (el as HTMLElement).dataset.openLightbox;
      const w = activeWorker();
      const found = w?.artifacts?.find((a) => a.path === path) || null;
      if (found) openLightbox(found, el as HTMLElement);
    });
  });

  document.querySelectorAll('[data-retry-artifact]').forEach((el) => {
    el.addEventListener('click', () => {
      const path = (el as HTMLElement).dataset.retryArtifact;
      const w = activeWorker();
      const found = w?.artifacts?.find((a) => a.path === path);
      if (found && w) {
        artifactFailedSet.delete(artifactCacheKey(found));
        ensureImagePreviews([found], w.id);
        render();
      }
    });
  });

  document.getElementById('close-lightbox-btn')?.addEventListener('click', closeLightbox);
  document.getElementById('lightbox-backdrop')?.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).id === 'lightbox-backdrop' || (e.target as HTMLElement).classList.contains('lightbox-stage')) {
      closeLightbox();
    }
  });

  document.querySelectorAll('[data-save-artifact]').forEach((el) => {
    el.addEventListener('click', async (e) => {
      e.stopPropagation();
      const path = (el as HTMLElement).dataset.saveArtifact;
      const w = activeWorker();
      if (!path) return;
      const res = await callServer('app_copy_artifact', { path, workerId: w?.id });
      if (res?.isError) {
        showToast(res.content?.[0]?.text || '保存失败');
      } else {
        if (res?.structuredContent?.state) {
          stateGeneration += 1;
          state = res.structuredContent.state;
        }
        const rel = res?.structuredContent?.relPath || '项目目录';
        showToast(`已保存到 ${rel}`);
      }
    });
  });

  document.querySelectorAll('[data-open-native]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const path = (el as HTMLElement).dataset.openNative;
      if (path) openNativeFile(path);
    });
  });

  document.querySelectorAll('[data-copy-path]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const path = (el as HTMLElement).dataset.copyPath;
      if (path) copyText(path, '已复制产物路径');
    });
  });

  document.querySelectorAll('[data-copy-code]').forEach((el) => {
    el.addEventListener('click', () => {
      const encoded = (el as HTMLElement).dataset.copyCode || '';
      copyText(decodeURIComponent(encoded), '已复制代码');
    });
  });

  document.getElementById('title-input')?.addEventListener('input', (e) => {
    draftNewTitle = (e.target as HTMLInputElement).value;
  });

  document.getElementById('prompt-input')?.addEventListener('input', (e) => {
    const ta = e.target as HTMLTextAreaElement;
    draftPrompts.set(currentDraftKey(), ta.value);
    autoResizePrompt(ta);
  });

  document.getElementById('send-btn')?.addEventListener('click', handleSubmitPrompt);
  document.getElementById('prompt-input')?.addEventListener('keydown', (e) => {
    if (e.isComposing || (e as KeyboardEvent).keyCode === 229) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmitPrompt();
    }
  });
}

function applyContextTheme(ctx: any) {
  if (!ctx) return;
  const hasFixedHeight = Number(ctx.containerDimensions?.height || 0) > 0;
  const maxH = Number(ctx.containerDimensions?.maxHeight || 0);
  const isInlineBubble = !hasFixedHeight && Number.isFinite(maxH) && maxH > 0;
  document.documentElement.classList.toggle('inline-mode', isInlineBubble);
  if (isInlineBubble) {
    document.documentElement.style?.setProperty?.('--inline-max-height', `${Math.max(240, Math.floor(maxH))}px`);
  } else {
    document.documentElement.style?.removeProperty?.('--inline-max-height');
  }
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme);
    document.documentElement.setAttribute('data-theme', ctx.theme);
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
}

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (lightboxArtifact) {
      e.preventDefault();
      closeLightbox();
    } else if (renamingWorkerId) {
      renamingWorkerId = null;
      render();
    } else if (showConfigDrawer) {
      showConfigDrawer = false;
      render();
    }
    return;
  }

  if (e.key === 'Tab' && lightboxArtifact) {
    const focusables = getLightboxFocusables();
    if (focusables.length === 0) {
      e.preventDefault();
      document.getElementById('lightbox-backdrop')?.focus?.();
      return;
    }
    const current = document.activeElement as HTMLElement | null;
    const idx = current ? focusables.indexOf(current) : -1;
    if (e.shiftKey) {
      if (idx <= 0) {
        e.preventDefault();
        focusables[focusables.length - 1].focus();
      }
    } else if (idx === -1 || idx >= focusables.length - 1) {
      e.preventDefault();
      focusables[0].focus();
    }
  }
});

app.ontoolinput = ({ arguments: args }: any) => {
  if (args?.cwd && typeof args.cwd === 'string') {
    pinnedCwd = args.cwd.trim();
  }
};

app.ontoolresult = (result: any) => {
  if (result?.structuredContent?.meta) {
    receivedToolResult = true;
    stateGeneration += 1;
    const incoming = result.structuredContent as PanelState;
    state = incoming;
    syncAutoHandoffFromMeta(state.meta);
    detectWorkerTransitions(state.workers);
    if (state.meta?.defaultCwd && pinnedCwd && !state.meta.workspaces.includes(pinnedCwd)) {
      state.meta.workspaces.unshift(pinnedCwd);
    }
    composingNew = false;
    renamingWorkerId = null;
    syncFormFromContext(true);
    ensureTimers();
    lastRenderedSignature = JSON.stringify({
      workers: state.workers,
      activeWorkerId: state.activeWorkerId,
      logTail: state.logTail || '',
    });
    render();
    if (incoming.workers.some((w: any) => w._compacted)) {
      refreshState(true);
    }
  }
};

app.onhostcontextchanged = (ctx: any) => {
  applyContextTheme(app.getHostContext() || ctx);
};

async function init() {
  render();
  await app.connect();
  const caps = app.getHostCapabilities() as any;
  canMessageHost = Boolean(caps?.message);
  applyContextTheme(app.getHostContext());
  if (!receivedToolResult) {
    await refreshState(false);
  }
  ensureTimers();
}

init().catch((err) => {
  const root = document.getElementById('app');
  if (root) {
    root.innerHTML = `<div style="padding:16px;font-family:system-ui;color:#fb7185">Codex Panel 初始化失败：${esc(
      err?.message || String(err)
    )}</div>`;
  }
});
