#!/usr/bin/env node
/**
 * AC-12-003 Path B + AC-12-005 aligned gate.
 * Persian word-level alignment accuracy claims remain BLOCKED while status is NOT_MEASURED
 * or while product flag claims alignment-ready without an approved gold corpus.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

export const ALIGNMENT_STATUS_PATH = 'docs/release/persian-alignment-status.json';

export function loadAlignmentStatus(root = ROOT) {
  const abs = path.join(root, ALIGNMENT_STATUS_PATH);
  if (!fs.existsSync(abs)) {
    return {
      schemaVersion: 1,
      path: 'B',
      wordLevelPersianAlignmentStatus: 'NOT_MEASURED',
      alignmentReadyClaim: false,
      approvedGoldCorpusPresent: false,
      syntheticTestsAreAccuracyProof: false,
      notes: 'Missing status file; fail-closed as NOT_MEASURED.',
    };
  }
  return JSON.parse(fs.readFileSync(abs, 'utf8'));
}

export function assertAlignmentReleaseGate(status = loadAlignmentStatus()) {
  const blockers = [];
  if (status.syntheticTestsAreAccuracyProof === true) {
    blockers.push('SYNTHETIC_MARKED_AS_ACCURACY_PROOF');
  }
  if (status.alignmentReadyClaim === true) {
    if (status.wordLevelPersianAlignmentStatus === 'NOT_MEASURED') {
      blockers.push('ALIGNMENT_READY_CLAIM_WHILE_NOT_MEASURED');
    }
    if (!status.approvedGoldCorpusPresent) {
      blockers.push('ALIGNMENT_READY_CLAIM_WITHOUT_APPROVED_GOLD_CORPUS');
    }
    if (status.path !== 'A') {
      blockers.push('ALIGNMENT_READY_CLAIM_REQUIRES_PATH_A_CORPUS');
    }
  }
  if (
    status.wordLevelPersianAlignmentStatus === 'NOT_MEASURED' &&
    status.path === 'B' &&
    status.alignmentReadyClaim !== false
  ) {
    blockers.push('PATH_B_MUST_SET_ALIGNMENT_READY_CLAIM_FALSE');
  }
  if (blockers.length) {
    throw new Error(`ALIGNMENT_RELEASE_GATE_BLOCKED:${blockers.join(',')}`);
  }
  return {
    ok: true,
    path: status.path,
    status: status.wordLevelPersianAlignmentStatus,
    releaseClaimAllowed: false,
    message:
      status.path === 'B'
        ? 'Path B: word-level Persian alignment accuracy claims BLOCKED until approved gold corpus (Path A).'
        : 'Path A corpus present; accuracy claims require metrics report.',
  };
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    console.log(JSON.stringify(assertAlignmentReleaseGate(), null, 2));
  } catch (e) {
    console.error(String(e?.message || e));
    process.exit(1);
  }
}
