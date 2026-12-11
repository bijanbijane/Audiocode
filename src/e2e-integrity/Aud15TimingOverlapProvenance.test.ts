/**
 * AUD-15 remediation regressions: AC-15-001 / AC-15-004 / AC-15-005 / AC-15-018
 * Red-capable Fixed assertions for timing provenance, overlap stitch, model provenance,
 * and raw vs normalized surface preservation.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCompanionTranscriptTokens } from '../utils/transcriptDisplay';
import { isGenuineAcousticWordToken, assessTranscriptTokensForExport } from '../utils/exportProjection';
import {
  stitchSegmentsWithOverlapDeduplication,
  normalizeWordForOverlapMatch,
} from '../asr-core/CoreBatchAndLongFormEngine';
import type { CoreTranscriptionSegment } from '../asr-core/CoreAsrContracts';
import {
  assertNativeModelProvenance,
  isQuantizationModelVersionLabel,
  isRealModelSha256Hex,
  normalizeNativeResultToCanonical,
} from '../asr-core/NativeCompanionAsrRuntimeAdapter';
import { AsrRuntimeError } from '../asr-core/UnifiedLocalAsrRuntime';
import type { LocalNeuralTranscriptionResult } from '../asr-core/LocalSherpaNeuralEngine';
import { FLICKS_PER_SECOND, type PersianWordToken } from '../contracts/v1_2';

function makeOkSegment(
  index: number,
  rawModelOutput: string,
  opts?: { startSec?: number; endSec?: number; words?: CoreTranscriptionSegment['words'] },
): CoreTranscriptionSegment {
  const startSec = opts?.startSec ?? index * 10;
  const endSec = opts?.endSec ?? startSec + 12;
  return {
    segmentId: `seg_${index}`,
    segmentIndex: index,
    startSec,
    endSec,
    startSample: Math.round(startSec * 16_000),
    endSample: Math.round(endSec * 16_000),
    language: 'fa',
    languageConfidence: null,
    rawModelOutput,
    normalizedByProfile: {
      RAW_UNMODIFIED: rawModelOutput,
      'FA-STRICT-V1': rawModelOutput,
      'FA-RELAXED-V1': rawModelOutput,
      'EN-NORM-V1': rawModelOutput,
      'MIXED-NORM-V1': rawModelOutput,
    },
    words: opts?.words ?? [],
    timestampGranularity: (opts?.words?.length ?? 0) > 0 ? 'WORD' : 'SEGMENT',
    confidenceStatus: 'UNAVAILABLE_UNCALIBRATED',
    calibratedConfidence: null,
    acousticFrameCount: 0,
    backendUsed: 'EXTERNAL_ONNX_RUNTIME',
    retryCount: 0,
    status: 'OK',
    failureReason: null,
  };
}

const REAL_SHA = 'a1b2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcdef0';

// ─── AC-15-001 ───────────────────────────────────────────────────────────────

test('AC-15-001: segment-only words use Estimated (not AcousticSnap), timingValid false', () => {
  const tokens = buildCompanionTranscriptTokens({
    trackId: 't1',
    speakerName: 'سارا',
    segments: [
      {
        id: 'seg_0',
        index: 0,
        startSec: 0,
        endSec: 2,
        text: 'سلام دنیا',
        language: 'fa',
        timestampGranularity: 'SEGMENT',
        words: [],
      },
    ],
  });

  assert.equal(tokens.length, 2);
  for (const tok of tokens) {
    assert.equal(tok.alignmentSource, 'Estimated');
    assert.notEqual(tok.alignmentSource, 'AcousticSnap');
    assert.equal(tok.timingValid, false);
    assert.equal(tok.alignmentGranularity, 'SEGMENT_LEVEL');
    assert.equal(tok.alignmentPrecision, 'distributed_segment');
    assert.equal(isGenuineAcousticWordToken(tok), false);
  }

  const assessment = assessTranscriptTokensForExport(tokens, 2);
  assert.equal(assessment.hasAcousticWordTiming, false);
  assert.equal(assessment.canExportPraatWordTier, false);
  assert.equal(assessment.requiresApproximateConfirmation || assessment.isSegmentOnlyOrEstimated, true);
});

test('AC-15-001: isGenuineAcousticWordToken rejects AcousticSnap and Estimated/SegmentAnchored', () => {
  const base: PersianWordToken = {
    id: 'x',
    trackId: 't',
    speakerName: 'س',
    originalText: 'سلام',
    normalizedText: 'سلام',
    displayText: 'سلام',
    range: { startFlicks: 0, endFlicks: FLICKS_PER_SECOND },
    confidence: 0.9,
    alignmentSource: 'ASR',
    timingValid: true,
    alignmentGranularity: 'WORD_LEVEL',
    alignmentPrecision: 'model_timestamps',
  };

  assert.equal(isGenuineAcousticWordToken(base), true);
  assert.equal(isGenuineAcousticWordToken({ ...base, alignmentSource: 'AcousticSnap' }), false);
  assert.equal(isGenuineAcousticWordToken({ ...base, alignmentSource: 'Estimated', timingValid: false }), false);
  assert.equal(
    isGenuineAcousticWordToken({
      ...base,
      alignmentSource: 'SegmentAnchored',
      timingValid: false,
      alignmentGranularity: 'SEGMENT_LEVEL',
    }),
    false,
  );
});

test('AC-15-001: clipped ASR words are not given a fake min-duration; timingValid stays false', () => {
  const tokens = buildCompanionTranscriptTokens({
    trackId: 't1',
    speakerName: 'سارا',
    segments: [
      {
        id: 'seg_0',
        index: 0,
        startSec: 0,
        endSec: 1,
        text: 'کلipped',
        language: 'fa',
        timestampGranularity: 'WORD',
        words: [
          { word: 'سلام', startSec: 0.5, endSec: 0.5 }, // zero duration
          { word: 'بد', startSec: 0.6, endSec: 0.55 }, // negative
          { word: 'خوب', startSec: 0.7, endSec: 0.9 }, // valid
        ],
      },
    ],
  });

  assert.equal(tokens.length, 3);
  assert.equal(tokens[0].timingValid, false);
  assert.equal(tokens[1].timingValid, false);
  assert.equal(tokens[2].timingValid, true);
  // No invented 40ms: zero/negative spans must not expand to a positive acoustic interval
  assert.ok(tokens[0].range.endFlicks <= tokens[0].range.startFlicks + 1);
  assert.ok(tokens[1].range.endFlicks <= tokens[1].range.startFlicks + 1);
  assert.equal(isGenuineAcousticWordToken(tokens[0]), false);
  assert.equal(isGenuineAcousticWordToken(tokens[1]), false);
  assert.equal(isGenuineAcousticWordToken(tokens[2]), true);
});

// ─── AC-15-004 ───────────────────────────────────────────────────────────────

test('AC-15-004: stitch supports 1/4/6/7+ word overlaps with Persian ي/ی ك/ک normalization', () => {
  assert.equal(normalizeWordForOverlapMatch('يك'), normalizeWordForOverlapMatch('یک'));

  const cases: Array<{ overlap: number; label: string }> = [
    { overlap: 1, label: '1-word' },
    { overlap: 4, label: '4-word' },
    { overlap: 6, label: '6-word' },
    { overlap: 7, label: '7-word' },
    { overlap: 9, label: '9-word' },
  ];

  const persianPool = ['یک', 'کتاب', 'می‌رود', 'کاری', 'نیکو', 'کوچک', 'یاری', 'کمال', 'بی‌کار'];
  for (const { overlap, label } of cases) {
    const shared = persianPool.slice(0, overlap);
    // Second segment uses Arabic Yeh/Kaf forms — must still match via normalization
    const sharedArabic = shared.map((w) => w.replace(/ی/g, 'ي').replace(/ک/g, 'ك'));
    const uniqueA = ['شروع', 'متن'];
    const uniqueB = ['ادامه', 'پایان'];
    const seg0 = makeOkSegment(0, [...uniqueA, ...shared].join(' '));
    const seg1 = makeOkSegment(1, [...sharedArabic, ...uniqueB].join(' '));

    const { stitchedRawText, stitchedSegments } = stitchSegmentsWithOverlapDeduplication([seg0, seg1]);
    const expected = [...uniqueA, ...shared, ...uniqueB].join(' ');
    assert.equal(stitchedRawText, expected, `${label}: stitched text`);
    const okTexts = stitchedSegments
      .filter((s) => s.status === 'OK')
      .map((s) => s.rawModelOutput.trim())
      .filter(Boolean);
    assert.equal(okTexts.join(' '), stitchedRawText, `${label}: stitchedRawText === join reconciled`);
    assert.equal(stitchedSegments[1].rawModelOutput, uniqueB.join(' '), `${label}: second seg trimmed`);
  }
});

test('AC-15-004: legitimate repetition من من is preserved across a 1-word seam match', () => {
  const seg0 = makeOkSegment(0, 'سلام من');
  const seg1 = makeOkSegment(1, 'من من دنیا');
  const { stitchedRawText } = stitchSegmentsWithOverlapDeduplication([seg0, seg1]);
  assert.equal(stitchedRawText, 'سلام من من دنیا');
});

test('AC-15-004: stitchedSegments rawModelOutput matches reconciled non-overlapping text', () => {
  const shared = ['الف', 'ب', 'پ', 'ت', 'ث', 'ج', 'چ'];
  const seg0 = makeOkSegment(0, ['قبل', ...shared].join(' '));
  const seg1 = makeOkSegment(1, [...shared, 'بعد'].join(' '));
  const { stitchedRawText, stitchedSegments } = stitchSegmentsWithOverlapDeduplication([seg0, seg1]);
  assert.equal(stitchedSegments[0].rawModelOutput, ['قبل', ...shared].join(' '));
  assert.equal(stitchedSegments[1].rawModelOutput, 'بعد');
  assert.equal(
    stitchedSegments.map((s) => s.rawModelOutput).join(' ').trim(),
    stitchedRawText,
  );
});

// ─── AC-15-005 ───────────────────────────────────────────────────────────────

test('AC-15-005: refuse quantization modelVersion and zero/empty SHA with offlineVerified', () => {
  assert.equal(isQuantizationModelVersionLabel('INT8'), true);
  assert.equal(isQuantizationModelVersionLabel('FP32'), true);
  assert.equal(isQuantizationModelVersionLabel('1.0.0'), false);
  assert.equal(isRealModelSha256Hex('0'.repeat(64)), false);
  assert.equal(isRealModelSha256Hex(''), false);
  assert.equal(isRealModelSha256Hex(REAL_SHA), true);

  assert.throws(
    () =>
      assertNativeModelProvenance({
        modelVersion: 'INT8',
        modelSha256Hex: REAL_SHA,
        runtimeTarget: 'NATIVE_COMPANION_CPU',
      }),
    (err: unknown) => err instanceof AsrRuntimeError && err.code === 'MODEL_PROVENANCE_UNAVAILABLE',
  );

  assert.throws(
    () =>
      assertNativeModelProvenance({
        modelVersion: '1.0.0',
        modelSha256Hex: '0'.repeat(64),
        runtimeTarget: 'NATIVE_COMPANION_CPU',
      }),
    (err: unknown) => err instanceof AsrRuntimeError && err.code === 'MODEL_PROVENANCE_UNAVAILABLE',
  );

  assert.throws(
    () =>
      assertNativeModelProvenance({
        modelVersion: '1.0.0',
        modelSha256Hex: '',
        runtimeTarget: 'NATIVE_COMPANION_CPU',
      }),
    (err: unknown) => err instanceof AsrRuntimeError && err.code === 'MODEL_PROVENANCE_UNAVAILABLE',
  );

  const nativeRaw = {
    modelId: 'test-model',
    architecture: 'nemo-ctc',
    quantization: 'INT8',
    offlineVerified: true,
    durationSec: 1,
    processingTimeMs: 10,
    realTimeFactor: 0.1,
    dominantLanguage: 'fa',
    rawText: 'سلام',
    normalizedByProfile: {
      RAW_UNMODIFIED: 'سلام',
      'FA-STRICT-V1': 'سلام',
      'FA-RELAXED-V1': 'سلام',
      'EN-NORM-V1': 'سلام',
      'MIXED-NORM-V1': 'سلام',
    },
    timestampGranularity: 'SEGMENT',
    segments: [
      {
        id: 's0',
        index: 0,
        startSec: 0,
        endSec: 1,
        text: 'سلام',
        normalizedByProfile: {
          RAW_UNMODIFIED: 'سلام',
          'FA-STRICT-V1': 'سلام',
          'FA-RELAXED-V1': 'سلام',
          'EN-NORM-V1': 'سلام',
          'MIXED-NORM-V1': 'سلام',
        },
        language: 'fa',
        timestampGranularity: 'SEGMENT',
        words: [],
      },
    ],
    sampleRateHz: 16000,
    channelCount: 1,
    audioSha256: REAL_SHA,
  } as unknown as LocalNeuralTranscriptionResult;

  assert.throws(
    () =>
      normalizeNativeResultToCanonical({
        jobId: 'j1',
        runtimeTarget: 'NATIVE_COMPANION_CPU',
        runtimeName: 'test',
        nativeResult: nativeRaw,
        durationSec: 1,
        modelVersion: 'FP32',
        modelSha256Hex: REAL_SHA,
        processingTimeMs: 10,
        peakMemoryBytes: 1,
      }),
    (err: unknown) => err instanceof AsrRuntimeError && err.code === 'MODEL_PROVENANCE_UNAVAILABLE',
  );

  const ok = normalizeNativeResultToCanonical({
    jobId: 'j1',
    runtimeTarget: 'NATIVE_COMPANION_CPU',
    runtimeName: 'test',
    nativeResult: nativeRaw,
    durationSec: 1,
    modelVersion: 'shenava-rizeh-1.2.3',
    modelSha256Hex: REAL_SHA,
    processingTimeMs: 10,
    peakMemoryBytes: 1,
  });
  assert.equal(ok.offlineVerified, true);
  assert.equal(ok.modelVersion, 'shenava-rizeh-1.2.3');
  assert.equal(ok.modelSha256Hex, REAL_SHA);
});

// ─── AC-15-018 ───────────────────────────────────────────────────────────────

test('AC-15-018: originalText is not derived from normalizedWord; raw vs normalized preserved', () => {
  const tokens = buildCompanionTranscriptTokens({
    trackId: 't1',
    speakerName: 'سارا',
    segments: [
      {
        id: 'seg_0',
        index: 0,
        startSec: 0,
        endSec: 1.5,
        text: 'يك كتاب',
        rawText: 'يك كتاب',
        normalizedText: 'یک کتاب',
        language: 'fa',
        timestampGranularity: 'WORD',
        words: [
          { word: 'يك', normalizedWord: 'یک', startSec: 0.1, endSec: 0.5 },
          { word: 'كتاب', normalizedWord: 'کتاب', startSec: 0.55, endSec: 1.0 },
        ],
      },
    ],
  });

  assert.equal(tokens[0].originalText, 'يك');
  assert.equal(tokens[0].normalizedText, 'یک');
  assert.notEqual(tokens[0].originalText, tokens[0].normalizedText);
  assert.equal(tokens[1].originalText, 'كتاب');
  assert.equal(tokens[1].normalizedText, 'کتاب');
  // originalText must never be the normalized surface
  assert.notEqual(tokens[0].originalText, 'یک');
});

test('AC-15-018: segment-only path preserves distinct rawText vs normalizedText surfaces', () => {
  const tokens = buildCompanionTranscriptTokens({
    trackId: 't1',
    speakerName: 'سارا',
    segments: [
      {
        id: 'seg_0',
        index: 0,
        startSec: 0,
        endSec: 2,
        rawText: 'يك كتاب',
        normalizedText: 'یک کتاب',
        text: 'يك كتاب',
        language: 'fa',
        timestampGranularity: 'SEGMENT',
        words: [],
      },
    ],
  });
  assert.equal(tokens.length, 2);
  assert.equal(tokens[0].originalText, 'يك');
  assert.equal(tokens[0].normalizedText, 'یک');
  assert.equal(tokens[1].originalText, 'كتاب');
  assert.equal(tokens[1].normalizedText, 'کتاب');
  assert.equal(tokens[0].alignmentSource, 'Estimated');
  assert.equal(tokens[0].timingValid, false);
});
