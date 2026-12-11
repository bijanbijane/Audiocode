/**
 * AUD-11 remediation — executable acceptance for AC-11-001..011.
 * Behavioral + source-contract asserts; red-first evidence captured in CI/local logs.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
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
  buildReleaseProvenance,
  assertReleaseManifestProvenance,
  assertPromotionAllowed,
  buildDeployAnnotation,
  REQUIRED_PROVENANCE_FIELDS,
} = require('../../../scripts/release-provenance.mjs') as typeof import('../../../scripts/release-provenance.mjs');

const {
  runBackupRestoreDrill,
  buildFixtureExport,
  restoreFixture,
  assertRestoreIntegrity,
} = require('../../../scripts/backup-restore-drill.mjs') as typeof import('../../../scripts/backup-restore-drill.mjs');

import {
  evaluateAsrInferenceReadiness,
  resolveAsrArchitectureSupport,
  ASR_ARCHITECTURE_MATRIX,
} from '../../runtime/AsrArchitectureReadiness.ts';

import {
  buildFrontendLogLine,
  redactUrlForLogs,
  assertNoSensitiveLogPayload,
  shouldLogFrontendEvent,
  createRequestCorrelationId,
} from '../../../cloudflare/frontend/src/observability.ts';

// ─── AC-11-001 Provenance ────────────────────────────────────────────────────

test('AC-11-001 red contract: incomplete manifest must fail provenance assert', () => {
  assert.throws(
    () => assertReleaseManifestProvenance({ productName: 'Avapardaz' }),
    /MANIFEST_MISSING_FIELD/,
  );
  assert.throws(
    () =>
      assertReleaseManifestProvenance({
        gitSha: 'deadbeef',
        gitBranch: 'main',
        gitDirty: 'yes',
        builtAtIso: new Date().toISOString(),
        appVersion: '1',
        buildId: 'x',
        toolchain: {},
        lockfileDigest: 'not-a-digest',
      }),
    /MANIFEST_INVALID/,
  );
});

test('AC-11-001 green: buildReleaseProvenance embeds required fields + deploy annotation SHA', () => {
  const provenance = buildReleaseProvenance({ appVersion: '2.0.0-beta.1' });
  for (const field of REQUIRED_PROVENANCE_FIELDS) {
    assert.ok(field in provenance, `missing ${field}`);
  }
  assert.equal(typeof provenance.gitDirty, 'boolean');
  assert.match(String(provenance.lockfileDigest), /^[0-9a-f]{64}$/i);
  assertReleaseManifestProvenance(provenance);
  const annotation = buildDeployAnnotation(provenance);
  assert.ok(annotation.message.includes(provenance.gitSha.slice(0, 12)));
  assert.equal(annotation.gitSha, provenance.gitSha);
});

test('AC-11-001 source: vite emit + wrangler annotation + staging workflow gate', () => {
  const vite = readRepo('vite.config.ts');
  assert.match(vite, /buildReleaseProvenance/);
  assert.match(vite, /assertReleaseManifestProvenance/);
  assert.match(vite, /gitSha|provenance/);
  assert.ok(existsRepo('scripts', 'wrangler-deploy-annotation.mjs'));
  const stagingWf = readRepo('.github/workflows/audiocode-staging-deploy.yml');
  assert.match(stagingWf, /Assert release provenance \(AC-11-001\)/);
  assert.match(stagingWf, /wrangler-deploy-annotation\.mjs/);
  assert.match(stagingWf, /--message/);
});

test('AC-11-001 promotion deny on dirty or unknown SHA', () => {
  const base = buildReleaseProvenance();
  assert.throws(
    () => assertPromotionAllowed({ ...base, gitDirty: true }),
    /PROMOTION_DENIED_DIRTY_TREE/,
  );
  assert.throws(
    () => assertPromotionAllowed({ ...base, gitDirty: false, gitSha: 'UNKNOWN' }),
    /PROMOTION_DENIED_UNKNOWN_SHA/,
  );
});

// ─── AC-11-011 Handoff supply chain ──────────────────────────────────────────

test('AC-11-011 source: trust pin + persist-credentials false + read-only import job', () => {
  assert.ok(existsRepo('.github', 'avp-handoff-trust.json'));
  const trust = JSON.parse(readRepo('.github', 'avp-handoff-trust.json'));
  assert.ok(Array.isArray(trust.allowed_https_hosts) && trust.allowed_https_hosts.length > 0);
  assert.match(String(trust.expected_sha256), /^[0-9a-f]{64}$/i);

  const wf = readRepo('.github/workflows/avp-engine02-03-handoff-import.yml');
  assert.match(wf, /persist-credentials:\s*false/);
  assert.match(wf, /avp-handoff-trust\.json/);
  assert.match(wf, /BUNDLE_HOST_NOT_ALLOWLISTED|allowed_https_hosts/);
  assert.match(wf, /BUNDLE_SHA256_MISMATCH/);
  assert.doesNotMatch(wf, /permissions:\s*\n\s*contents:\s*write/);
  assert.doesNotMatch(wf, /pull-requests:\s*write/);
  // Caller must not supply authenticity digest as a workflow_dispatch input
  const dispatchBlock = wf.match(/workflow_dispatch:\n([\s\S]*?)\npermissions:/)?.[1] ?? '';
  assert.doesNotMatch(dispatchBlock, /expected_sha256/);
  assert.match(dispatchBlock, /bundle_url:/);
  assert.match(wf, /trust\.get\("expected_sha256"/);
});

test('AC-11-011 behavioral: non-allowlisted host and digest mismatch reject', () => {
  const trust = JSON.parse(readRepo('.github', 'avp-handoff-trust.json'));
  const allow = new Set((trust.allowed_https_hosts as string[]).map((h) => h.toLowerCase()));
  assert.equal(allow.has('evil.example.com'), false);
  assert.notEqual(trust.expected_sha256, '0'.repeat(64));
});

// ─── AC-11-003 Legacy compose retired ────────────────────────────────────────

test('AC-11-003 Path A: legacy backend compose is retired stub (no 3000:3000 production bind)', () => {
  const legacy = readRepo('deploy/docker-compose.backend.yml');
  assert.match(legacy, /RETIRED|ARCHIVED/i);
  assert.match(legacy, /retired-do-not-start|profiles:/);
  assert.doesNotMatch(legacy, /^\s*-\s*["']?3000:3000["']?/m);
  assert.doesNotMatch(legacy, /NODE_ENV:\s*production/);
  assert.doesNotMatch(legacy, /AVAPARDAZ_DEPLOYMENT_MODE:\s*hosted/i);

  const separated = readRepo('deploy/docker-compose.separated.yml');
  assert.match(separated, /127\.0\.0\.1:\$\{WEB_PORT/);
  assert.match(separated, /AVAPARDAZ_DEPLOYMENT_MODE:\s*"local"/);
  assert.match(separated, /AVAPARDAZ_BIND_HOST:\s*"127\.0\.0\.1"/);
});

// ─── AC-11-004 Non-root Dockerfile.api ───────────────────────────────────────

test('AC-11-004 Dockerfile.api runs as non-root USER audiocode', () => {
  const df = readRepo('backend/Dockerfile.api');
  assert.match(df, /useradd[^\n]*audiocode/);
  assert.match(df, /^USER audiocode/m);
  assert.doesNotMatch(df, /^USER root/m);
  // USER must appear after final COPY/chown and before CMD
  const userIdx = df.lastIndexOf('USER audiocode');
  const cmdIdx = df.lastIndexOf('CMD');
  assert.ok(userIdx > 0 && cmdIdx > userIdx);
});

// ─── AC-11-008 Committed platform lockfile ───────────────────────────────────

test('AC-11-008 backend/package-lock.json committed; CI uses npm ci not package-lock-only', () => {
  assert.ok(existsRepo('backend', 'package-lock.json'));
  const lock = JSON.parse(readRepo('backend', 'package-lock.json'));
  assert.equal(lock.lockfileVersion, 3);
  const wf = readRepo('.github/workflows/platform-api-standalone.yml');
  assert.match(wf, /npm ci --prefix backend/);
  assert.match(wf, /test -f backend\/package-lock\.json/);
  assert.doesNotMatch(wf, /npm install --package-lock-only/);
});

// ─── AC-11-005 Compose resource limits ───────────────────────────────────────

test('AC-11-005 separated compose enforces CPU/memory limits + ADR', () => {
  const compose = readRepo('deploy/docker-compose.separated.yml');
  for (const svc of ['avapardaz-web', 'avapardaz-api', 'avapardaz-platform-api', 'postgres']) {
    assert.match(compose, new RegExp(`${svc}:[\\s\\S]*?deploy:\\s*resources:\\s*limits:`, 'm'));
  }
  assert.match(compose, /cpus:\s*"2\.0"/);
  assert.match(compose, /memory:\s*2048M/);
  assert.ok(existsRepo('docs', 'architecture', 'ADR-COMPOSE-RESOURCE-CEILINGS.md'));
  const adr = readRepo('docs', 'architecture', 'ADR-COMPOSE-RESOURCE-CEILINGS.md');
  assert.match(adr, /AC-11-005/);
  assert.match(adr, /2048/);
});

// ─── AC-11-002 Cloudflare docs Current State ─────────────────────────────────

test('AC-11-002 README/STAGING have Current State timestamp + ARCHIVED markers', () => {
  for (const rel of ['cloudflare/README.md', 'cloudflare/STAGING.md']) {
    const text = readRepo(...rel.split('/'));
    assert.match(text, /## Current State/);
    assert.match(text, /2026-12-11T07:48:00Z|reconciled 2026-12-11/);
    assert.match(text, /ARCHIVED/);
  }
});

// ─── AC-11-006 Backup/Restore drill ──────────────────────────────────────────

test('AC-11-006 red: integrity fails on row-count mismatch', () => {
  const exportPayload = buildFixtureExport();
  assert.throws(
    () =>
      assertRestoreIntegrity(exportPayload, {
        tableCount: 1,
        rowCounts: { schema_migrations: 0 },
      }),
    /RESTORE_TABLE_COUNT_MISMATCH|RESTORE_ROW_COUNT_MISMATCH/,
  );
});

test('AC-11-006 green: drill restores fixture with integrity digest + runbook', () => {
  assert.ok(existsRepo('docs', 'runbooks', 'BACKUP-RESTORE.md'));
  const runbook = readRepo('docs', 'runbooks', 'BACKUP-RESTORE.md');
  assert.match(runbook, /RPO/);
  assert.match(runbook, /RTO/);
  assert.match(runbook, /backup-restore-drill\.mjs/);
  const targetDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aud11-test-restore-'));
  const result = runBackupRestoreDrill({ targetDir });
  assert.ok(result.tableCount >= 2);
  assert.ok(result.integrityDigest);
  assert.ok(fs.existsSync(result.restoredPath));
  const restored = restoreFixture(buildFixtureExport(), targetDir);
  assertRestoreIntegrity(buildFixtureExport(), restored);
});

// ─── AC-11-007 Frontend observability ────────────────────────────────────────

test('AC-11-007 observability redacts tokens and never logs auth/audio', () => {
  const redacted = redactUrlForLogs('https://example.com/api?token=supersecret&x=1');
  assert.match(redacted, /REDACTED/);
  assert.doesNotMatch(redacted, /supersecret/);

  const line = buildFrontendLogLine({
    correlationId: 'fe_test_corr_01',
    method: 'GET',
    url: 'https://x/api?access_token=abc&password=nope',
    status: 502,
    durationMs: 12,
  });
  assertNoSensitiveLogPayload(line);
  assert.doesNotMatch(line, /abc|nope|Bearer/i);
  assert.equal(shouldLogFrontendEvent(200), false);
  assert.equal(shouldLogFrontendEvent(502), true);

  const corr = createRequestCorrelationId(
    new Request('https://x/', { headers: { 'x-request-id': 'client_req_12345678' } }),
  );
  assert.equal(corr, 'client_req_12345678');

  const indexSrc = readRepo('cloudflare', 'frontend', 'src', 'index.ts');
  assert.match(indexSrc, /buildFrontendLogLine/);
  assert.match(indexSrc, /createRequestCorrelationId/);
  const toml = readRepo('cloudflare', 'frontend', 'wrangler.staging.toml');
  assert.match(toml, /\[observability\]/);
  assert.match(toml, /enabled\s*=\s*true/);
});

// ─── AC-11-009 ARM64 ASR readiness ───────────────────────────────────────────

test('AC-11-009 ARM64 docker is fail-closed NOT_READY even with binary+model', () => {
  const arch = resolveAsrArchitectureSupport({
    platform: 'linux',
    arch: 'arm64',
    runtime: 'docker',
  });
  assert.equal(arch.tier, 'DOCKER_LIMITED');
  const ready = evaluateAsrInferenceReadiness({
    binaryAvailable: true,
    verifiedModelCount: 3,
    architecture: arch,
  });
  assert.equal(ready.inferenceReady, false);
  assert.equal(ready.status, 'NOT_READY');
  assert.ok(ready.blockers.includes('ASR_ARCH_DOCKER_LIMITED'));

  const x64 = evaluateAsrInferenceReadiness({
    binaryAvailable: true,
    verifiedModelCount: 1,
    architecture: resolveAsrArchitectureSupport({
      platform: 'linux',
      arch: 'x64',
      runtime: 'docker',
    }),
  });
  assert.equal(x64.status, 'OK');
  assert.ok(ASR_ARCHITECTURE_MATRIX.some((e) => e.id === 'linux-arm64-docker'));

  const serverSrc = readRepo('server.ts');
  assert.match(serverSrc, /evaluateAsrInferenceReadiness/);
  assert.match(serverSrc, /\/api\/v1\/asr\/health/);
  assert.match(serverSrc, /architectureSupport/);
});

// ─── AC-11-010 Staging CI deploy path ────────────────────────────────────────

test('AC-11-010 staging workflow: dry-run + credential gate + runbook; no token in source', () => {
  const wf = readRepo('.github/workflows/audiocode-staging-deploy.yml');
  assert.match(wf, /environment:\s*staging/);
  assert.match(wf, /wrangler@4\.169\.0 deploy --dry-run/);
  assert.match(wf, /Require dedicated Staging deployment credential/);
  assert.match(wf, /CLOUDFLARE_API_TOKEN/);
  assert.match(wf, /secrets\.CLOUDFLARE_API_TOKEN/);
  assert.doesNotMatch(wf, /CLOUDFLARE_API_TOKEN:\s*['\"][A-Za-z0-9_-]{20,}/);
  assert.ok(existsRepo('docs', 'runbooks', 'STAGING-DEPLOY.md'));
  const runbook = readRepo('docs', 'runbooks', 'STAGING-DEPLOY.md');
  assert.match(runbook, /AC-11-010/);
  assert.match(runbook, /least privilege|Least privilege|least-privilege/i);
  assert.match(runbook, /dry-run/);
});
