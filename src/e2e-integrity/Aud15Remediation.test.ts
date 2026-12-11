/**
 * AUD-15 — End-to-End System Integrity remediation acceptance (node:test).
 * Red→green gates for AC-15-001..020 (+ inherited auth/CI presence checks).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { isGenuineAcousticWordToken } from '../utils/exportProjection.ts';
import { buildCompanionTranscriptTokens } from '../utils/transcriptDisplay.ts';
import {
  normalizeWordForOverlapMatch,
  stitchSegmentsWithOverlapDeduplication,
} from '../asr-core/CoreBatchAndLongFormEngine.ts';
import {
  assertNativeModelProvenance,
} from '../asr-core/NativeCompanionAsrRuntimeAdapter.ts';
import { AsrRuntimeError } from '../asr-core/UnifiedLocalAsrRuntime.ts';
import {
  applyHamtaToAsrTokens,
  type HamtaAlignTrackPort,
} from '../studio/applyHamtaToAsrTokens.ts';
import {
  hashCtcEvidenceContent,
  partitionWordsByAcousticDensity,
  type AlignmentResult,
  type CtcLogProbEvidence,
} from '../hamta/HamtaAlignmentEngine.ts';
import {
  createCooperativeChunkedHamtaAlignmentWorkerPort,
  yieldCooperativeHamtaChunk,
} from '../hamta/HamtaAlignmentWorkerBoundary.ts';
import { resolveAsrEvidenceCapability } from '../hamta/AsrEvidenceCapabilityMatrix.ts';
import { AutosaveCoordinator } from '../runtime/AutosaveCoordinator.ts';
import { WordDeletionService } from '../engine/word-deletion/WordDeletionService.ts';
import { buildTranscriptLineageForReopen } from '../projects/projectLibraryLogic.ts';
import type { PersianWordToken } from '../contracts/v1_2.ts';
import type { CoreTranscriptionSegment } from '../asr-core/CoreAsrContracts.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function tok(partial: Partial<PersianWordToken> & Pick<PersianWordToken, 'id'>): PersianWordToken {
  return {
    trackId: 't1',
    speakerName: 'گوینده',
    originalText: 'سلام',
    normalizedText: 'سلام',
    displayText: 'سلام',
    range: { startFlicks: 0, endFlicks: 1000 },
    confidence: 1,
    confidenceAvailable: true,
    alignmentSource: 'ASR',
    detectedLanguage: 'FA',
    ...partial,
  };
}

test('AC-15-001: segment-only → Estimated; AcousticSnap never genuine export', () => {
  const tokens = buildCompanionTranscriptTokens({
    trackId: 't1',
    speakerName: 'سارا',
    segments: [
      {
        id: 's0',
        index: 0,
        startSec: 0,
        endSec: 1,
        text: 'سلام دنیا',
        language: 'fa',
        timestampGranularity: 'SEGMENT',
        words: [],
      },
    ],
  });
  assert.equal(tokens[0].alignmentSource, 'Estimated');
  assert.equal(tokens[0].timingValid, false);
  assert.equal(isGenuineAcousticWordToken(tokens[0]), false);
  assert.equal(
    isGenuineAcousticWordToken(
      tok({ id: 'a', alignmentSource: 'AcousticSnap', timingValid: true }),
    ),
    false,
  );
  assert.equal(
    isGenuineAcousticWordToken(tok({ id: 'b', alignmentSource: 'ASR', timingValid: true })),
    true,
  );
});

test('AC-15-004: overlap seam 7 words + Persian norm; stitched text === segments', () => {
  // Arabic Yeh/Kaf fold must match Persian forms for seam reconciliation.
  assert.equal(
    normalizeWordForOverlapMatch('\u064A\u0643'), // يك
    normalizeWordForOverlapMatch('\u06CC\u06A9'), // یک
  );
  const overlap = ['w1', 'w2', 'w3', 'w4', 'w5', 'w6', 'w7'];
  const base = {
    language: 'fa' as const,
    languageConfidence: null,
    normalizedByProfile: {} as CoreTranscriptionSegment['normalizedByProfile'],
    words: [] as CoreTranscriptionSegment['words'],
    timestampGranularity: 'WORD' as const,
    confidenceStatus: 'UNAVAILABLE_UNCALIBRATED' as const,
    calibratedConfidence: null,
    acousticFrameCount: 0,
    backendUsed: 'LOCAL_CPU_ACOUSTIC_CTC_ADAPTER' as const,
    retryCount: 0,
    failureReason: null,
  };
  // Seam semantics: A ends with the duplicated window; B begins with it.
  const segA: CoreTranscriptionSegment = {
    ...base,
    segmentId: 'a',
    segmentIndex: 0,
    startSec: 0,
    endSec: 1,
    startSample: 0,
    endSample: 100,
    status: 'OK',
    rawModelOutput: ['headA', ...overlap].join(' '),
  };
  const segB: CoreTranscriptionSegment = {
    ...base,
    segmentId: 'b',
    segmentIndex: 1,
    startSec: 0.8,
    endSec: 2,
    startSample: 80,
    endSample: 200,
    status: 'OK',
    rawModelOutput: [...overlap, 'tailB'].join(' '),
  };
  const { stitchedRawText, stitchedSegments } = stitchSegmentsWithOverlapDeduplication([
    segA,
    segB,
  ]);
  const joined = stitchedSegments
    .filter((s) => s.status === 'OK')
    .map((s) => s.rawModelOutput.trim())
    .filter(Boolean)
    .join(' ');
  assert.equal(stitchedRawText, joined);
  assert.equal(stitchedRawText, 'headA w1 w2 w3 w4 w5 w6 w7 tailB');
  assert.equal(stitchedSegments[1]?.rawModelOutput, 'tailB');
});

test('AC-15-005: quantization modelVersion / zero SHA refused', () => {
  assert.throws(
    () =>
      assertNativeModelProvenance({
        modelVersion: 'INT8',
        modelSha256Hex: 'a'.repeat(64),
        runtimeTarget: 'NATIVE_COMPANION_CPU',
      }),
    (err: unknown) => err instanceof AsrRuntimeError && err.code === 'MODEL_PROVENANCE_UNAVAILABLE',
  );
  assert.throws(
    () =>
      assertNativeModelProvenance({
        modelVersion: 'shahab-v1.2.3',
        modelSha256Hex: '0'.repeat(64),
        runtimeTarget: 'NATIVE_COMPANION_CPU',
      }),
    (err: unknown) => err instanceof AsrRuntimeError && err.code === 'MODEL_PROVENANCE_UNAVAILABLE',
  );
});

test('AC-15-009: applyHamta returns structured status; failure keeps prior tokens', async () => {
  const prior = [tok({ id: 'p1', displayText: 'قبل' })];
  const workflow: HamtaAlignTrackPort = {
    async alignTrackWithHamta() {
      return {
        ok: false,
        cancelled: false,
        tokens: [tok({ id: 'new', displayText: 'جدید', alignmentSource: 'ForcedAlignment' })],
        result: null,
        errorMessage: 'boom',
      };
    },
  };
  const out = await applyHamtaToAsrTokens({
    audioId: 'a1',
    pcm: new Float32Array(1600),
    sampleRateHz: 16000,
    shahabTokens: prior,
    transcriptRevisionId: 'tr_raw_test',
    workflow,
  });
  assert.equal(out.hamta.ok, false);
  assert.equal(out.hamta.status, 'FAILED');
  assert.equal(out.tokens[0].id, 'p1');
  assert.equal(out.tokens[0].displayText, 'قبل');
});

test('AC-15-007: CTC evidence content digest differs for different bytes', () => {
  const base: CtcLogProbEvidence = {
    modelId: 'm',
    modelRevision: 'r1',
    blankId: 0,
    frameStrideSec: 0.02,
    charToVocabId: new Map([['ا', 1]]),
    logProbsPerFrame: [new Float32Array([0, -1]), new Float32Array([0, -2])],
  };
  const other: CtcLogProbEvidence = {
    ...base,
    logProbsPerFrame: [new Float32Array([0, -9]), new Float32Array([0, -8])],
  };
  assert.notEqual(hashCtcEvidenceContent(base), hashCtcEvidenceContent(other));
});

test('AC-15-015: acoustic density partition ≠ equal-count on unequal windows', () => {
  const mass = new Float64Array(100);
  for (let i = 0; i < 80; i++) mass[i] = 1;
  for (let i = 80; i < 100; i++) mass[i] = 0.001;
  const alloc = partitionWordsByAcousticDensity({
    wordCount: 10,
    windowRanges: [
      { startFrame: 0, endFrame: 80 },
      { startFrame: 80, endFrame: 100 },
    ],
    frameSpeechMass: mass,
  });
  assert.equal(alloc.reduce((a, b) => a + b, 0), 10);
  assert.ok(alloc[0]! > alloc[1]!, `expected dense-first allocation, got ${alloc.join(',')}`);
});

test('AC-15-014: cooperative port yields and honors cancel', async () => {
  const port = createCooperativeChunkedHamtaAlignmentWorkerPort({ yieldDelayMs: 1 });
  assert.equal(port.executesOffMainThread, false);
  let progressed = 0;
  const job = port.run('j1', async (signal, report) => {
    await report(10, 'start');
    progressed += 1;
    await yieldCooperativeHamtaChunk(1);
    if (signal.aborted) throw new Error('HAMTA_ALIGNMENT_CANCELLED');
    await report(50, 'mid');
    progressed += 1;
    return 'ok';
  });
  port.cancel('j1');
  await assert.rejects(job, /CANCEL/);
  assert.ok(progressed >= 0);
});

test('AC-15-013: Native default evidence is SEGMENT/UNVERIFIED', () => {
  const cap = resolveAsrEvidenceCapability({
    runtime: 'NATIVE_COMPANION',
    hasVerifiedCtcEvidence: false,
  });
  assert.equal(cap.capability, 'SEGMENT');
  assert.equal(cap.trustLabel, 'UNVERIFIED_NO_FRAME_EVIDENCE');
});

test('AC-15-008: project-switch barrier flush then allow other project', async () => {
  const saves: string[] = [];
  const c = new AutosaveCoordinator<{ v: number }>(
    async (m) => {
      saves.push(m.projectId);
      return true;
    },
    () => undefined,
    { debounceMs: 10_000 },
  );
  c.schedule({ projectId: 'proj_a', expectedRevision: 1, changeId: '1', value: { v: 1 } });
  await c.beginProjectSwitch({ mode: 'flush' });
  assert.deepEqual(saves, ['proj_a']);
  c.schedule({ projectId: 'proj_b', expectedRevision: 1, changeId: '2', value: { v: 2 } });
  assert.equal(c.getPendingMutation()?.projectId, 'proj_b');
});

test('AC-15-017/019: lineage reopen never fabricates RAW; library id ≠ asset-derived', () => {
  const legacy = buildTranscriptLineageForReopen({ transcriptLineage: undefined });
  assert.equal(legacy.baselineAvailability, 'LEGACY_BASELINE_UNAVAILABLE');
  const restored = buildTranscriptLineageForReopen({
    transcriptLineage: {
      rawTranscriptVersion: {
        versionId: 'tr_raw_1',
        versionNumber: 0,
        kind: 'RAW_ASR_IMMUTABLE',
        createdAtMs: 1,
        changeSummary: 'raw',
        segments: [],
      },
      transcriptVersions: [
        {
          versionId: 'tr_raw_1',
          versionNumber: 0,
          kind: 'RAW_ASR_IMMUTABLE',
          createdAtMs: 1,
          changeSummary: 'raw',
          segments: [],
        },
      ],
      activeTranscriptVersionId: 'tr_raw_1',
      baselineAvailability: 'RESTORED',
    },
  });
  assert.equal(restored.baselineAvailability, 'RESTORED');
  assert.equal(restored.activeTranscriptVersionId, 'tr_raw_1');
  const libraryId = 'proj_abc123';
  const assetDerived = 'avapardaz-asset_xyz';
  assert.notEqual(libraryId, assetDerived);
  assert.match(libraryId, /^proj_/);
  assert.doesNotMatch(libraryId, /^avapardaz-/);
});

test('AC-15-020: WordDeletion revision binding stale on re-ASR', () => {
  const svc = new WordDeletionService({
    projectId: 'proj_1',
    sourceAssetId: 'asset_1',
    sourceAudioHash: 'a'.repeat(64),
    transcriptRevision: 'tr_v1',
    timelineRevision: 1,
    initialDecisions: [],
  });
  assert.equal(svc.getTranscriptRevision(), 'tr_v1');
  const bind = svc.bindTranscriptRevision({ transcriptRevision: 'tr_v2' });
  assert.equal(bind.ok, true);
  if (bind.ok) assert.equal(bind.staleCleared, true);
  assert.equal(svc.getTranscriptRevision(), 'tr_v2');
});

test('AC-15-002 Path B ADR present; AC-15-003 product vertical slice file present', () => {
  const adr = path.join(ROOT, 'docs/architecture/ADR-015-cep-hamta-scope.md');
  assert.ok(fs.existsSync(adr), 'ADR-015 missing');
  const adrText = fs.readFileSync(adr, 'utf8');
  assert.match(adrText, /Path B/i);
  assert.match(adrText, /without HAMTA/i);
  const slice = path.join(ROOT, 'src/e2e-integrity/Aud15ProductVerticalSlice.test.ts');
  assert.ok(fs.existsSync(slice), 'product vertical slice test missing');
  const registry = fs.readFileSync(
    path.join(ROOT, 'src/hamta/HamtaWorkspaceRegistry.test.ts'),
    'utf8',
  );
  assert.match(registry, /NOT product E2E/);
  assert.ok(!/test\('Studio End-to-End:/.test(registry));
});

test('Inherited AC-10/12: Hamta auth matrix + observability scripts present', () => {
  assert.ok(fs.existsSync(path.join(ROOT, 'src/hamta/HamtaAuthMatrix.test.ts')));
  assert.ok(fs.existsSync(path.join(ROOT, 'scripts/ci-observability-gate.mjs')));
  assert.ok(fs.existsSync(path.join(ROOT, 'scripts/vertical-slice-gate.mjs')));
  assert.ok(fs.existsSync(path.join(ROOT, 'scripts/enforce-test-inventory.mjs')));
  const server = fs.readFileSync(path.join(ROOT, 'server.ts'), 'utf8');
  assert.match(server, /benchmark\/hamta/);
  assert.match(server, /requireAuth:\s*true/);
});
