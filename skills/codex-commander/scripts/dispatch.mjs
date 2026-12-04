#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import {
  DEFAULT_REPORT_SCHEMA,
  getWorker,
  runCodexTurn,
} from '../../../server/codex-runner.mjs';

const { values } = parseArgs({
  options: {
    cwd: { type: 'string', short: 'C' },
    title: { type: 'string', short: 't' },
    model: { type: 'string', short: 'm' },
    effort: { type: 'string', short: 'e' },
    speed: { type: 'string' },
    sandbox: { type: 'string', short: 's' },
    worktree: { type: 'boolean', default: false },
    worker: { type: 'string', short: 'w' },
    resume: { type: 'string', short: 'r' },
    prompt: { type: 'string', short: 'p' },
    image: { type: 'string', short: 'i', multiple: true },
    structured: { type: 'boolean', default: false },
    schema: { type: 'string' },
    batch: { type: 'string' },
    review: { type: 'boolean', default: false },
    uncommitted: { type: 'boolean', default: false },
    base: { type: 'string' },
    commit: { type: 'string' },
  },
});

if (!values.review && !values.prompt) {
  console.error('Missing required --prompt (or pass --review)');
  process.exit(2);
}
if (values.review && (values.worker || values.resume)) {
  console.error('--review cannot be combined with --worker or --resume');
  process.exit(2);
}
if (values.worker && values.resume) {
  console.error('--worker and --resume cannot be combined; pass only one to continue a session');
  process.exit(2);
}

let outputSchemaPath = values.schema || '';
if (values.structured && !outputSchemaPath && existsSync(DEFAULT_REPORT_SCHEMA)) {
  outputSchemaPath = DEFAULT_REPORT_SCHEMA;
}

let reviewTarget = 'uncommitted';
if (values.review) {
  const targetFlags = [
    values.uncommitted ? '--uncommitted' : null,
    values.base ? '--base' : null,
    values.commit ? '--commit' : null,
    values.prompt ? '--prompt' : null,
  ].filter(Boolean);
  if (targetFlags.length > 1) {
    console.error(`Review mode accepts only one target (${targetFlags.join(', ')})`);
    process.exit(2);
  }
  if (values.base) reviewTarget = 'base';
  else if (values.commit) reviewTarget = 'commit';
  else if (values.prompt) reviewTarget = 'custom';
}

const existing = values.worker ? getWorker(values.worker) : null;
if (values.worker && !existing) {
  console.error(`Worker not found: ${values.worker}`);
  process.exit(1);
}
const { worker, done } = runCodexTurn({
  mode: values.review ? 'review' : 'exec',
  reviewTarget,
  baseBranch: values.base || '',
  commitSha: values.commit || '',
  workerId: values.worker,
  title: values.title || existing?.title,
  prompt: values.prompt || '',
  cwd: values.cwd,
  model: values.model,
  effort: values.effort,
  speed: values.speed,
  sandbox: values.sandbox || (existing ? undefined : 'workspace-write'),
  useWorktree: values.worktree ? true : existing ? undefined : false,
  source: 'gemini',
  images: values.image || [],
  resumeThreadId: values.resume,
  outputSchemaPath,
  batchId: values.batch || '',
});

console.error(
  `[codex-dispatch] started mode=${worker.mode} worker=${worker.id} model=${worker.model} effort=${worker.effort}`
);
const finalWorker = await done;

const summary = {
  workerId: finalWorker.id,
  batchId: finalWorker.batchId || null,
  mode: finalWorker.mode,
  threadId: finalWorker.threadId,
  status: finalWorker.status,
  deliveryStatus: finalWorker.deliveryStatus || finalWorker.status,
  exitCode: finalWorker.exitCode,
  model: finalWorker.model,
  effort: finalWorker.effort,
  speed: finalWorker.speed || 'standard',
  cwd: finalWorker.cwd,
  worktreePath: finalWorker.worktreePath || null,
  worktreeBranch: finalWorker.worktreeBranch || null,
  changedFiles: finalWorker.changedFiles || [],
  artifacts: (finalWorker.artifacts || []).map((a) => ({ path: a.path, kind: a.kind })),
  structuredReport: finalWorker.structuredReport || null,
  usage: finalWorker.usage || null,
  error: finalWorker.error || null,
  lastMessage: finalWorker.lastMessage || '',
};

console.log(JSON.stringify(summary, null, 2));
if (finalWorker.status !== 'done') {
  process.exit(finalWorker.exitCode || 1);
}
