import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('fails closed when the legacy updater target file is missing', () => {
  const cacheRoot = path.join(REPOSITORY_ROOT, 'node_modules', '.cache');
  mkdirSync(cacheRoot, { recursive: true });
  const fixtureRoot = mkdtempSync(path.join(cacheRoot, 'legacy-updater-audit-'));

  try {
    const scriptsDirectory = path.join(fixtureRoot, 'scripts');
    const sourceDirectory = path.join(fixtureRoot, 'src');
    mkdirSync(scriptsDirectory, { recursive: true });
    mkdirSync(sourceDirectory, { recursive: true });

    copyFileSync(
      path.join(REPOSITORY_ROOT, 'scripts', 'audit-legacy-updater-reachability.mjs'),
      path.join(scriptsDirectory, 'audit-legacy-updater-reachability.mjs'),
    );
    writeFileSync(path.join(sourceDirectory, 'entry.ts'), 'export const entry = true;\n');

    const result = spawnSync(
      process.execPath,
      [path.join(scriptsDirectory, 'audit-legacy-updater-reachability.mjs')],
      { cwd: fixtureRoot, encoding: 'utf8' },
    );

    assert.equal(result.error, undefined, 'audit process must start successfully');
    assert.notEqual(result.status, 0, 'audit must not pass when its target module is missing');
    assert.match(result.stderr, /Required legacy updater target file is missing/);
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('scans benchmark source roots for legacy updater references', () => {
  const cacheRoot = path.join(REPOSITORY_ROOT, 'node_modules', '.cache');
  mkdirSync(cacheRoot, { recursive: true });
  const fixtureRoot = mkdtempSync(path.join(cacheRoot, 'legacy-updater-benchmark-audit-'));

  try {
    const scriptsDirectory = path.join(fixtureRoot, 'scripts');
    const targetDirectory = path.join(fixtureRoot, 'src', 'lifecycle');
    const benchmarkDirectory = path.join(fixtureRoot, 'benchmarks', 'phase02');
    mkdirSync(scriptsDirectory, { recursive: true });
    mkdirSync(targetDirectory, { recursive: true });
    mkdirSync(benchmarkDirectory, { recursive: true });

    copyFileSync(
      path.join(REPOSITORY_ROOT, 'scripts', 'audit-legacy-updater-reachability.mjs'),
      path.join(scriptsDirectory, 'audit-legacy-updater-reachability.mjs'),
    );
    writeFileSync(
      path.join(targetDirectory, 'ProductionReleaseAndBetaEngine.ts'),
      'export class AvapardazPackageUpdateManager {}\\n',
    );
    writeFileSync(
      path.join(benchmarkDirectory, 'legacy-updater-entry.mjs'),
      "import { AvapardazPackageUpdateManager } from '../../src/lifecycle/ProductionReleaseAndBetaEngine.js';\\n",
    );

    const result = spawnSync(
      process.execPath,
      [path.join(scriptsDirectory, 'audit-legacy-updater-reachability.mjs')],
      { cwd: fixtureRoot, encoding: 'utf8' },
    );

    assert.equal(result.error, undefined, 'audit process must start successfully');
    assert.notEqual(result.status, 0, 'audit must detect a legacy updater reference under benchmarks/');
    assert.match(result.stderr, /benchmarks\\/phase02\\/legacy-updater-entry\\.mjs/);
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});
