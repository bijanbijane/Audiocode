import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const root = process.cwd();

function getExactHeadSha() {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}

function getBranchName() {
  try {
    return execFileSync('git', ['branch', '--show-current'], { cwd: root, encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}

function walk(dir, matches, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'dist-cloudflare' || entry.name === 'test-results') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, matches, out);
    else if (matches(full)) out.push(path.relative(root, full).replaceAll(path.sep, '/'));
  }
  return out;
}

const vitest = walk(path.join(root, 'src'), (file) => file.endsWith('.spec.ts'))
  .concat(walk(path.join(root, 'tests'), (file) => file.endsWith('.spec.ts')))
  .concat(walk(path.join(root, 'backend'), (file) => file.endsWith('.spec.ts')))
  .concat(walk(path.join(root, 'cloudflare'), (file) => file.endsWith('.spec.ts')))
  .sort();
const nodeTs = walk(root, (file) => file.endsWith('.test.ts') && !file.includes('/node_modules/')).sort();
const playwright = walk(path.join(root, 'e2e'), (file) => file.endsWith('.pw.ts')).sort();
const python = walk(root, (file) => file.endsWith('.py') && (file.includes('/benchmarks/') || file.includes('/training/'))).sort();
const rust = fs.existsSync(path.join(root, 'wasm-audio-core/Cargo.toml')) ? ['wasm-audio-core/Cargo.toml'] : [];

const suites = [
  {
    suiteId: 'root-vitest',
    patterns: ['**/*.spec.ts'],
    runner: 'vitest',
    command: 'npx vitest run',
    workingDirectory: '.',
    prerequisites: ['Node 22', 'installed dependencies'],
    mandatory: true,
    workflow: 'ci-quality-gate.yml',
    discovered: vitest.length,
    executed: null,
    passed: null,
    failed: null,
    skipped: null,
    skipReason: 'Not executed by inventory generation.',
  },
  {
    suiteId: 'root-node-tsx',
    patterns: ['src/**/*.test.ts', 'packages/**/*.test.ts', 'backend/**/*.test.ts', 'cloudflare/**/*.test.ts'],
    runner: 'tsx --test',
    command: 'npm test',
    workingDirectory: '.',
    prerequisites: ['Node 22', 'installed dependencies', 'FFmpeg'],
    mandatory: true,
    workflow: 'ci-quality-gate.yml',
    discovered: nodeTs.length,
    executed: null,
    passed: null,
    failed: null,
    skipped: null,
    skipReason: 'Not executed by inventory generation.',
  },
  {
    suiteId: 'playwright-browser-e2e',
    patterns: ['e2e/**/*.pw.ts'],
    runner: 'playwright',
    command: 'npx playwright test',
    workingDirectory: '.',
    prerequisites: ['Chromium', 'local Express/Vite web server'],
    mandatory: true,
    workflow: 'avapardaz-quality-gates.yml',
    discovered: playwright.length,
    executed: null,
    passed: null,
    failed: null,
    skipped: null,
    skipReason: 'Not executed by inventory generation.',
  },
  {
    suiteId: 'python-benchmarks',
    patterns: ['benchmarks/**/*.py', 'training/**/*.py'],
    runner: 'python3',
    command: 'python3 -m py_compile',
    workingDirectory: '.',
    prerequisites: ['Python 3', 'optional datasets/models/runtime'],
    mandatory: false,
    workflow: 'not scheduled',
    discovered: python.length,
    executed: 0,
    passed: 0,
    failed: 0,
    skipped: python.length,
    skipReason: 'Full benchmark execution requires approved datasets, models and target hardware.',
  },
  {
    suiteId: 'rust-wasm',
    patterns: ['wasm-audio-core/**/*'],
    runner: 'cargo',
    command: 'cargo test',
    workingDirectory: 'wasm-audio-core',
    prerequisites: ['Rust toolchain', 'Cargo'],
    mandatory: false,
    workflow: 'ci-quality-gate.yml',
    discovered: rust.length,
    executed: null,
    passed: null,
    failed: null,
    skipped: null,
    skipReason: null,
  },
];

const exactHeadSha = getExactHeadSha();
if (!exactHeadSha) {
  throw new Error('TEST_INVENTORY_REVISION_UNKNOWN: git rev-parse HEAD failed.');
}
if (!/^[0-9a-f]{40}$/i.test(exactHeadSha)) {
  throw new Error(`TEST_INVENTORY_REVISION_INVALID: ${exactHeadSha}`);
}

const inventory = {
  schemaVersion: '1.0.0',
  generatedAtUtc: new Date().toISOString(),
  repository: 'bijanbijane/Audiocode',
  repositoryCommit: exactHeadSha.toLowerCase(),
  branch: getBranchName(),
  workflowRunId: process.env.GITHUB_RUN_ID ?? null,
  workflowAttempt: process.env.GITHUB_RUN_ATTEMPT ?? null,
  suites,
  reconciliation: {
    rule: 'discovered = executed + skipped, for suites with a closed inventory',
  },
};

const outDir = path.join(root, 'docs/AVAPARDAZ');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'TASK_04_TEST_INVENTORY.json'), `${JSON.stringify(inventory, null, 2)}\n`);
