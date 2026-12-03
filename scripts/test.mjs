import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// The suite uses only Node built-ins. The build case uses the project's installed dependencies.
const repoRoot = new URL('../', import.meta.url);
const tempRoot = realpathSync(mkdtempSync(join(tmpdir(), 'codex-panel-test-')));
const dayMs = 86_400_000;
let passed = 0;
let failed = 0;

function runNode(args, { cwd = repoRoot, env = process.env, input } = {}) {
  const result = spawnSync(process.execPath, args, {
    cwd,
    env,
    input,
    encoding: 'utf8',
    timeout: 20_000,
    killSignal: 'SIGKILL',
    maxBuffer: 2 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  assert.equal(result.signal, null, result.stderr);
  return result;
}

function runSuccessfulNode(args, options) {
  const result = runNode(args, options);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout;
}

async function test(name, run) {
  const caseId = passed + failed + 1;
  const dir = join(tempRoot, String(caseId));
  const workspace = join(dir, 'workspace');
  mkdirSync(workspace, { recursive: true });
  process.env.CODEX_PANEL_DATA_DIR = join(dir, 'data');
  process.env.CODEX_HOME = join(dir, 'codex-home');
  try {
    // Each case loads its own runner instance, including its in-memory caches.
    const runner = await import('../server/codex-runner.mjs?case=' + caseId);
    assert.equal(runner.DATA_DIR, join(dir, 'data'));
    await run({ dir, workspace, runner });
    passed += 1;
    console.log('PASS ' + name);
  } catch (error) {
    failed += 1;
    console.error('FAIL ' + name);
    console.error(error);
  }
}

function saveWorker(runner, cwd, id, overrides = {}) {
  const now = new Date().toISOString();
  return runner.saveWorker({
    id,
    cwd,
    status: 'done',
    createdAt: now,
    updatedAt: now,
    messages: [],
    events: [],
    changedFiles: [],
    ...overrides,
  });
}

try {
  // Stub the CLI so metadata probes and failures cannot contact a real Codex session.
  const codexStub = join(tempRoot, 'codex-stub');
  writeFileSync(codexStub, [
    '#!/bin/sh',
    'if [ "$1" = login ] && [ "$2" = status ]; then',
    '  echo "Logged in (test fixture)"',
    '  exit 0',
    'fi',
    'if [ "$1" = exec ] && [ -n "$CODEX_PANEL_TEST_ARGS" ]; then',
    '  printf "%s\n" "$@" > "$CODEX_PANEL_TEST_ARGS"',
    '  exit 0',
    'fi',
    'exit 99',
    '',
  ].join('\n'), { mode: 0o700 });
  process.env.CODEX_BIN = codexStub;

  await test('Artifact authorization boundaries', ({ dir, workspace, runner }) => {
    const sibling = join(dir, 'workspace-neighbor');
    mkdirSync(sibling);
    const inside = join(workspace, 'report.txt');
    const outside = join(sibling, 'report.txt');
    const link = join(workspace, 'linked-report.txt');
    writeFileSync(inside, 'allowed');
    writeFileSync(outside, 'outside');
    symlinkSync(outside, link);

    const worker = saveWorker(runner, workspace, 'artifacts', {
      changedFiles: ['report.txt', outside, 'linked-report.txt'],
    });
    // Both denied paths are discovered artifacts, so the root check must reject them.
    const discovered = runner.getWorker(worker.id).artifacts.map(({ path }) => path);
    assert.deepEqual(discovered.sort(), [inside, outside, link].sort());
    const authorized = runner.authorizeWorkerArtifact(inside, worker.id);
    assert.equal(authorized.path, realpathSync(inside));
    assert.equal(authorized.worker.id, worker.id);
    assert.throws(() => runner.authorizeWorkerArtifact(outside, worker.id), /无权访问/);
    assert.throws(() => runner.authorizeWorkerArtifact(link, worker.id), /无权访问/);
  });

  await test('Artifact copy blocks external public symlinks before mkdir', ({ dir, workspace, runner }) => {
    const outside = join(dir, 'outside');
    const publicDir = join(workspace, 'public');
    const source = join(workspace, 'artifact.txt');
    mkdirSync(outside);
    writeFileSync(join(outside, 'sentinel'), 'untouched');
    writeFileSync(source, 'artifact contents');
    symlinkSync(outside, publicDir, 'dir');
    const worker = saveWorker(runner, workspace, 'copy', { changedFiles: ['artifact.txt'] });

    assert.throws(
      () => runner.copyArtifactToWorkspace(source, workspace, worker.id),
      /目标目录越界/,
    );
    assert.deepEqual(readdirSync(outside), ['sentinel']);
    assert.equal(readFileSync(join(outside, 'sentinel'), 'utf8'), 'untouched');

    unlinkSync(publicDir);
    mkdirSync(publicDir);
    const copied = runner.copyArtifactToWorkspace(source, workspace, worker.id);
    assert.equal(copied.relPath, join('public', 'images', 'artifact.txt'));
    assert.equal(copied.destPath, join(publicDir, 'images', 'artifact.txt'));
    assert.equal(readFileSync(copied.destPath, 'utf8'), 'artifact contents');
  });

  await test('Sidebar continuation and resume/review conflicts', ({ workspace, runner }) => {
    const worker = saveWorker(runner, workspace, 'resume', {
      sandbox: 'danger-full-access',
      threadId: 'bound-thread',
    });
    const options = { workerId: worker.id, source: 'sidebar', prompt: 'Continue' };
    assert.throws(() => runner.prepareCodexJob(options), /侧边栏不允许.*danger-full-access/);
    assert.throws(
      () => runner.prepareCodexJob({ ...options, mode: 'review' }),
      /Review 模式不可复用已有 Worker/,
    );
    assert.throws(
      () => runner.prepareCodexJob({ ...options, resumeThreadId: 'different-thread' }),
      /不可与不同的 --resume 线程混用/,
    );

    const dispatch = 'skills/codex-commander/scripts/dispatch.mjs';
    const review = runNode([dispatch, '--review', '--worker', worker.id]);
    assert.equal(review.status, 2, review.stderr);
    assert.match(review.stderr, /--review cannot be combined with --worker/);
    const resume = runNode([
      dispatch, '--worker', worker.id, '--resume', 'different-thread', '--prompt', options.prompt,
    ]);
    assert.equal(resume.status, 2, resume.stderr);
    assert.match(resume.stderr, /--worker and --resume cannot be combined/);
    const persisted = runner.getWorker(worker.id);
    assert.equal(persisted.status, 'done');
    assert.equal(persisted.sandbox, 'danger-full-access');
    assert.equal(persisted.threadId, worker.threadId);
    assert.deepEqual(persisted.messages, []);

    const valid = runner.prepareCodexJob({
      ...options, sandbox: 'read-only', resumeThreadId: worker.threadId,
    });
    assert.deepEqual(valid.args.slice(0, 4), ['exec', '-s', 'read-only', 'resume']);
    assert.deepEqual(valid.args.slice(-3), ['--', worker.threadId, options.prompt]);
  });

  await test('Service tiers from config, preferences, session settings and dispatch', ({ dir, workspace, runner }) => {
    const config = join(dir, 'codex-home', 'config.toml');
    mkdirSync(join(dir, 'codex-home'), { recursive: true });
    writeFileSync(config, "service_tier = 'fast'\n[profiles.eco]\nservice_tier = \"flex\"\n");
    const gitInit = spawnSync('git', ['init', '--quiet', workspace], { encoding: 'utf8' });
    assert.equal(gitInit.status, 0, gitInit.stderr);

    const assertTier = (job, expected) => {
      assert.deepEqual(job.args.filter((arg) => arg.startsWith('service_tier=')), [
        `service_tier="${expected}"`,
      ]);
    };
    assertTier(runner.prepareCodexJob({ cwd: workspace, prompt: 'New session' }), 'priority');
    assert.equal(runner.loadPrefs().defaultSpeed, undefined);
    writeFileSync(config, '[profiles.eco]\nservice_tier = "flex"\n');
    assert.equal(runner.getCodexMeta().defaultSpeed, 'standard');
    runner.savePrefs({ defaultSpeed: 'flex' });
    writeFileSync(config, 'service_tier = "priority"\n');
    assertTier(runner.prepareCodexJob({ cwd: workspace, mode: 'review' }), 'flex');

    const worker = saveWorker(runner, workspace, 'tier-resume', { threadId: 'bound-thread', speed: 'priority' });
    const resumed = runner.prepareCodexJob({ workerId: worker.id, prompt: 'Continue', speed: 'standard' });
    assert.ok(resumed.args.includes('resume'));
    assertTier(resumed, 'default');
    assert.equal(runner.loadPrefs().defaultSpeed, 'flex');

    const receivedArgs = join(dir, 'dispatch-args.txt');
    const output = runSuccessfulNode([
      'skills/codex-commander/scripts/dispatch.mjs', '--cwd', workspace,
      '--prompt', 'Dispatch with an explicit service tier', '--speed', 'fast',
    ], { env: { ...process.env, CODEX_PANEL_TEST_ARGS: receivedArgs } });
    assert.equal(JSON.parse(output).speed, 'priority');
    assert.ok(readFileSync(receivedArgs, 'utf8').split('\n').includes('service_tier="priority"'));
  });

  await test('Windows npm launcher preserves literal Codex arguments', ({ dir, workspace }) => {
    const npmBin = join(dir, 'npm with spaces');
    const launcherDir = join(npmBin, 'node_modules', '@openai', 'codex', 'bin');
    const shim = join(npmBin, 'codex.cmd');
    const receivedArgs = join(dir, 'windows-launch-args.json');
    mkdirSync(launcherDir, { recursive: true });
    writeFileSync(shim, '@exit /b 99\r\n');
    writeFileSync(join(launcherDir, 'codex.js'), [
      'const args = process.argv.slice(2);',
      'if (args[0] === "login") {',
      '  console.log("Logged in (npm test fixture)");',
      '} else {',
      '  require("node:fs").writeFileSync(process.env.CODEX_PANEL_TEST_ARGS, JSON.stringify(args));',
      '}',
    ].join('\n'));
    const prompt = '请保留 "A & B" 和 100% 的文本。\n第二行';
    const output = runSuccessfulNode([
      '--input-type=module', '--eval',
      'Object.defineProperty(process, "platform", { value: "win32" });' +
      'const runner = await import("./server/codex-runner.mjs");' +
      'const {done} = runner.runCodexTurn({cwd: process.argv[1], prompt: process.argv[2], sandbox: "read-only"});' +
      'console.log(JSON.stringify({ status: (await done).status, login: runner.getCodexMeta().loginState }));',
      workspace, prompt,
    ], { env: { ...process.env, CODEX_BIN: shim, CODEX_PANEL_TEST_ARGS: receivedArgs } });
    assert.deepEqual(JSON.parse(output), { status: 'done', login: 'logged_in' });
    const actual = JSON.parse(readFileSync(receivedArgs, 'utf8'));
    assert.equal(actual.at(-1), prompt);
    assert.ok(actual.includes('service_tier="default"'));
  });

  await test('Log rotation, multi-generation tail, and archive deletion', ({ workspace, runner }) => {
    const worker = saveWorker(runner, workspace, 'logs');
    const logPath = runner.workerLogPath(worker.id);
    const writer = runner.createLogWriter(logPath, { maxBytes: 1024, maxBackups: 2 });
    const rows = Array.from({ length: 8 }, (_, index) => (index + 1) + ':' + '日'.repeat(150));
    const contents = (...lines) => lines.join('\n') + '\n';

    for (const row of rows) writer.write(contents(row));

    const files = [logPath, logPath + '.1', logPath + '.2'];
    assert.equal(readFileSync(files[0], 'utf8'), contents(...rows.slice(6, 8)));
    assert.equal(readFileSync(files[1], 'utf8'), contents(...rows.slice(4, 6)));
    assert.equal(readFileSync(files[2], 'utf8'), contents(...rows.slice(2, 4)));
    assert.equal(existsSync(logPath + '.3'), false);
    assert.equal(runner.readWorkerLogTail(worker.id), contents(...rows.slice(2)));

    const singleBackup = runner.workerLogPath('single-backup');
    const singleWriter = runner.createLogWriter(singleBackup, { maxBytes: 1024, maxBackups: 1 });
    for (const row of rows) singleWriter.write(contents(row));
    assert.equal(readFileSync(singleBackup + '.1', 'utf8'), contents(...rows.slice(4, 6)));
    assert.equal(existsSync(singleBackup + '.2'), false);

    assert.deepEqual(runner.deleteWorker(worker.id), { deleted: true, id: worker.id });
    assert.equal(runner.getWorker(worker.id), null);
    for (const file of files) assert.equal(existsSync(file), false, file);
    assert.equal(runner.readWorkerLogTail(worker.id), '');
  });

  await test('Persistent token ledger, deletion, and reset', ({ workspace, runner }) => {
    const now = new Date(2026, 0, 20, 12);
    const daysAgo = (days) => new Date(2026, 0, 20 - days, 12);
    const usage = (units) => ({
      input_tokens: units * 10,
      cached_input_tokens: units * 2,
      output_tokens: units * 3,
      reasoning_output_tokens: units,
    });
    const bucket = (units, turns) => ({ ...usage(units), turns });
    const worker = saveWorker(runner, workspace, 'usage', {
      model: 'alpha',
      totalUsage: usage(1),
      updatedAt: now.toISOString(),
    });

    // Seed from a pre-ledger Worker, then add usage on both sides of the seven-day cutoff.
    assert.deepEqual(runner.getUsageSummary(now).total, bucket(1, 1));
    runner.recordUsageStats('alpha', usage(2), now);
    runner.recordUsageStats('beta', usage(3), daysAgo(6));
    runner.recordUsageStats('alpha', usage(4), daysAgo(7));
    const summary = runner.getUsageSummary(now);
    assert.equal(summary.todayKey, '2026-01-20');
    assert.deepEqual(summary.today, bucket(3, 2));
    assert.deepEqual(summary.last7Days, bucket(6, 3));
    assert.deepEqual(summary.total, bucket(10, 4));
    assert.deepEqual(summary.byModel, [
      { model: 'alpha', ...bucket(7, 3) },
      { model: 'beta', ...bucket(3, 1) },
    ]);
    assert.ok(existsSync(runner.USAGE_STATS_FILE));

    const persistedSummary = () => JSON.parse(runSuccessfulNode([
      '--input-type=module', '--eval',
      'import { getUsageSummary } from "./server/codex-runner.mjs";' +
      'console.log(JSON.stringify(getUsageSummary(new Date(Number(process.argv[1])))));',
      String(now.getTime()),
    ]));
    assert.deepEqual(persistedSummary(), summary);
    runner.deleteWorker(worker.id);
    assert.equal(runner.getWorker(worker.id), null);
    assert.deepEqual(persistedSummary(), summary);

    saveWorker(runner, workspace, 'retained-usage', { totalUsage: usage(5) });
    runner.resetUsageStats();
    const reset = persistedSummary();
    assert.deepEqual(reset.today, bucket(0, 0));
    assert.deepEqual(reset.last7Days, bucket(0, 0));
    assert.deepEqual(reset.total, bucket(0, 0));
    assert.deepEqual(reset.byModel, []);
    assert.ok(runner.getWorker('retained-usage'));
  });

  await test('Finished Worker retention by age and count', ({ workspace, runner }) => {
    const nowMs = Date.now();
    const timestamp = (ageMs) => new Date(nowMs - ageMs).toISOString();
    const seed = (id, ageMs, overrides) => saveWorker(runner, workspace, id, {
      updatedAt: timestamp(ageMs),
      ...overrides,
    });
    const running = { status: 'running', turnStartedAt: timestamp(0) };
    seed('expired', 8 * dayMs);
    seed('surplus', 2 * dayMs);
    seed('newest', dayMs);
    seed('running-old', 9 * dayMs, running);
    seed('running-new', 0, running);

    assert.deepEqual(runner.pruneFinishedWorkers({ maxKeep: 10, maxAgeDays: 7, nowMs }), {
      removed: 1,
      removedIds: ['expired'],
    });
    assert.equal(runner.getWorker('expired'), null);
    assert.ok(runner.getWorker('surplus'));
    assert.deepEqual(runner.pruneFinishedWorkers({ maxKeep: 1, maxAgeDays: 7, nowMs }), {
      removed: 1,
      removedIds: ['surplus'],
    });
    assert.equal(runner.getWorker('surplus'), null);
    assert.equal(runner.getWorker('newest').status, 'done');
    assert.equal(runner.getWorker('running-old').status, 'running');
    assert.equal(runner.getWorker('running-new').status, 'running');

    seed('expired-on-list', 8 * dayMs);
    assert.deepEqual(
      runner.listWorkers().map(({ id }) => id).sort(),
      ['newest', 'running-new', 'running-old'],
    );
    assert.equal(runner.getWorker('expired-on-list'), null);
  });

  await test('MCP stdio JSON-RPC smoke test', ({ workspace, runner }) => {
    const rpc = (id, method, params = {}) => ({ jsonrpc: '2.0', id, method, params });
    const protocolVersion = '2025-11-25';
    const worker = saveWorker(runner, workspace, 'mcp-resume', {
      sandbox: 'danger-full-access',
      threadId: 'mcp-bound-thread',
    });
    const messages = [
      rpc(1, 'initialize', {
        protocolVersion,
        capabilities: {},
        clientInfo: { name: 'regression-tests', version: '1.0.0' },
      }),
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      rpc(2, 'tools/list'),
      { ...rpc(3, 'tools/list'), jsonrpc: '1.0' },
      rpc(4, 'tools/call', {
        name: 'app_start_worker',
        arguments: { cwd: workspace, prompt: 'Check input validation', useWorktree: 'false' },
      }),
      rpc(5, 'tools/call', {
        name: 'app_send_reply',
        arguments: { workerId: worker.id, prompt: 'Check sidebar privileges' },
      }),
    ];
    const output = runSuccessfulNode(['server/index.mjs'], {
      input: messages.map((message) => JSON.stringify(message)).join('\n') + '\n',
    });
    const responses = output.trim().split('\n').map((line) => JSON.parse(line));
    assert.deepEqual(responses.map(({ jsonrpc, id }) => [jsonrpc, id]), [
      ['2.0', 1], ['2.0', 2], ['2.0', 3], ['2.0', 4], ['2.0', 5],
    ]);
    const [init, tools, invalid, boolean, sidebar] = responses;
    assert.equal(init.result.protocolVersion, protocolVersion);
    assert.equal(init.result.serverInfo.name, 'codex-panel');
    assert.ok(init.result.capabilities.tools);
    const startWorker = tools.result.tools.find(({ name }) => name === 'app_start_worker');
    assert.equal(startWorker?.inputSchema.properties.useWorktree.type, 'boolean');
    assert.equal(invalid.error.code, -32600);
    assert.equal(boolean.result.isError, true);
    assert.match(boolean.result.content[0].text, /useWorktree.*布尔值/);
    assert.equal(sidebar.result.isError, true);
    assert.match(sidebar.result.content[0].text, /侧边栏不允许.*danger-full-access/);
    assert.deepEqual(readdirSync(runner.JOBS_DIR), []);
    assert.deepEqual(readdirSync(runner.WORKERS_DIR), [worker.id + '.json']);
    assert.deepEqual(runner.getWorker(worker.id).messages, []);
  });

  await test('esbuild UI build and generated HTML', ({ dir }) => {
    const buildRoot = join(dir, 'build');
    mkdirSync(join(buildRoot, 'scripts'), { recursive: true });
    cpSync(new URL('scripts/build-ui.mjs', repoRoot), join(buildRoot, 'scripts', 'build-ui.mjs'));
    cpSync(new URL('ui/', repoRoot), join(buildRoot, 'ui'), { recursive: true });
    symlinkSync(realpathSync(new URL('node_modules/', repoRoot)), join(buildRoot, 'node_modules'), 'dir');

    runSuccessfulNode(['scripts/build-ui.mjs'], { cwd: buildRoot });
    const html = readFileSync(join(buildRoot, 'dist', 'app.html'), 'utf8');
    assert.match(html, /^<!doctype html>/i);
    assert.match(html, /<div id="app"><\/div>/);
    assert.match(html, /<\/body>\s*<\/html>\s*$/i);
    assert.doesNotMatch(html, /\/\*INLINE_(CSS|JS)\*\//);
    const css = html.match(/<style>([\s\S]*?)<\/style>/)?.[1];
    const js = html.match(/<script type="module">([\s\S]*?)<\/script>/)?.[1];
    assert.ok(css?.trim(), 'Expected inline CSS');
    assert.ok(js?.trim(), 'Expected an inline ES module');
    runSuccessfulNode(['--input-type=module', '--check'], { input: js });
  });
} finally {
  rmSync(tempRoot, { recursive: true, force: true });
}

console.log('\n' + (passed + failed) + ' suites: ' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exitCode = 1;
