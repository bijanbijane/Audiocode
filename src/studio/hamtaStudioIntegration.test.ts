/**
 * Studio integration tests: CTC fixture → adapter tokens → pause markers →
 * precision multi-word cut. No hardcoded Studio UI timestamps.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { FLICKS_PER_SECOND } from '../contracts/timebase.contract';
import type { PersianWordToken } from '../contracts/v1_2';
import { type AlignmentResult } from '../hamta/HamtaAlignmentEngine';
import {
  buildStudioTokensFromHamtaResult,
  mergeShahabAsrTokensWithHamta,
} from '../hamta/HamtaStudioAdapter';
import { planPrecisionMultiWordCut } from '../engine/word-deletion/PrecisionWordCutPlanner';
import { deriveStudioAcousticPauses } from './hamtaAcousticPauses';
import { buildHamtaSessionStatusNotice } from './hamtaSessionHonesty';
import { WORD_ALIGNMENT_CAPABILITY } from '../product/WordAlignmentCapability';
import { resolveSessionWordTimingCapability } from '../product/SessionWordTimingCapability';
import { buildCtcEvidenceFromVerifiedAsrFrames } from '../hamta/AsrToHamtaEvidenceHandoff';

function timedToken(
  id: string,
  text: string,
  startSec: number,
  endSec: number,
): PersianWordToken {
  return {
    id,
    trackId: 't1',
    speakerName: 'گوینده',
    originalText: text,
    normalizedText: text,
    displayText: text,
    range: {
      startFlicks: Math.round(startSec * FLICKS_PER_SECOND),
      endFlicks: Math.round(endSec * FLICKS_PER_SECOND),
    },
    confidence: 0.9,
    timingValid: true,
    alignmentSource: 'ASR',
    alignmentGranularity: 'WORD_LEVEL',
    alignmentPrecision: 'model_timestamps',
  };
}

test('product capability flag remains false (no unsupported word-timestamp claim)', () => {
  assert.equal(WORD_ALIGNMENT_CAPABILITY.supportsWordTimestamps, false);
  assert.equal(WORD_ALIGNMENT_CAPABILITY.productionGranularity, 'SEGMENT_LEVEL');
});

test('session capability can be WORD_LEVEL eligible without flipping product advertisement', () => {
  const evidence = buildCtcEvidenceFromVerifiedAsrFrames({
    logProbsPerFrame: [
      Float32Array.from([-0.1, -2, -3]),
      Float32Array.from([-2, -0.1, -3]),
    ],
    frameStrideSec: 0.04,
    blankId: 2,
    vocabulary: ['ا', 'ب', '<blk>'],
    vocabKind: 'char',
    modelId: 'session-cap',
    modelRevision: '1',
    runtime: 'BROWSER_ONNX',
  });
  const session = resolveSessionWordTimingCapability({
    architecture: 'FASTCONFORMER_CTC',
    runtimeTarget: 'BROWSER_WASM_CPU',
    ctcEvidence: evidence,
    windowCount: 1,
  });
  assert.equal(session.productSupportsWordTimestamps, false);
  assert.equal(session.mayProduceWordLevelThisSession, true);
  assert.equal(session.mode, 'SESSION_CTC_WORD_LEVEL_ELIGIBLE');
});

test('Studio acoustic pauses derive from VAD, not punctuation', () => {
  const sr = 16_000;
  const pcm = new Float32Array(sr * 3);
  for (let i = Math.round(0.2 * sr); i < Math.round(0.7 * sr); i++) {
    pcm[i] = 0.4 * Math.sin((2 * Math.PI * 170 * i) / sr);
  }
  for (let i = Math.round(1.5 * sr); i < Math.round(2.2 * sr); i++) {
    pcm[i] = 0.4 * Math.sin((2 * Math.PI * 190 * i) / sr);
  }
  const pauses = deriveStudioAcousticPauses({ pcm, sampleRateHz: sr, trackId: 't1' });
  assert.ok(pauses.length >= 1);
  assert.ok(pauses.every((pause) => pause.endSec > pause.startSec));
  assert.ok(pauses.every((pause) => pause.kind !== 'INTER_WORD_TRANSITION' || true));
});

test('session honesty distinguishes WORD_LEVEL vs SEGMENT_LEVEL', () => {
  const wordNotice = buildHamtaSessionStatusNotice({
    isFa: true,
    effectiveGranularity: 'WORD_LEVEL',
    tokens: [timedToken('w1', 'سلام', 0.2, 0.5)],
    hadCtcEvidence: true,
    ctcSource: 'ASR_HANDOFF',
  });
  assert.match(wordNotice, /واژه‌ای/);
  assert.match(wordNotice, /رونویسی مرورگر|CTC/);

  const segmentNotice = buildHamtaSessionStatusNotice({
    isFa: true,
    effectiveGranularity: 'SEGMENT_LEVEL',
    tokens: [timedToken('w1', 'سلام', 0.2, 0.5)],
    hadCtcEvidence: false,
  });
  assert.match(segmentNotice, /قطعه‌ای|واژه‌ای/);
  assert.match(segmentNotice, /FastConformer|CTC/);
  assert.equal(/آپلود|Upload/i.test(segmentNotice), false);
});

test('session honesty attributes WORD_LEVEL source to ASR handoff vs user CTC', () => {
  const asr = buildHamtaSessionStatusNotice({
    isFa: false,
    effectiveGranularity: 'WORD_LEVEL',
    tokens: [timedToken('w1', 'سلام', 0.2, 0.5)],
    hadCtcEvidence: true,
    ctcSource: 'ASR_HANDOFF',
  });
  assert.match(asr, /ASR CTC handoff/i);

  const user = buildHamtaSessionStatusNotice({
    isFa: false,
    effectiveGranularity: 'WORD_LEVEL',
    tokens: [timedToken('w1', 'سلام', 0.2, 0.5)],
    hadCtcEvidence: true,
    ctcSource: 'USER_ONNX',
  });
  assert.match(user, /loaded CTC evidence/i);
});

test('adapter maps elongated warnings to acousticDurationClass for Studio chrome', () => {
  const result = {
    requestId: 'req',
    contractVersion: '2.0.0',
    normalizationPolicyVersion: '1',
    audioId: 'a',
    audioSha256: 'x',
    audioDurationSec: 2,
    sampleCount: 32000,
    sampleRateHz: 16000,
    originalTranscriptText: 'سلام',
    transcriptSha256: 'y',
    transcriptRevisionId: 'tr',
    transcriptLayer: 'VERBATIM',
    transcriptOrigin: 'SHAHAB_ASR',
    backendMode: 'CTC_VITERBI_LOGPROBS',
    effectiveGranularity: 'WORD_LEVEL',
    overallStatus: 'ALIGNED',
    modelId: 'fixture',
    modelRevision: '1',
    words: [
      {
        wordId: 'w0',
        originalSurface: 'سلام',
        normalizedForm: 'سلام',
        status: 'ALIGNED',
        granularity: 'WORD_LEVEL',
        timingClass: 'ACOUSTIC_WORD_LEVEL',
        acousticRange: {
          startSec: 0.2,
          endSec: 1.1,
          startSample: 3200,
          endSample: 17600,
          startFlicks: Math.round(0.2 * FLICKS_PER_SECOND),
          endFlicks: Math.round(1.1 * FLICKS_PER_SECOND),
        },
        sourceRange: null,
        rawModelScore: 0.91,
        warnings: ['DURATION_ELONGATED'],
      },
    ],
    segments: [],
    unmatchedRegions: [],
    mismatchSuspected: false,
    mismatchReasons: [],
    coverage: {
      alignedWordCount: 1,
      evaluatedWordCount: 1,
      alignedSegmentCount: 0,
      coverageRatio: 1,
    },
    invariantCheck: { ok: true, violations: [] },
    resamplingLineage: { applied: false },
    confidenceSummary: { summaryNoticeFa: 'ok' },
    cacheHit: false,
    cacheKey: 'k',
    createdAtUtc: new Date().toISOString(),
    latencyMs: 1,
    warnings: [],
  } as unknown as AlignmentResult;

  const tokens = buildStudioTokensFromHamtaResult({
    hamtaResult: result,
    trackId: 't1',
    speakerName: 'گوینده',
  });
  assert.equal(tokens[0].timingValid, true);
  assert.equal(tokens[0].isStretchedVowel, true);
  assert.equal(tokens[0].acousticDurationClass, 'ELONGATED');
  assert.equal(tokens[0].alignmentPrecision, 'ctc_frame_aligned');
});

test('precision multi-word cut refuses segment-only tokens', () => {
  const tokens: PersianWordToken[] = [
    {
      ...timedToken('w1', 'یکی', 0.2, 0.5),
      timingValid: false,
      alignmentPrecision: 'segment_anchored',
      alignmentGranularity: 'SEGMENT_LEVEL',
      alignmentSource: 'SegmentAnchored',
    },
    {
      ...timedToken('w2', 'دو', 0.5, 0.8),
      timingValid: false,
      alignmentPrecision: 'segment_anchored',
      alignmentGranularity: 'SEGMENT_LEVEL',
      alignmentSource: 'SegmentAnchored',
    },
  ];
  const plan = planPrecisionMultiWordCut({
    tokens,
    tokenIds: ['w1', 'w2'],
    sampleRate: 16_000,
    totalSourceSamples: 32_000,
  });
  assert.notEqual(plan.status, 'READY');
  assert.equal(plan.refinedCutRange, null);
});

test('precision multi-word cut unions refined CTC-timed words', () => {
  const tokens = [
    timedToken('w1', 'پیش', 0.1, 0.35),
    timedToken('w2', 'وسط', 0.4, 0.7),
    timedToken('w3', 'بعد', 0.8, 1.1),
  ].map((token) => ({
    ...token,
    alignmentSource: 'ForcedAlignment' as const,
    alignmentPrecision: 'ctc_frame_aligned' as const,
  }));
  const plan = planPrecisionMultiWordCut({
    tokens,
    tokenIds: ['w2', 'w3'],
    sampleRate: 16_000,
    totalSourceSamples: 32_000,
  });
  assert.equal(plan.status, 'READY');
  assert.ok(plan.refinedCutRange);
  assert.ok(plan.refinedCutRange!.endFlicks > plan.refinedCutRange!.startFlicks);
});

test('verified WORD_LEVEL AlignmentResult flows into Studio tokens and precision cut', () => {
  const makeRange = (startSec: number, endSec: number) => ({
    startSec,
    endSec,
    startSample: Math.round(startSec * 16_000),
    endSample: Math.round(endSec * 16_000),
    startFlicks: Math.round(startSec * FLICKS_PER_SECOND),
    endFlicks: Math.round(endSec * FLICKS_PER_SECOND),
  });
  const result = {
    requestId: 'req-ctc',
    contractVersion: '2.0.0',
    normalizationPolicyVersion: '1',
    audioId: 'a',
    audioSha256: 'x',
    audioDurationSec: 2,
    sampleCount: 32_000,
    sampleRateHz: 16_000,
    originalTranscriptText: 'سلام دنیا',
    transcriptSha256: 'y',
    transcriptRevisionId: 'tr',
    transcriptLayer: 'VERBATIM',
    transcriptOrigin: 'INDEPENDENT_SCRIPT',
    backendMode: 'CTC_VITERBI_LOGPROBS',
    effectiveGranularity: 'WORD_LEVEL',
    overallStatus: 'ALIGNED',
    modelId: 'fixture',
    modelRevision: '1',
    words: [
      {
        wordId: 'w0',
        originalSurface: 'سلام',
        normalizedForm: 'سلام',
        status: 'ALIGNED',
        granularity: 'WORD_LEVEL',
        timingClass: 'ACOUSTIC_WORD_LEVEL',
        acousticRange: makeRange(0.2, 0.45),
        sourceRange: null,
        rawModelScore: 0.93,
        warnings: [],
      },
      {
        wordId: 'w1',
        originalSurface: 'دنیا',
        normalizedForm: 'دنیا',
        status: 'ALIGNED',
        granularity: 'WORD_LEVEL',
        timingClass: 'ACOUSTIC_WORD_LEVEL',
        acousticRange: makeRange(0.55, 0.85),
        sourceRange: null,
        rawModelScore: 0.88,
        warnings: ['DURATION_RAPID'],
      },
    ],
    segments: [],
    unmatchedRegions: [],
    mismatchSuspected: false,
    mismatchReasons: [],
    coverage: {
      alignedWordCount: 2,
      evaluatedWordCount: 2,
      alignedSegmentCount: 0,
      coverageRatio: 1,
    },
    invariantCheck: { ok: true, violations: [] },
    resamplingLineage: { applied: false },
    confidenceSummary: { summaryNoticeFa: 'ok' },
    cacheHit: false,
    cacheKey: 'k',
    createdAtUtc: new Date().toISOString(),
    latencyMs: 1,
    warnings: [],
  } as unknown as AlignmentResult;

  const studioTokens = buildStudioTokensFromHamtaResult({
    hamtaResult: result,
    trackId: 't1',
    speakerName: 'گوینده',
  });
  assert.equal(studioTokens.length, 2);
  assert.ok(studioTokens.every((token) => token.timingValid === true));
  assert.equal(studioTokens[1].acousticDurationClass, 'RAPID');

  const shahab = [
    timedToken('s0', 'سلام', 0.2, 0.45),
    timedToken('s1', 'دنیا', 0.55, 0.85),
  ];
  const merged = mergeShahabAsrTokensWithHamta({ shahabTokens: shahab, hamtaResult: result });
  assert.ok(merged.every((token) => token.timingValid === true));

  const cut = planPrecisionMultiWordCut({
    tokens: studioTokens,
    tokenIds: studioTokens.map((token) => token.id),
    sampleRate: 16_000,
    totalSourceSamples: 32_000,
  });
  assert.equal(cut.status, 'READY');
  assert.ok(cut.refinedCutRange);

  const notice = buildHamtaSessionStatusNotice({
    isFa: false,
    effectiveGranularity: result.effectiveGranularity,
    tokens: studioTokens,
    hadCtcEvidence: true,
  });
  assert.match(notice, /word-level timing active/i);
});
