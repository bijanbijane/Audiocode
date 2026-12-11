/**
 * Honest fallback paths: multi-window FC, Native Sherpa, missing/invalid CTC → SEGMENT_LEVEL.
 * Never fabricates frame evidence.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { shouldAutoHandoffBrowserCtcEvidence } from '../asr-core/BrowserCtcHandoffCapability.ts';
import { classifyAuthoritativeAsrPath } from '../asr-core/AuthoritativeAsrPathBoundary.ts';
import { resolveSessionWordTimingCapability } from '../product/SessionWordTimingCapability.ts';
import { WORD_ALIGNMENT_CAPABILITY } from '../product/WordAlignmentCapability.ts';
import { resolveAsrEvidenceCapability } from './AsrEvidenceCapabilityMatrix.ts';
import {
  buildCtcEvidenceFromVerifiedAsrFrames,
  canAutoHandoffAsrEvidenceToHamta,
  rejectYsLogProbsAsCtcFrames,
  AsrToHamtaEvidenceHandoffError,
} from './AsrToHamtaEvidenceHandoff.ts';
import { HamtaAlignmentEngine } from './HamtaAlignmentEngine.ts';
import { buildStudioTokensFromHamtaResult } from './HamtaStudioAdapter.ts';
import { buildHamtaSessionStatusNotice } from '../studio/hamtaSessionHonesty.ts';

function makeFrame(vocabSize: number, hotId: number): Float32Array {
  const frame = new Float32Array(vocabSize);
  frame.fill(-20);
  frame[hotId] = 0;
  return frame;
}

describe('CTC handoff fallback honesty', () => {
  it('keeps product supportsWordTimestamps false across all fallback cases', () => {
    assert.equal(WORD_ALIGNMENT_CAPABILITY.supportsWordTimestamps, false);
  });

  it('multi-window FastConformer withholds auto-handoff even with CTC frames', () => {
    assert.equal(shouldAutoHandoffBrowserCtcEvidence(1), true);
    assert.equal(shouldAutoHandoffBrowserCtcEvidence(3), false);

    const evidence = buildCtcEvidenceFromVerifiedAsrFrames({
      logProbsPerFrame: [makeFrame(3, 0), makeFrame(3, 1)],
      frameStrideSec: 0.04,
      blankId: 2,
      vocabulary: ['ا', 'ب', '<blk>'],
      vocabKind: 'char',
      modelId: 'fc-multi',
      modelRevision: '1',
      runtime: 'BROWSER_ONNX',
    });
    assert.equal(canAutoHandoffAsrEvidenceToHamta(evidence), true);

    const session = resolveSessionWordTimingCapability({
      architecture: 'FASTCONFORMER_CTC',
      runtimeTarget: 'BROWSER_WASM_CPU',
      ctcEvidence: evidence,
      windowCount: 3,
    });
    assert.equal(session.mayProduceWordLevelThisSession, false);
    assert.equal(session.mode, 'SESSION_CTC_PRESENT_BUT_UNHANDOFFABLE');

    const cap = resolveAsrEvidenceCapability({
      runtime: 'BROWSER_ONNX',
      hasVerifiedCtcEvidence: false,
      browserWindowCount: 3,
    });
    assert.equal(cap.capability, 'SEGMENT');
    assert.equal(cap.trustLabel, 'UNVERIFIED_NO_FRAME_EVIDENCE');
  });

  it('Native Sherpa ysLogProbs never become CTC frames', () => {
    const path = classifyAuthoritativeAsrPath({
      architecture: 'zipformer',
      runtimeTarget: 'NATIVE_COMPANION_CPU',
      modelId: 'sherpa-onnx-zipformer',
    });
    assert.equal(path.mayAutoHandoffToHamta, false);
    assert.equal(path.evidenceCapability, 'TOKEN_SCALARS_ONLY');

    assert.throws(
      () => rejectYsLogProbsAsCtcFrames({ ysLogProbs: [-0.1, -0.4, -0.2], tokenCount: 3 }),
      (err: unknown) =>
        err instanceof AsrToHamtaEvidenceHandoffError &&
        err.code === 'YS_LOGPROBS_ARE_NOT_FRAME_EVIDENCE',
    );

    const session = resolveSessionWordTimingCapability({
      architecture: 'zipformer',
      runtimeTarget: 'NATIVE_COMPANION_CPU',
      modelId: 'sherpa-onnx',
    });
    assert.equal(session.mayProduceWordLevelThisSession, false);
    assert.equal(session.mode, 'SESSION_SEGMENT_ONLY');
  });

  it('missing CTC evidence yields honest SEGMENT_LEVEL (not WORD_LEVEL)', () => {
    const sampleRate = 16_000;
    const total = sampleRate * 2;
    const store = new Float32Array(total);
    for (let i = sampleRate; i < sampleRate + 6000; i++) {
      store[i] = Math.sin((2 * Math.PI * 180 * i) / sampleRate) * 0.35;
    }

    const engine = new HamtaAlignmentEngine();
    const result = engine.submitAlignment({
      audioId: 'missing-ctc',
      audioSamples: new Float32Array(0),
      audioSampleCount: total,
      audioSha256: 'sha-missing',
      readAudioWindow: (start, count) => store.slice(start, start + count),
      sampleRateHz: sampleRate,
      transcriptText: 'سلام دنیا',
      transcriptRevisionId: 'rev-missing',
      transcriptLayer: 'VERBATIM',
      transcriptOrigin: 'BROWSER_LOCAL_ASR',
    });

    assert.notEqual(result.backendMode, 'CTC_VITERBI_LOGPROBS');
    assert.notEqual(result.effectiveGranularity, 'WORD_LEVEL');
    assert.ok(
      result.effectiveGranularity === 'SEGMENT_LEVEL' ||
        result.effectiveGranularity === 'TIMING_UNAVAILABLE',
    );

    const tokens = buildStudioTokensFromHamtaResult({
      hamtaResult: result,
      trackId: 't1',
      speakerName: 'گوینده',
    });
    assert.ok(tokens.every((t) => t.timingValid !== true || t.alignmentGranularity !== 'WORD_LEVEL'));

    const notice = buildHamtaSessionStatusNotice({
      isFa: false,
      effectiveGranularity: result.effectiveGranularity,
      tokens,
      hadCtcEvidence: false,
      ctcSource: 'NONE',
    });
    assert.match(notice, /segment-level|unavailable/i);
    assert.equal(/word-level timing active/i.test(notice), false);

    const session = resolveSessionWordTimingCapability({
      architecture: 'FASTCONFORMER_CTC',
      runtimeTarget: 'BROWSER_WASM_CPU',
      windowCount: 1,
    });
    assert.equal(session.mayProduceWordLevelThisSession, false);
  });

  it('invalid CTC evidence fails closed (empty frames / bad blank / non-finite)', () => {
    assert.throws(
      () =>
        buildCtcEvidenceFromVerifiedAsrFrames({
          logProbsPerFrame: [],
          frameStrideSec: 0.04,
          blankId: 0,
          vocabulary: ['ا', '<blk>'],
          vocabKind: 'char',
          modelId: 'bad',
          modelRevision: '1',
          runtime: 'BROWSER_ONNX',
        }),
      (err: unknown) =>
        err instanceof AsrToHamtaEvidenceHandoffError && err.code === 'EMPTY_FRAME_LOGPROBS',
    );

    assert.throws(
      () =>
        buildCtcEvidenceFromVerifiedAsrFrames({
          logProbsPerFrame: [makeFrame(2, 0)],
          frameStrideSec: 0.04,
          blankId: 99,
          vocabulary: ['ا', '<blk>'],
          vocabKind: 'char',
          modelId: 'bad-blank',
          modelRevision: '1',
          runtime: 'BROWSER_ONNX',
        }),
      (err: unknown) =>
        err instanceof AsrToHamtaEvidenceHandoffError && err.code === 'INVALID_BLANK_ID',
    );

    const nanFrame = makeFrame(3, 0);
    nanFrame[1] = Number.NaN;
    assert.throws(
      () =>
        buildCtcEvidenceFromVerifiedAsrFrames({
          logProbsPerFrame: [nanFrame],
          frameStrideSec: 0.04,
          blankId: 2,
          vocabulary: ['ا', 'ب', '<blk>'],
          vocabKind: 'char',
          modelId: 'nan',
          modelRevision: '1',
          runtime: 'BROWSER_ONNX',
        }),
      (err: unknown) =>
        err instanceof AsrToHamtaEvidenceHandoffError && err.code === 'NON_FINITE_LOGPROB',
    );

    // Mismatched frame length is rejected — never padded/invented.
    assert.throws(
      () =>
        buildCtcEvidenceFromVerifiedAsrFrames({
          logProbsPerFrame: [Float32Array.from([-0.1, -2])],
          frameStrideSec: 0.04,
          blankId: 2,
          vocabulary: ['ا', 'ب', '<blk>'],
          vocabKind: 'char',
          modelId: 'mismatch',
          modelRevision: '1',
          runtime: 'BROWSER_ONNX',
        }),
      (err: unknown) =>
        err instanceof AsrToHamtaEvidenceHandoffError && err.code === 'FRAME_VOCAB_SIZE_MISMATCH',
    );
  });
});
