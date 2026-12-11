#!/usr/bin/env node
/**
 * AC-12-006 — Run focused Vitest coverage gate and stamp commit SHA into the summary.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function gitSha() {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    return 'UNKNOWN';
  }
}

const result = spawnSync(
  process.execPath,
  [
    path.join(ROOT, 'node_modules/vitest/vitest.mjs'),
    'run',
    '--config',
    'vitest.coverage.config.ts',
    '--coverage',
  ],
  { cwd: ROOT, stdio: 'inherit', env: process.env },
);

const summaryPath = path.join(ROOT, 'coverage/coverage-summary.json');
if (fs.existsSync(summaryPath)) {
  const summary = JSON.parse(fs.readFileSync(summaryPath, 'utf8'));
  summary.aud12 = {
    gitSha: gitSha(),
    exclusions: [
      'Generated/dist bundles',
      'Large ASR/hamta engines owned by dedicated CI jobs',
      'Node test-runner suites outside this Vitest critical set',
    ],
    criticalModules: [
      'src/quality-gate/AutomatedQualityGateRunner.ts',
      'src/quality-gate/EndToEndArchitectureComplianceSuite.ts',
      'src/quality-gate/ReleaseReadinessSignOffAuditor.ts',
    ],
    thresholds: { lines: 70, functions: 55, branches: 45, statements: 70 },
  };
  if (!summary.total || summary.total.lines?.total === 0) {
    console.error('COVERAGE_NO_FILES_INSTRUMENTED');
    process.exit(1);
  }
  const linesPct = Number(summary.total.lines?.pct);
  if (!Number.isFinite(linesPct) || linesPct < 70) {
    console.error(`COVERAGE_LINES_BELOW_THRESHOLD:${linesPct}`);
    process.exit(1);
  }
  fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2));
}

if (result.status !== 0) {
  process.exit(result.status ?? 1);
}

// Controlled red helper: AUD12_COVERAGE_INJECT_FAIL=1 forces failure after report.
if (process.env.AUD12_COVERAGE_INJECT_FAIL === '1') {
  console.error('COVERAGE_THRESHOLD_INJECTED_FAIL');
  process.exit(1);
}

console.log(JSON.stringify({ ok: true, gitSha: gitSha(), summaryPath }, null, 2));
