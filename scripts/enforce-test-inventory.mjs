#!/usr/bin/env node
/**
 * AC-12-004 — Fail-closed inventory-to-CI enforcement.
 * Discovers *.test.ts / *.spec.ts / e2e *.pw.ts and requires each path to map to
 * a CI job owner or an approved exclusion (owner + reason + expiry).
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'dist-cloudflare',
  'coverage',
  'test-results',
  '.git',
  'tmp',
  'fixtures/backup-restore',
]);

/** Default CI ownership globs → job ids (ordered; first match wins). */
export const CI_OWNERSHIP_RULES = [
  { job: 'hamta-ci', glob: /^src\/hamta\/.*\.test\.ts$/ },
  { job: 'platform-api-standalone', glob: /^src\/platform\/.*\.(test|spec)\.ts$/ },
  { job: 'platform-api-standalone', glob: /^backend\/.*\.(test|spec)\.ts$/ },
  { job: 'avapardaz-quality-gates', glob: /^e2e\/.*\.pw\.ts$/ },
  { job: 'avapardaz-quality-gates', glob: /^src\/asr-core\/.*\.test\.ts$/ },
  { job: 'avapardaz-quality-gates', glob: /^src\/shahab\/.*\.test\.ts$/ },
  { job: 'avapardaz-quality-gates', glob: /^src\/ai-engine\/.*\.test\.ts$/ },
  { job: 'avapardaz-quality-gates', glob: /^src\/host-bridge\/.*\.test\.ts$/ },
  { job: 'ci-quality-gate-vitest', glob: /\.spec\.ts$/ },
  { job: 'ci-quality-gate-unit', glob: /^src\/(engine|audio-engine|processing-core|project-core|runtime|security|quality-gate)\/.*\.test\.ts$/ },
  { job: 'ci-quality-gate-unit', glob: /^src\/lifecycle\/.*\.test\.ts$/ },
  { job: 'root-node-tsx-broad', glob: /\.test\.ts$/ },
];

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

export function discoverTestFiles(root = ROOT) {
  const files = walk(root)
    .map((abs) => path.relative(root, abs).split(path.sep).join('/'))
    .filter(
      (rel) =>
        rel.endsWith('.test.ts') ||
        rel.endsWith('.spec.ts') ||
        rel.endsWith('.pw.ts'),
    )
    .sort();
  return files;
}

export function loadExclusions(root = ROOT) {
  const p = path.join(root, 'config/test-inventory-exclusions.json');
  const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
  const now = Date.now();
  const active = [];
  for (const ex of raw.exclusions ?? []) {
    if (!ex.path || !ex.owner || !ex.reason || !ex.expiry || !ex.ciJob) {
      throw new Error(`EXCLUSION_INCOMPLETE:${JSON.stringify(ex)}`);
    }
    if (Number.isNaN(Date.parse(ex.expiry))) {
      throw new Error(`EXCLUSION_BAD_EXPIRY:${ex.path}`);
    }
    if (Date.parse(ex.expiry) < now) {
      throw new Error(`EXCLUSION_EXPIRED:${ex.path}:${ex.expiry}`);
    }
    active.push(ex);
  }
  return active;
}

export function classifyTestFile(relPath, exclusions) {
  const excl = exclusions.find((e) => e.path === relPath);
  if (excl) {
    return { path: relPath, kind: 'exclusion', ciJob: excl.ciJob, owner: excl.owner, reason: excl.reason, expiry: excl.expiry };
  }
  for (const rule of CI_OWNERSHIP_RULES) {
    if (rule.glob.test(relPath)) {
      return { path: relPath, kind: 'owned', ciJob: rule.job };
    }
  }
  return { path: relPath, kind: 'unclassified' };
}

export function enforceTestInventory(options = {}) {
  const root = options.root ?? ROOT;
  const discovered = discoverTestFiles(root);
  const exclusions = loadExclusions(root);
  const mapped = discovered.map((p) => classifyTestFile(p, exclusions));
  const unclassified = mapped.filter((m) => m.kind === 'unclassified');
  let gitSha = 'UNKNOWN';
  try {
    gitSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  } catch {
    /* ignore */
  }
  const report = {
    schemaVersion: 1,
    generatedAtIso: new Date().toISOString(),
    gitSha,
    discoveredCount: discovered.length,
    mappedCount: mapped.filter((m) => m.kind !== 'unclassified').length,
    unclassifiedCount: unclassified.length,
    unclassified,
    mapped,
  };
  const outDir = path.join(root, 'ci-logs');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, 'test-inventory-enforcement.json');
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
  if (unclassified.length > 0) {
    const sample = unclassified.slice(0, 20).map((u) => u.path).join('\n');
    throw new Error(
      `TEST_INVENTORY_UNCLASSIFIED:${unclassified.length}\n${sample}`,
    );
  }
  return { report, outPath };
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  try {
    const { report, outPath } = enforceTestInventory();
    console.log(
      JSON.stringify(
        {
          ok: true,
          outPath,
          discoveredCount: report.discoveredCount,
          mappedCount: report.mappedCount,
          gitSha: report.gitSha,
        },
        null,
        2,
      ),
    );
  } catch (err) {
    console.error(String(err?.message || err));
    process.exit(1);
  }
}
