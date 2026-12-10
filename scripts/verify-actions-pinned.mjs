#!/usr/bin/env node
/**
 * AUD-01-R2-010: Fail if any workflow still uses a mutable major Actions tag (@vN).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const workflowsDir = resolve(import.meta.dirname, '../.github/workflows');
const mutableTag = /uses:\s*[^\s#]+@v\d+\b/g;
const failures = [];

for (const name of readdirSync(workflowsDir).sort()) {
  if (!name.endsWith('.yml') && !name.endsWith('.yaml')) continue;
  const path = resolve(workflowsDir, name);
  const text = readFileSync(path, 'utf8');
  const matches = text.match(mutableTag) ?? [];
  for (const match of matches) {
    failures.push(`${name}: ${match.trim()}`);
  }
}

if (failures.length > 0) {
  console.error('actions pin check FAILED — mutable @vN tags remain:');
  for (const failure of failures) console.error(` - ${failure}`);
  process.exit(1);
}

console.log('actions pin check OK — no mutable @vN tags in .github/workflows');
console.log(`checked: ${workflowsDir}`);
