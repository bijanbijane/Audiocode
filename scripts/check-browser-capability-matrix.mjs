#!/usr/bin/env node
/**
 * AC-08-010: consistency check — current capability matrix must match package.json / adapters.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const matrixPath = path.join(root, 'docs/AVAPARDAZ/BROWSER-CAPABILITY-MATRIX.md');
const matrix = fs.readFileSync(matrixPath, 'utf8');

const ortVersion = pkg.dependencies?.['onnxruntime-web'];
if (!ortVersion) {
  console.error('FAIL: onnxruntime-web missing from package.json dependencies');
  process.exit(1);
}

const stalePatterns = [
  /به‌علت نبود `onnxruntime-web`/,
  /onnxruntime-web`?\s*(is\s+)?not installed/i,
  /onnxruntime-web.*inactive/i,
  /بدون\s+onnxruntime-web/,
  /absent.*onnxruntime-web/i,
];

for (const re of stalePatterns) {
  if (re.test(matrix)) {
    console.error(`FAIL: stale claim matching ${re} in ${matrixPath}`);
    process.exit(1);
  }
}

if (!matrix.includes('onnxruntime-web')) {
  console.error('FAIL: current matrix must mention onnxruntime-web');
  process.exit(1);
}

if (!/commit\s*SHA|Commit SHA|git HEAD|bf36525|`[0-9a-f]{7,40}`/i.test(matrix)) {
  console.error('FAIL: matrix must include commit SHA provenance');
  process.exit(1);
}

const requiredTiers = [
  'implemented',
  'installable',
  'runtime-ready',
  'inference-verified',
  'release-qualified',
];
for (const tier of requiredTiers) {
  if (!matrix.toLowerCase().includes(tier)) {
    console.error(`FAIL: matrix missing tier level: ${tier}`);
    process.exit(1);
  }
}

const adapterPath = path.join(root, 'src/asr-core/BrowserOnnxAsrRuntimeAdapter.ts');
if (!fs.existsSync(adapterPath)) {
  console.error('FAIL: BrowserOnnxAsrRuntimeAdapter.ts missing while matrix claims ORT wiring');
  process.exit(1);
}

const snapshotDir = path.join(root, 'docs/AVAPARDAZ/snapshots');
const snapshots = fs.existsSync(snapshotDir)
  ? fs.readdirSync(snapshotDir).filter((f) => f.includes('BROWSER-CAPABILITY-MATRIX'))
  : [];
if (snapshots.length < 1) {
  console.error('FAIL: historical matrix snapshot missing under docs/AVAPARDAZ/snapshots/');
  process.exit(1);
}

let head = 'unknown';
try {
  head = execSync('git rev-parse HEAD', { cwd: root, encoding: 'utf8' }).trim();
} catch {
  /* ignore */
}

console.log(
  JSON.stringify(
    {
      ok: true,
      check: 'AC-08-010',
      onnxruntimeWeb: ortVersion,
      head,
      snapshotCount: snapshots.length,
    },
    null,
    2,
  ),
);
