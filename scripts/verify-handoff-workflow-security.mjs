#!/usr/bin/env node
/**
 * Static security contract for AUD-01-R2-002 / AUD-01-R2-009.
 * Verifies the handoff import workflow stays read-only while executing
 * downloaded sources, pins Actions by SHA, and does not claim PR creation.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const workflowPath = resolve(
  import.meta.dirname,
  '../.github/workflows/avp-engine02-03-handoff-import.yml',
);
const text = readFileSync(workflowPath, 'utf8');
const failures = [];

function assert(condition, message) {
  if (!condition) failures.push(message);
}

assert(
  /permissions:\s*\n\s*contents:\s*read\b/.test(text),
  'workflow must declare contents: read',
);
assert(
  !/\bcontents:\s*write\b/.test(text),
  'workflow must not request contents: write',
);
assert(
  !/\bpull-requests:\s*write\b/.test(text),
  'workflow must not request pull-requests: write',
);
assert(
  /persist-credentials:\s*false/.test(text),
  'checkout must disable persist-credentials',
);
assert(
  !/open a draft PR/i.test(text),
  'job naming must not claim draft PR creation',
);
assert(
  /name:\s*Verify bundle, import 20 files, and run checks/.test(text),
  'job name must describe verify/import/check behavior',
);
assert(
  /ALLOWED_BUNDLE_HOSTS/.test(text),
  'download step must enforce a trusted host allowlist',
);
assert(
  /actions\/checkout@[0-9a-f]{40}/.test(text),
  'actions/checkout must be pinned to a full commit SHA',
);
assert(
  /oven-sh\/setup-bun@[0-9a-f]{40}/.test(text),
  'oven-sh/setup-bun must be pinned to a full commit SHA',
);
assert(
  !/uses:\s*actions\/checkout@v\d/.test(text),
  'actions/checkout must not use a mutable major tag',
);
assert(
  !/uses:\s*oven-sh\/setup-bun@v\d/.test(text),
  'oven-sh/setup-bun must not use a mutable major tag',
);

if (failures.length > 0) {
  console.error('handoff workflow security contract FAILED:');
  for (const failure of failures) console.error(` - ${failure}`);
  process.exit(1);
}

console.log('handoff workflow security contract OK');
console.log(`checked: ${workflowPath}`);
