import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { executeCodexJob, recordDaemonStartupError } from './codex-runner.mjs';

const jobSpecPath = process.argv[2];
if (!jobSpecPath || !existsSync(jobSpecPath)) {
  process.exit(1);
}

let spec;
try {
  spec = JSON.parse(readFileSync(jobSpecPath, 'utf8'));
} catch {
  try {
    unlinkSync(jobSpecPath);
  } catch {
    // ignore
  }
  process.exit(1);
}

try {
  unlinkSync(jobSpecPath);
} catch {
  // ignore
}

try {
  await executeCodexJob(spec, { recordDaemonPid: true });
} catch (err) {
  recordDaemonStartupError(spec?.id, spec?.turnId, err?.message || String(err));
  process.exit(1);
}
