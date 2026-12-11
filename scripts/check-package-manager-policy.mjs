#!/usr/bin/env node
/**
 * AUDIT-009 — Enforce documented package-manager policy.
 *
 * Official developer install: Bun (`bun.lock`).
 * `package-lock.json` may remain tracked for npm-invoked scripts, but README must
 * not claim a single lockfile while both are tracked (or claim Bun-only when
 * package-lock is present without dual-use acknowledgment).
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const readmePath = join(root, 'README.md');
const bunLock = join(root, 'bun.lock');
const npmLock = join(root, 'package-lock.json');

const errors = [];

if (!existsSync(readmePath)) {
  errors.push('README.md missing');
} else {
  const readme = readFileSync(readmePath, 'utf8');
  const hasBunLock = existsSync(bunLock);
  const hasNpmLock = existsSync(npmLock);

  if (!hasBunLock) {
    errors.push('bun.lock is required (official Bun install path)');
  }

  if (!/bun\.lock/.test(readme) || !/bun install/i.test(readme)) {
    errors.push('README must document Bun (`bun.lock` / `bun install`) as the official install path');
  }

  if (hasNpmLock) {
    const acknowledgesDual =
      /package-lock\.json/.test(readme) &&
      /(dual|npm|npx|acknowledged|supply-chain)/i.test(readme);
    if (!acknowledgesDual) {
      errors.push(
        'package-lock.json is tracked but README does not acknowledge dual lockfile / npm script use',
      );
    }
    // Fail if README falsely claims only one lockfile or Bun-only repo state.
    if (/only\s+bun\.lock|bun-only\s+lockfile|single\s+lockfile/i.test(readme) &&
        !/both\s+`?bun\.lock`?\s+and/i.test(readme)) {
      errors.push('README claims a single/Bun-only lockfile while package-lock.json is tracked');
    }
  }
}

if (errors.length > 0) {
  console.error('AUDIT-009 package-manager policy check FAILED:');
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

console.log('AUDIT-009 package-manager policy check PASSED (Bun primary; dual lockfiles documented).');
