#!/usr/bin/env node
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const TEMP_ROOT = mkdtempSync(join(tmpdir(), 'codex-panel-test-'));
const DATA_DIR = join(TEMP_ROOT, 'data');
process.env.CODEX_PANEL_DATA_DIR = DATA_DIR;

const runner = await import(new URL('../server/codex-runner.mjs', import.meta.url));

function initTempGitRepo(dir) {
  mkdirSync(dir, { recursive: true });
  execFileSync('git', ['-C', dir, 'init'], { stdio: 'ignore' });
  execFileSync('git', ['-C', dir, 'config', 'user.email', 'test@example.com'], { stdio: 'ignore' });
  execFileSync('git', ['-C', dir, 'config', 'user.name', 'Test User'], { stdio: 'ignore' });
  writeFileSync(join(dir, 'README.md'), '# temp repo\n', 'utf8');
  execFileSync('git', ['-C', dir, 'add', '.'], { stdio: 'ignore' });
  execFileSync('git', ['-C', dir, 'commit', '-m', 'init'], { stdio: 'ignore' });
}

function sendRpc(proc, msg) {
  return new Promise((resolvePromise, rejectPromise) => {
    let buffer = '';
    const onData = (chunk) => {
      buffer += chunk.toString('utf8');
      const idx = buffer.indexOf('\n');
      if (idx !== -1) {
        const line = buffer.slice(0, idx).trim();
        proc.stdout.off('data', onData);
        try {
          resolvePromise(JSON.parse(line));
        } catch (err) {
          rejectPromise(err);
        }
      }
    };
    proc.stdout.on('data', onData);
    proc.stdin.write(`${JSON.stringify(msg)}\n`);
  });
}

let passed = 0;
async function runTest(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  } catch (err) {
    console.error(`FAIL: ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

try {
  // 1. H1: Managed worktree isolation & no unverified snapshot guessing
  const repoA = join(TEMP_ROOT, 'workspace', 'repo-a');
  const repoB = join(TEMP_ROOT, 'workspace', 'repo-b');
  initTempGitRepo(repoA);
  initTempGitRepo(repoB);

  let workerAId = '';
  let workerBId = '';

  await runTest('H1: 同仓库并发创建两个 worktree 归属唯一且已验证', async () => {
    const specA = runner.prepareCodexJob({
      title: 'WT A',
      prompt: 'task A',
      cwd: repoA,
      useWorktree: true,
      source: 'gemini',
    });
    const specB = runner.prepareCodexJob({
      title: 'WT B',
      prompt: 'task B',
      cwd: repoA,
      useWorktree: true,
      source: 'gemini',
    });
    workerAId = specA.id;
    workerBId = specB.id;

    const wA = runner.getWorker(workerAId);
    const wB = runner.getWorker(workerBId);
    assert.ok(wA.worktreePath && wB.worktreePath, 'both workers must have worktreePath');
    assert.notEqual(wA.worktreePath, wB.worktreePath, 'worktreePath must be distinct');
    assert.equal(wA.worktreeVerified, true);
    assert.equal(wB.worktreeVerified, true);
    assert.equal(wA.worktreeManaged, true);
    assert.equal(wB.worktreeManaged, true);
    assert.equal(specA.spawnCwd, wA.worktreePath);
    assert.equal(specB.spawnCwd, wB.worktreePath);
    assert.ok(!specA.args.includes('--worktree'), 'managed worktree should not pass --worktree to codex');
  });

  await runTest('H1: detectWorkerWorktree 绝不通过快照差集猜测未验证 worktree', async () => {
    const fakeWorker = {
      id: 'w-unverified-test',
      cwd: repoA,
      threadId: null,
      worktreePath: null,
      worktreeVerified: false,
    };
    const detected = runner.detectWorkerWorktree(fakeWorker);
    assert.equal(detected, null);
  });

  await runTest('H1: worktree 目录丢失时 Diff 与续聊拒绝静默回退主工作区', async () => {
    const wA = runner.getWorker(workerAId);
    // 先把状态改为 done，以便测试续聊时的 worktree 丢失拦截
    wA.status = 'done';
    runner.saveWorker(wA);

    rmSync(wA.worktreePath, { recursive: true, force: true });

    const diffRes = runner.getGitDiffSummary(wA.cwd, wA);
    assert.ok(diffRes.error && diffRes.error.includes('已不存在'), `expected missing worktree error, got: ${JSON.stringify(diffRes)}`);

    assert.throws(
      () =>
        runner.prepareCodexJob({
          workerId: workerAId,
          prompt: 'follow up',
          source: 'sidebar',
        }),
      /隔离 worktree 目录已不存在/
    );
  });

  await runTest('H2: isSameProjectPath 按规范化项目根匹配，父目录不误匹配子仓库', async () => {
    const parentDir = join(TEMP_ROOT, 'workspace');
    const subDirA = join(repoA, 'src');
    mkdirSync(subDirA, { recursive: true });

    assert.equal(runner.isSameProjectPath(parentDir, repoA), false);
    assert.equal(runner.isSameProjectPath(repoA, repoB), false);
    assert.equal(runner.isSameProjectPath(repoA, subDirA), true);
  });

  await runTest('H3: 运行中启动窗口（尚无 PID）拒绝重复续聊', async () => {
    const wB = runner.getWorker(workerBId);
    assert.equal(wB.status, 'running');
    assert.equal(wB.pid, null);
    assert.throws(
      () =>
        runner.prepareCodexJob({
          workerId: workerBId,
          prompt: 'double click reply',
          source: 'sidebar',
        }),
      /正在执行中/
    );
  });

  await runTest('M5: 多进程并发写入 Token 账本不丢账', async () => {
    runner.resetUsageStats();
    const script = `
      import { recordUsageStats } from ${JSON.stringify(new URL('../server/codex-runner.mjs', import.meta.url).href)};
      for (let i = 0; i < 10; i++) {
        recordUsageStats('gpt-6.2-sol', { input_tokens: 100, output_tokens: 20, reasoning_output_tokens: 5 });
      }
    `;
    const runChild = () =>
      new Promise((res, rej) => {
        const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
          env: { ...process.env, CODEX_PANEL_DATA_DIR: DATA_DIR },
          stdio: 'inherit',
        });
        child.on('exit', (code) => (code === 0 ? res() : rej(new Error(`exit ${code}`))));
        child.on('error', rej);
      });

    await Promise.all([runChild(), runChild()]);
    const summary = runner.getUsageSummary();
    assert.equal(summary.total.turns, 20);
    assert.equal(summary.total.input_tokens, 2000);
    assert.equal(summary.total.output_tokens, 400);
  });

  await runTest('M6: readWorkerLogTail 读取准确且无脏字节', async () => {
    const logPath = runner.workerLogPath(workerAId);
    writeFileSync(logPath, 'line1\nline2\nline3\n', 'utf8');
    const tail = runner.readWorkerLogTail(workerAId, 10, 4096);
    assert.equal(tail, 'line1\nline2\nline3\n');
    assert.ok(!tail.includes('\0'));
  });

  await runTest('H4: MCP open_codex_panel 仅返回轻量摘要且 app_authorize_file 拒绝越界路径', async () => {
    const serverProc = spawn(process.execPath, [join(ROOT, 'server', 'index.mjs')], {
      env: { ...process.env, CODEX_PANEL_DATA_DIR: DATA_DIR },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    try {
      const initRes = await sendRpc(serverProc, {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-11-25' },
      });
      assert.equal(initRes.result.protocolVersion, '2025-11-25');

      const openRes = await sendRpc(serverProc, {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'open_codex_panel', arguments: { workerId: workerAId } },
      });
      const sc = openRes.result.structuredContent;
      assert.equal(sc.activeWorkerId, workerAId);
      assert.ok(sc.workers.some((w) => w.id === workerAId), 'activeWorkerId must be preserved');
      assert.ok(sc.workers.every((w) => w._compacted === true && w.messages.length === 0 && w.artifacts.length === 0));

      const badAuthRes = await sendRpc(serverProc, {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'app_authorize_file', arguments: { path: '/etc/hosts', workerId: workerAId } },
      });
      assert.equal(badAuthRes.result.isError, true, 'unauthorized path must be rejected');

      // P1: app_get_state 仅对 activeWorkerId 返回全量，其余非活动会话返回 _summaryOnly
      const stateRes = await sendRpc(serverProc, {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'app_get_state', arguments: { activeWorkerId: workerAId } },
      });
      const pollWorkers = stateRes.result.structuredContent.workers;
      const activeW = pollWorkers.find((w) => w.id === workerAId);
      const otherW = pollWorkers.find((w) => w.id === workerBId);
      assert.ok(activeW && !activeW._summaryOnly, 'active worker should have full payload');
      assert.ok(otherW && otherW._summaryOnly === true && otherW.messages.length === 0, 'non-active worker should be summary-only');

      // P1: MCP 未知工具返回 JSON-RPC -32602 错误
      const unknownToolRes = await sendRpc(serverProc, {
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: { name: 'non_existent_tool', arguments: {} },
      });
      assert.equal(unknownToolRes.error?.code, -32602, 'unknown tool must return JSON-RPC -32602');
    } finally {
      serverProc.kill('SIGTERM');
    }
  });

  await runTest('P1: 受管 worktree 脏文件保护、强制回收与自动清理保护', async () => {
    const wB = runner.getWorker(workerBId);
    wB.status = 'done';
    runner.saveWorker(wB);

    // 在受管 worktree 内写入未提交脏文件
    writeFileSync(join(wB.worktreePath, 'dirty.txt'), 'uncommitted change\n', 'utf8');
    const st = runner.getWorktreeStatus(wB);
    assert.equal(st.managed, true);
    assert.equal(st.exists, true);
    assert.equal(st.dirtyCount, 1);

    // 未回收受管 worktree 的会话不会被 pruneFinishedWorkers 自动删掉
    const pruneRes = runner.pruneFinishedWorkers({ maxKeep: 1, maxAgeDays: 1, nowMs: Date.now() + 10 * 86400_000 });
    assert.ok(!pruneRes.removedIds.includes(workerBId), 'active managed worktree worker must be protected from auto-prune');

    // 不带 force 拒绝回收脏 worktree
    const noForceRes = runner.cleanupWorkerWorktree(workerBId, { force: false });
    assert.equal(noForceRes.cleaned, false);
    assert.equal(noForceRes.needsForce, true);

    // 带 force 成功回收并清理目录
    const forceRes = runner.cleanupWorkerWorktree(workerBId, { force: true });
    assert.equal(forceRes.cleaned, true);
    assert.equal(existsSync(wB.worktreePath), false);
    assert.ok(runner.getWorker(workerBId).worktreeCleanedAt);
  });

  await runTest('P1: deliveryStatus 区分 ok / partial / blocked / checks_failed', async () => {
    assert.equal(runner.computeDeliveryStatus({ status: 'done', structuredReport: { status: 'completed', checksPassed: true } }), 'ok');
    assert.equal(runner.computeDeliveryStatus({ status: 'done', structuredReport: { status: 'partial', checksPassed: true } }), 'partial');
    assert.equal(runner.computeDeliveryStatus({ status: 'done', structuredReport: { status: 'blocked', checksPassed: false } }), 'blocked');
    assert.equal(runner.computeDeliveryStatus({ status: 'done', structuredReport: { status: 'completed', checksPassed: false } }), 'checks_failed');
  });

  await runTest('P1: package.json / plugin.json / server / UI 版本号一致', async () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    const plugin = JSON.parse(readFileSync(join(ROOT, 'plugin.json'), 'utf8'));
    const serverSrc = readFileSync(join(ROOT, 'server', 'index.mjs'), 'utf8');
    const uiSrc = readFileSync(join(ROOT, 'ui', 'app.ts'), 'utf8');
    assert.equal(pkg.version, plugin.version);
    assert.ok(serverSrc.includes(`version: '${pkg.version}'`), 'server/index.mjs version mismatch');
    assert.ok(uiSrc.includes(`version: '${pkg.version}'`), 'ui/app.ts version mismatch');
  });

  await runTest('P2: 构建产物包含 Codex 风格滑块、1.5x 速度、浅色对比度与减少动效规则', async () => {
    const html = readFileSync(join(ROOT, 'dist', 'app.html'), 'utf8');
    assert.ok(html.includes('codex-range'), 'missing codex-range slider');
    assert.ok(html.includes('1.5x'), 'missing 1.5x speed label');
    assert.ok(html.includes('prefers-reduced-motion'), 'missing reduced-motion media query');
    assert.ok(html.includes('connection-banner'), 'missing connection-banner');
    assert.ok(html.includes('cwd-readonly'), 'missing cwd-readonly style');
  });

  console.log(`\nAll ${passed} P0+P1+P2 regression tests completed.`);
} finally {
  rmSync(TEMP_ROOT, { recursive: true, force: true });
}
