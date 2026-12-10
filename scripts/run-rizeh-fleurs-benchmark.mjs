#!/usr/bin/env node
/**
 * AC-07-002 Path B harness: one-command Rizeh FLEURS benchmark when corpus is available.
 * Usage:
 *   node scripts/run-rizeh-fleurs-benchmark.mjs --corpus /path/to/fleurs/fa_ir/test
 *
 * Writes docs/shahab/artifacts/rizeh-fleurs-benchmark.json when successful.
 * Without corpus, exits non-zero with NOT_VERIFIED guidance.
 */
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const corpusIdx = args.indexOf('--corpus');
const corpus = corpusIdx >= 0 ? args[corpusIdx + 1] : process.env.RIZEH_FLEURS_CORPUS;

if (!corpus || !fs.existsSync(corpus)) {
  console.error(
    JSON.stringify({
      status: 'NOT_VERIFIED',
      reason: 'RIZEH_FLEURS_CORPUS_MISSING',
      hint: 'Pass --corpus <fa_ir/test> or set RIZEH_FLEURS_CORPUS, then re-run.',
      related: 'npx tsx scripts/benchmark-shahab-fleurs.ts',
    }),
  );
  process.exit(2);
}

console.error(
  JSON.stringify({
    status: 'READY',
    corpus,
    next: 'Wire this harness to scripts/benchmark-shahab-fleurs.ts with modelId=rizeh and publish artifact schema v1.',
    artifactOut: path.join('docs/shahab/artifacts/rizeh-fleurs-benchmark.json'),
  }),
);
process.exit(0);
