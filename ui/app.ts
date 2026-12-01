import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import { z } from 'zod';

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

const app = new App({ name: 'Codex Commander', version: '1.0.0' }, {});

let state: PanelState = {
  meta: {
    loginStatus: 'Checking...',
    defaultModel: 'gpt-6.2-sol',
    defaultEffort: 'high',
    defaultCwd: '',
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

// 客户端内存缓存已加载的图片缩略图 dataUri（按 path:mtimeMs 建键），使用单一有界队列避免触发 4 并发上限
const artifactPreviewCache = new Map<string, string>();
const artifactLoadingSet = new Set<string>();
const artifactFailedSet = new Set<string>();
const previewQueue: Array<{ item: ArtifactItem; workerId: string }> = [];
const MAX_PREVIEW_IN_FLIGHT = 2;

// 按会话维度隔离草稿，避免跨会话串文本及发送成功后残留在输入框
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
  }, 2000);
}

function renderInlineMd(text: string): string {
  const codeSpans: string[] = [];
  const withPlaceholders = esc(text).replace(/`([^`\n]+)`/g, (_m, code) => {
    const idx = codeSpans.push(`<code>${code}</code>`) - 1;
    return `\u0000CODE${idx}\u0000`;
  });
  return withPlaceholders
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*\n]+)\*/g, '<em>$1</em>')
    .replace(/\u0000CODE(\d+)\u0000/g, (_m, i) => codeSpans[Number(i)] || '');
}

function renderMessageHtml(raw: string): string {
  const parts = String(raw || '').split(/```([a-zA-Z0-9_+-]*)\n?([\s\S]*?)```/g);
  let html = '';
  for (let i = 0; i < parts.length; i += 3) {
    const block = parts[i] || '';
    const lines = block.split(/\r?\n/);
    let inList = false;
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) {
        if (inList) {
          html += '</ul>';
          inList = false;
        }
        continue;
      }
      if (/^[-*]\s+/.test(trimmed)) {
        if (!inList) {
          html += '<ul>';
          inList = true;
        }
        html += `<li>${renderInlineMd(trimmed.replace(/^[-*]\s+/, ''))}</li>`;
      } else {
        if (inList) {
          html += '</ul>';
          inList = false;
        }
        if (/^#{1,3}\s+/.test(trimmed)) {
          html += `<h3>${renderInlineMd(trimmed.replace(/^#{1,3}\s+/, ''))}</h3>`;
        } else if (/^>\s+/.test(trimmed)) {
          html += `<blockquote>${renderInlineMd(trimmed.replace(/^>\s+/, ''))}</blockquote>`;
        } else {
          html += `<p>${renderInlineMd(trimmed)}</p>`;
        }
      }
    }
    if (inList) html += '</ul>';

    if (i + 2 < parts.length) {
      const lang = esc(parts[i + 1] || 'code');
      const code = parts[i + 2] || '';
      const encoded = encodeURIComponent(code);
      html += `
        <div class="code-wrap">
          <div class="code-head">
            <span>${lang}</span>
            <button class="btn btn-xs btn-ghost" data-copy-code="${encoded}">复制</button>
          </div>
          <pre>${esc(code)}</pre>
        </div>
      `;
    }
  }
  return html;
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

function shortPathName(p: string): string {
  if (!p) return '未设置目录';
  const segs = p.split('/').filter(Boolean);
  return segs[segs.length - 1] || p;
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
      idlePollTimer = window.setInterval(() => refreshState(false), 6000);
    }
  }

  if (hasRunning && elapsedTimer === null) {
    elapsedTimer = window.setInterval(() => {
      const el = document.getElementById('live-timer');
      const w = activeWorker();
      if (el && w?.status === 'running') {
        el.textContent = formatElapsed(w.turnStartedAt || w.updatedAt);
      }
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
      if (reqLogFor) {
        logWorkerId = reqLogFor;
      }
      if (keepActive && state.workers.some((w) => w.id === keepActive)) {
        state.activeWorkerId = keepActive;
      } else if (!composingNew) {
        state.activeWorkerId = state.workers[0]?.id || null;
      }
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
    // fallback for sandboxed iframes without Clipboard API permission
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

async function handleSubmitPrompt() {
  const promptEl = document.getElementById('prompt-input') as HTMLTextAreaElement | null;
  const titleEl = document.getElementById('title-input') as HTMLInputElement | null;
  const cwdInputEl = document.getElementById('cwd-input') as HTMLInputElement | null;
  if (!promptEl) return;
  const submitKey = promptEl.dataset?.draftKey || currentDraftKey();
  const submittedRaw = promptEl.value;
  const prompt = submittedRaw.trim();
  if (!prompt || busySubmit) return;

  draftPrompts.set(submitKey, submittedRaw);
  if (titleEl) draftNewTitle = titleEl.value;
  const titleVal = titleEl ? titleEl.value.trim() : draftNewTitle.trim();
  const cwdVal = cwdInputEl ? cwdInputEl.value.trim() : selectedCwd;
  if (cwdVal) selectedCwd = cwdVal;

  busySubmit = true;
  render();

  try {
    const w = activeWorker();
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
        composingNew = false;
        showConfigDrawer = false;
        showDiffDrawer = false;
        showLogDrawer = false;
        renamingWorkerId = null;
        if (draftPrompts.get('NEW') === submittedRaw) {
          draftPrompts.delete('NEW');
        }
        if (draftNewTitle.trim() === titleVal) {
          draftNewTitle = '';
        }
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

async function handleHandoffToGemini(w: Worker) {
  if (!canMessageHost) return;
  const imageArtifacts = (w.artifacts || []).filter((a) => a.kind === 'image').map((a) => a.path);
  const fileArtifacts = (w.artifacts || []).filter((a) => a.kind === 'file').map((a) => a.path);
  const summary = (w.lastMessage || w.error || '').slice(0, 1200);
  const statusDesc =
    w.status === 'done'
      ? '已完成'
      : w.status === 'running'
      ? '仍在执行中（当前为中途汇报）'
      : `状态为 ${statusLabel(w.status)}`;

  const text = [
    `Codex Worker [${w.title}] (${w.id}, 模型 ${w.model}/${w.effort}${w.mode === 'review' ? ', Review' : ''}) ${statusDesc}，请 Gemini 负责验收：`,
    `- 工作目录: \`${w.cwd}\``,
    w.worktreePath ? `- 隔离 Worktree: \`${w.worktreePath}\`${w.worktreeBranch ? ` (分支 \`${w.worktreeBranch}\`)` : ''}` : '',
    `- 状态: ${statusLabel(w.status)}`,
    imageArtifacts.length ? `- 生成图片产物:\n  ${imageArtifacts.map((p) => `\`${p}\``).join('\n  ')}` : '',
    fileArtifacts.length ? `- 变更文件:\n  ${fileArtifacts.map((p) => `\`${p}\``).join('\n  ')}` : '',
    summary ? `\nCodex 汇报摘要：\n${summary}` : '',
    `\n请审阅产物或 \`git diff\`（worktree 改动需经审核后再决定是否合并）；如有前端或图片产物，请亲自把关视觉审美。`,
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const res = await app.sendMessage({
      role: 'user',
      content: [{ type: 'text', text }],
    });
    if (res?.isError) {
      showToast('发送到主对话被拒绝');
    } else {
      showToast('已发送给 Gemini 主对话');
    }
  } catch {
    showToast('发送到主对话失败');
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
      return `
        <div class="worker-tab ${isActive ? 'active' : ''}">
          <button type="button" class="worker-tab-select" data-select-worker="${esc(item.id)}" title="${esc(item.title)} (${esc(item.model)})">
            <span class="dot ${statusDotClass(item.status)}"></span>
            <span class="worker-tab-title">${esc(item.title)}</span>
          </button>
          <button type="button" class="worker-tab-close" data-delete-worker="${esc(item.id)}" aria-label="关闭 ${esc(item.title)}" title="关闭">×</button>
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
          支持随时点右上角 <b>+ 新建</b> 多开并行，生成的代码和图片产物都会实时呈现在这里。
        </p>
      </div>
    `;
  } else {
    const latestEvt = w.events?.[w.events.length - 1];
    const imageArtifacts = (w.artifacts || []).filter((a) => a.kind === 'image');
    const fileArtifacts = (w.artifacts || []).filter((a) => a.kind !== 'image');

    const artifactsHtml =
      imageArtifacts.length > 0 || fileArtifacts.length > 0
        ? `
          <div class="artifacts-section">
            <div class="artifacts-head">
              <span>产物输出 (${imageArtifacts.length} 图 · ${fileArtifacts.length} 文件)</span>
              ${
                imageArtifacts.length > 0
                  ? `<span class="hint">点击图片放大 · 支持原生标签打开</span>`
                  : ''
              }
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
                                  ? `<span class="image-thumb-loading">加载失败 · 点此重试</span>`
                                  : `<span class="image-thumb-loading">加载预览中…</span>`
                              }
                            </button>
                            <div class="image-card-foot">
                              <span class="image-name" title="${esc(img.path)}">${esc(img.name)}</span>
                              <div class="action-bar">
                                <button class="btn btn-xs btn-ghost" data-save-artifact="${esc(img.path)}" title="复制到当前项目目录">存项目</button>
                                <button class="btn btn-xs btn-ghost" data-open-native="${esc(img.path)}" title="在标签页打开原图">打开</button>
                                <button class="btn btn-xs btn-ghost" data-copy-path="${esc(img.path)}" title="复制完整路径">路径</button>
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
              ? '<span class="badge badge-gemini">Gemini 派单</span>'
              : '<span class="badge badge-sidebar">我</span>'
            : `<span class="badge badge-model">${esc(m.model || w.model)} · ${esc(m.effort || w.effort)}</span>`;
        return `
          <div class="msg ${m.role}">
            <div class="msg-head">
              <span>${who}</span>
              <span class="action-bar">${m.role === 'assistant' ? formatUsageBadge(m.usage) : ''}<span>${esc(
          formatTime(m.ts)
        )}</span></span>
            </div>
            <div class="msg-body">${renderMessageHtml(m.text)}</div>
          </div>
        `;
      })
      .join('');

    const errHtml = w.error ? `<div class="error-box">${esc(w.error)}</div>` : '';

    const diffDrawerHtml =
      showDiffDrawer && diffContent && diffWorkerId === w.id
        ? `
          <div class="drawer-box">
            <div class="drawer-head">
              <span>${diffContent.isWorktree ? 'Worktree Diff' : 'Git Diff'} (${esc(
            diffContent.branch || '非 Git 目录'
          )})</span>
              <button class="btn btn-xs btn-ghost" id="close-diff-btn">收起</button>
            </div>
            <pre class="drawer-pre">${esc(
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
                      .join('\n\n') || '工作区干净，暂无未提交改动')
            )}</pre>
          </div>
        `
        : '';

    const logDrawerHtml =
      showLogDrawer && logWorkerId === w.id
        ? `
          <div class="drawer-box">
            <div class="drawer-head">
              <span>原始执行日志（末尾 100 行）</span>
              <button class="btn btn-xs btn-ghost" id="close-log-btn">收起</button>
            </div>
            <pre class="drawer-pre">${esc(state.logTail || '暂无日志')}</pre>
          </div>
        `
      : '';

    mainHtml = `
      <div class="status-card">
        <div class="status-left">
          <span class="dot ${statusDotClass(w.status)}"></span>
          <strong>${statusLabel(w.status)}</strong>
          ${
            w.status === 'running'
              ? `<span class="timer-pill" id="live-timer">${formatElapsed(w.turnStartedAt || w.updatedAt)}</span>`
              : ''
          }
          ${w.mode === 'review' ? '<span class="badge badge-gemini">Review</span>' : ''}
          ${
            w.useWorktree
              ? `<span class="badge badge-worktree" title="${esc(w.worktreePath || '独立 worktree')}">${esc(
                  w.worktreeBranch || 'worktree'
                )}</span>`
              : ''
          }
          ${
            w.structuredReport
              ? `<span class="badge ${w.structuredReport.checksPassed ? 'badge-sidebar' : 'badge-worktree'}">${
                  w.structuredReport.checksPassed ? '自检通过' : '需关注'
                }</span>`
              : ''
          }
          ${formatUsageBadge(w.totalUsage || w.usage)}
          ${latestEvt ? `<span class="status-event" title="${esc(latestEvt.text)}">${esc(latestEvt.text)}</span>` : ''}
        </div>
        <div class="action-bar">
          ${
            w.status === 'running'
              ? `<button class="btn btn-xs btn-danger" id="stop-worker-btn">停止</button>`
              : ''
          }
          <button class="btn btn-xs btn-ghost" id="rename-worker-btn" title="重命名">改名</button>
          <button class="btn btn-xs" id="toggle-diff-btn">Diff</button>
          <button class="btn btn-xs" id="toggle-log-btn">日志</button>
          <button class="btn btn-xs btn-handoff" id="handoff-btn" ${
            canMessageHost ? '' : 'disabled title="请在对话右侧辅助栏中打开以启用一键转交"'
          }>交给 Gemini</button>
        </div>
        ${
          renamingWorkerId === w.id
            ? `<div class="rename-inline">
                <input class="input" id="rename-input" value="${esc(renameDraft)}" placeholder="输入新的会话标题…" />
                <button class="btn btn-xs btn-primary" id="save-rename-btn">保存</button>
                <button class="btn btn-xs btn-ghost" id="cancel-rename-btn">取消</button>
              </div>`
            : ''
        }
      </div>
      ${artifactsHtml}
      ${errHtml}
      ${diffDrawerHtml}
      ${logDrawerHtml}
      <div class="chat-list">${msgsHtml}</div>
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
  const authLabel =
    runningCount > 0
      ? `${runningCount} 运行中`
      : isLoggedIn
      ? 'ChatGPT 订阅'
      : isCheckingLogin
      ? '检查登录中…'
      : '未登录 Codex';

  root.innerHTML = `
    <div class="app-shell" ${lightboxArtifact ? 'aria-hidden="true" inert' : ''}>
      <header class="topbar">
        <div class="brand">
          <div class="brand-mark">&gt;_</div>
          <div class="brand-meta">
            <span class="brand-title">Codex</span>
            <span class="brand-sub" title="${esc(loginRaw)}">
              <span class="dot ${authDotClass}"></span>
              <span>${esc(authLabel)}</span>
            </span>
          </div>
        </div>
        <div class="topbar-actions">
          ${
            finishedCount > 0
              ? `<button class="btn btn-xs btn-ghost" id="clear-finished-btn" title="清理已完成会话">清空</button>`
              : ''
          }
          <button class="btn btn-xs ${showUsageDrawer ? 'btn-primary' : 'btn-ghost'}" id="toggle-usage-btn" title="查看今日与累计 Token 用量统计">用量</button>
          <button class="btn btn-xs btn-ghost" id="start-review-btn" title="用 codex exec review 对当前目录未提交改动做只读审查">审查</button>
          <button class="btn btn-xs btn-ghost" id="refresh-btn" title="刷新">刷新</button>
          <button class="btn btn-xs btn-primary" id="new-worker-btn">+ 新建</button>
        </div>
      </header>

      <div class="worker-strip">
        ${tabsHtml || '<span class="hint">暂无会话 · 点右上角新建或直接发送</span>'}
      </div>

      <section class="config-bar">
        <div class="config-summary-row">
          <div class="pill-group">
            <button class="meta-pill accent" id="toggle-config-btn" title="点击切换模型与推理强度">
              ${esc(selectedModel)} · ${esc(selectedEffort)}
            </button>
            <button class="meta-pill" id="toggle-config-cwd-btn" title="${esc(selectedCwd)}">
              📁 ${esc(shortPathName(selectedCwd))}
            </button>
            ${
              (!w || composingNew) && selectedWorktree
                ? `<span class="badge badge-worktree">worktree</span>`
                : ''
            }
          </div>
          <button class="btn btn-xs btn-ghost" id="toggle-config-arrow">${showConfigDrawer ? '收起' : '设置'}</button>
        </div>

        ${
          showConfigDrawer
            ? `
          <div class="config-drawer">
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
      </section>
      ${renderUsageDrawerHtml()}

      <main class="main-body" id="main-scroll">
        ${mainHtml}
      </main>

      <footer class="composer">
        ${
          !w || composingNew
            ? `<input class="input" id="title-input" placeholder="会话标题（可选，如：后端 API）" />`
            : ''
        }
        <textarea class="textarea" id="prompt-input" data-draft-key="${esc(draftKey)}" placeholder="${
          !w || composingNew
            ? '给 Codex 下达指令（Enter 发送，Shift+Enter 换行）...'
            : '继续向当前 Codex 追问或下发下一步（Enter 发送）...'
        }"></textarea>
        <div class="composer-foot">
          <span class="hint">${
            toastText
              ? `<strong style="color:var(--accent)">${esc(toastText)}</strong>`
              : w && !composingNew
              ? `Thread ${esc(w.threadId ? w.threadId.slice(0, 8) : '待建立')}`
              : 'Enter 发送 · 支持多开'
          }</span>
          <button class="btn btn-primary" id="send-btn" ${busySubmit || w?.status === 'running' ? 'disabled' : ''}>
            ${busySubmit ? '启动中...' : w && !composingNew ? '发送' : '启动'}
          </button>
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
      renamingWorkerId = null;
      diffWorkerId = null;
      logWorkerId = null;
      syncFormFromContext(true);
      ensureTimers();
      render();
    }
  });

  const toggleConfig = () => {
    showConfigDrawer = !showConfigDrawer;
    render();
  };
  document.getElementById('toggle-config-btn')?.addEventListener('click', toggleConfig);
  document.getElementById('toggle-config-cwd-btn')?.addEventListener('click', toggleConfig);
  document.getElementById('toggle-config-arrow')?.addEventListener('click', toggleConfig);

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
      const res = await callServer('app_delete_worker', { workerId: id });
      if (res?.structuredContent?.state) {
        stateGeneration += 1;
        state = res.structuredContent.state;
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

  document.getElementById('stop-worker-btn')?.addEventListener('click', async () => {
    const w = activeWorker();
    if (!w) return;
    const res = await callServer('app_stop_worker', { workerId: w.id });
    if (res?.structuredContent?.state) {
      stateGeneration += 1;
      state = res.structuredContent.state;
      ensureTimers();
      render();
    }
  });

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
    if (seq !== diffRequestSeq || activeWorker()?.id !== targetId) {
      return;
    }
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

  document.getElementById('handoff-btn')?.addEventListener('click', async () => {
    const w = activeWorker();
    if (w) await handleHandoffToGemini(w);
  });

  document.querySelectorAll('[data-open-lightbox]').forEach((el) => {
    el.addEventListener('click', () => {
      const path = (el as HTMLElement).dataset.openLightbox;
      const w = activeWorker();
      const found = w?.artifacts?.find((a) => a.path === path) || null;
      if (found) {
        openLightbox(found, el as HTMLElement);
      }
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

  document.getElementById('close-lightbox-btn')?.addEventListener('click', () => {
    closeLightbox();
  });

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
      const res = await callServer('app_copy_artifact', {
        path,
        workerId: w?.id,
      });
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
    draftPrompts.set(currentDraftKey(), (e.target as HTMLTextAreaElement).value);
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
  // 仅在无固定高度、仅有 maxHeight 的聊天内联气泡模式下限制高度；侧边栏与全屏边栏始终 100vh 铺满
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
    // 若 open_codex_panel 为满足 1 MiB 上限返回了裁剪态，立即拉取完整数据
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
