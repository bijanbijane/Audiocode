#!/usr/bin/env node
/**
 * AC-12-005 — Vertical slice readiness gate, aligned with AC-12-003 Path B.
 * While Path B / NOT_MEASURED: do not claim model-backed word-level accuracy;
 * enforce that CI still runs a deterministic contract slice and that accuracy-ready flags stay false.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadAlignmentStatus, assertAlignmentReleaseGate } from './alignment-release-gate.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

export function assertVerticalSliceGate(root = ROOT) {
  const alignment = assertAlignmentReleaseGate(loadAlignmentStatus(root));
  const status = loadAlignmentStatus(root);
  const report = {
    schemaVersion: 1,
    checkedAtIso: new Date().toISOString(),
    alignmentPath: status.path,
    alignmentStatus: status.wordLevelPersianAlignmentStatus,
    modelBackedWordLevelAccuracyClaimed: false,
    contractSliceRequired: true,
    contractSliceCommands: [
      'npm run test:hamta-auth-matrix',
      'npx tsx --test src/hamta/HamtaWorkspaceRegistry.test.ts',
      'npx tsx --test src/e2e-integrity/Aud15ProductVerticalSlice.test.ts',
      'npx tsx --test src/e2e-integrity/Aud15PersistenceIdentity.test.ts',
    ],
    notes:
      status.path === 'B'
        ? 'Path B: vertical-slice Fixed only as fail-closed gate (no accuracy-ready ASR→HAMTA word-timing claim). Synthetic CTC remains contract-only. Aud15ProductVerticalSlice is product-composition (stub ASR allowed); HamtaWorkspaceRegistry synthetic integration is NOT product E2E.'
        : 'Path A: require model-backed metrics report before claiming accuracy.',
    alignmentGate: alignment,
  };
  if (status.productFlags?.marketingMayClaimAccurateWordTiming === true) {
    throw new Error('VERTICAL_SLICE_MARKETING_CLAIM_WHILE_UNVERIFIED');
  }
  if (status.alignmentReadyClaim === true && status.path === 'B') {
    throw new Error('VERTICAL_SLICE_ACCURACY_CLAIM_ON_PATH_B');
  }
  const outDir = path.join(root, 'ci-logs');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'vertical-slice-gate.json'), JSON.stringify(report, null, 2));
  return report;
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    console.log(JSON.stringify(assertVerticalSliceGate(), null, 2));
  } catch (e) {
    console.error(String(e?.message || e));
    process.exit(1);
  }
}
