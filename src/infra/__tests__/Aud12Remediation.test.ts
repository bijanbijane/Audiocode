/**
 * AUD-12 remediation — executable acceptance for AC-12-001..009.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../..');
const require = createRequire(import.meta.url);

function readRepo(...parts: string[]): string {
  return fs.readFileSync(path.join(REPO_ROOT, ...parts), 'utf8');
}

function existsRepo(...parts: string[]): boolean {
  return fs.existsSync(path.join(REPO_ROOT, ...parts));
}

const {
  runCiObservabilityGate,
  assertWorkflowObservability,
  REQUIRED_WORKFLOWS,
} = require('../../../scripts/ci-observability-gate.mjs') as typeof import('../../../scripts/ci-observability-gate.mjs');

const {
  enforceTestInventory,
  discoverTestFiles,
  classifyTestFile,
  loadExclusions,
} = require('../../../scripts/enforce-test-inventory.mjs') as typeof import('../../../scripts/enforce-test-inventory.mjs');

const {
  assertAlignmentReleaseGate,
  loadAlignmentStatus,
} = require('../../../scripts/alignment-release-gate.mjs') as typeof import('../../../scripts/alignment-release-gate.mjs');

const { assertVerticalSliceGate } = require('../../../scripts/vertical-slice-gate.mjs') as typeof import('../../../scripts/vertical-slice-gate.mjs');

const {
  assertSignedReleasePublishAllowed,
  buildReleaseProvenanceBundle,
  runReleaseSignGate,
  REQUIRED_RELEASE_SECRET_NAMES,
} = require('../../../scripts/release-sign-gate.mjs') as typeof import('../../../scripts/release-sign-gate.mjs');

// ─── AC-12-001 ───────────────────────────────────────────────────────────────

test('AC-12-001 red: workflow without artifact retention fails observability assert', () => {
  const errors = assertWorkflowObservability('name: x\npermissions:\n  contents: read\n', 'fake.yml');
  assert.ok(errors.length >= 1);
});

test('AC-12-001 green: required workflows pass observability gate + packaging needs quality', () => {
  const report = runCiObservabilityGate(REPO_ROOT);
  assert.equal(report.ok, true);
  assert.ok(REQUIRED_WORKFLOWS.length >= 3);
  const ciQg = readRepo('.github', 'workflows', 'ci-quality-gate.yml');
  assert.match(ciQg, /if:\s*always\(\)/);
  assert.match(ciQg, /upload-artifact@v4/);
  assert.match(ciQg, /needs:[\s\S]*reliability-and-quality-gate/);
  assert.match(ciQg, /signed-release-publish:/);
  assert.match(ciQg, /ci-logs/);
});

// ─── AC-12-002 ───────────────────────────────────────────────────────────────

test('AC-12-002 source: HAMTA in CI workflows + composition-root auth wrap', () => {
  const ciQg = readRepo('.github', 'workflows', 'ci-quality-gate.yml');
  assert.match(ciQg, /HamtaAuthMatrix\.test\.ts/);
  assert.match(ciQg, /HamtaWorkspaceRegistry\.test\.ts/);
  assert.match(ciQg, /hamta-ci:/);
  const serverSrc = readRepo('server.ts');
  assert.match(serverSrc, /audioApiSecurityGuard\.middleware/);
  assert.match(serverSrc, /benchmark\/hamta/);
  assert.doesNotMatch(
    serverSrc,
    /app\.use\(\s*['"]\/api\/v1\/benchmark\/hamta['"]\s*,\s*createHamtaBenchmarkHttpRouter/,
  );
});

// ─── AC-12-004 ───────────────────────────────────────────────────────────────

test('AC-12-004 red: unclassified test file fails inventory enforcement', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aud12-inv-'));
  try {
    // Minimal fake repo slice
    fs.mkdirSync(path.join(tmp, 'config'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'src', 'orphan'), { recursive: true });
    fs.writeFileSync(
      path.join(tmp, 'config', 'test-inventory-exclusions.json'),
      JSON.stringify({ schemaVersion: 1, exclusions: [] }),
    );
    // Place an orphan under a path that won't match ownership until catch-all —
    // use a non-.test.ts? Actually catch-all maps *.test.ts. Use .pw.ts outside e2e.
    fs.writeFileSync(path.join(tmp, 'src', 'orphan', 'ghost.pw.ts'), 'export {}');
    assert.throws(() => enforceTestInventory({ root: tmp }), /TEST_INVENTORY_UNCLASSIFIED/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('AC-12-004 green: repo inventory classifies all discovered tests', () => {
  const { report } = enforceTestInventory({ root: REPO_ROOT });
  assert.equal(report.unclassifiedCount, 0);
  assert.ok(report.discoveredCount > 50);
  const exclusions = loadExclusions(REPO_ROOT);
  assert.ok(exclusions.every((e) => e.owner && e.expiry && e.reason));
});

// ─── AC-12-007 ───────────────────────────────────────────────────────────────

test('AC-12-007 committed lockfile; CI uses npm ci; no package-lock-only', () => {
  assert.ok(existsRepo('backend', 'package-lock.json'));
  const wf = readRepo('.github', 'workflows', 'platform-api-standalone.yml');
  assert.match(wf, /npm ci --prefix backend/);
  assert.doesNotMatch(wf, /package-lock-only/);
  assert.match(wf, /test -f backend\/package-lock\.json/);
});

// ─── AC-12-008 ───────────────────────────────────────────────────────────────

test('AC-12-008 SessionStore path filters are symmetric on push and pull_request', () => {
  const wf = readRepo('.github', 'workflows', 'platform-api-standalone.yml');
  const prBlock = wf.match(/pull_request:[\s\S]*?paths:\n([\s\S]*?)\n {2}push:/)?.[1] ?? '';
  const pushBlock = wf.match(/push:[\s\S]*?paths:\n([\s\S]*?)\n\npermissions:/)?.[1] ?? '';
  assert.match(prBlock, /PlatformSessionStore\.ts/);
  assert.match(prBlock, /PlatformSessionStore\.test\.ts/);
  assert.match(pushBlock, /PlatformSessionStore\.ts/);
  assert.match(pushBlock, /PlatformSessionStore\.test\.ts/);
  const norm = (s: string) =>
    s
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.startsWith('-'))
      .sort()
      .join('\n');
  assert.equal(norm(prBlock), norm(pushBlock));
});

// ─── AC-12-006 ───────────────────────────────────────────────────────────────

test('AC-12-006 vitest coverage thresholds are nonzero for critical modules', () => {
  const cfg = readRepo('vitest.coverage.config.ts');
  assert.match(cfg, /coverage:/);
  assert.match(cfg, /thresholds:/);
  assert.match(cfg, /lines:\s*7[0-9]/);
  assert.match(cfg, /branches:\s*[1-9]/);
  assert.match(cfg, /functions:\s*[1-9]/);
  assert.doesNotMatch(cfg, /lines:\s*0\b/);
  assert.ok(existsRepo('scripts', 'run-coverage-gate.mjs'));
  const ciQg = readRepo('.github', 'workflows', 'ci-quality-gate.yml');
  assert.match(ciQg, /run-coverage-gate\.mjs/);
  assert.match(ciQg, /coverage\//);
});

test('AC-12-006 red: injected coverage fail exits nonzero', () => {
  const { spawnSync } = require('node:child_process');
  const res = spawnSync(process.execPath, ['scripts/run-coverage-gate.mjs'], {
    cwd: REPO_ROOT,
    env: { ...process.env, AUD12_COVERAGE_INJECT_FAIL: '1' },
    encoding: 'utf8',
  });
  assert.notEqual(res.status, 0);
  assert.match(String(res.stderr || res.stdout), /COVERAGE_THRESHOLD_INJECTED_FAIL/);
});

// ─── AC-12-003 Path B ────────────────────────────────────────────────────────

test('AC-12-003 Path B: alignment-ready claim while NOT_MEASURED fails closed', () => {
  assert.throws(
    () =>
      assertAlignmentReleaseGate({
        path: 'B',
        wordLevelPersianAlignmentStatus: 'NOT_MEASURED',
        alignmentReadyClaim: true,
        approvedGoldCorpusPresent: false,
        syntheticTestsAreAccuracyProof: false,
      }),
    /ALIGNMENT_RELEASE_GATE_BLOCKED/,
  );
  const status = loadAlignmentStatus(REPO_ROOT);
  assert.equal(status.path, 'B');
  assert.equal(status.alignmentReadyClaim, false);
  assert.equal(status.wordLevelPersianAlignmentStatus, 'NOT_MEASURED');
  assert.equal(status.syntheticTestsAreAccuracyProof, false);
  assertAlignmentReleaseGate(status);
});

// ─── AC-12-005 aligned with Path B ───────────────────────────────────────────

test('AC-12-005 Path B vertical-slice gate: no accuracy-ready marketing claim', () => {
  const report = assertVerticalSliceGate(REPO_ROOT);
  assert.equal(report.modelBackedWordLevelAccuracyClaimed, false);
  assert.equal(report.alignmentPath, 'B');
  assert.equal(report.contractSliceRequired, true);
});

// ─── AC-12-009 ───────────────────────────────────────────────────────────────

test('AC-12-009 red: publish without signature/provenance/secrets fails', () => {
  assert.throws(
    () => assertSignedReleasePublishAllowed(buildReleaseProvenanceBundle({ signature: null }), {}),
    /RELEASE_PUBLISH_DENIED/,
  );
  assert.ok(REQUIRED_RELEASE_SECRET_NAMES.includes('AUDIOCODE_RELEASE_SIGNING_KEY'));
});

test('AC-12-009 green: dry-run contract + workflow fail-closed publish job', () => {
  const dry = runReleaseSignGate({ mode: 'dry-run' }) as { ok: boolean; mode?: string };
  assert.equal(dry.ok, true);
  assert.equal(dry.mode, 'dry-run');
  const ciQg = readRepo('.github', 'workflows', 'ci-quality-gate.yml');
  assert.match(ciQg, /signed-release-publish:/);
  assert.match(ciQg, /release-sign-gate\.mjs/);
  assert.match(ciQg, /RELEASE_PUBLISH_DENIED|inject-fail/);
  assert.match(ciQg, /AUDIOCODE_RELEASE_SIGNING_KEY/);
});
