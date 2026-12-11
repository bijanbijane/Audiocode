import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HamtaAlignmentEngine } from './HamtaAlignmentEngine.ts';
import {
  buildCtcEvidenceFromVerifiedAsrFrames,
  canAutoHandoffAsrEvidenceToHamta,
  rebuildCtcEvidenceFromWire,
  rejectYsLogProbsAsCtcFrames,
  serializeCtcEvidenceForWire,
} from './AsrToHamtaEvidenceHandoff.ts';
import { applyHamtaToAsrTokens } from '../studio/applyHamtaToAsrTokens.ts';
import type { PersianWordToken } from '../contracts/v1_2.ts';

function makeFrame(vocabSize: number, hotId: number): Float32Array {
  const frame = new Float32Array(vocabSize);
  frame.fill(-20);
  frame[hotId] = 0;
  return frame;
}

test('AC-02-003/004: verified ASR frames hand off to HAMTA with timingValid true', async () => {
  const vocabulary = ['<blk>', 'س', 'ل', 'ا', 'م', ' '];
  const frames = [
    makeFrame(6, 1),
    makeFrame(6, 2),
    makeFrame(6, 3),
    makeFrame(6, 4),
    makeFrame(6, 5),
  ];
  const evidence = buildCtcEvidenceFromVerifiedAsrFrames({
    logProbsPerFrame: frames,
    frameStrideSec: 0.04,
    blankId: 0,
    vocabulary,
    vocabKind: 'char',
    modelId: 'test-fastconformer',
    modelRevision: 'unit',
    runtime: 'BROWSER_ONNX',
  });
  assert.equal(evidence.provenance?.source, 'ASR_FRAME_LOGPROBS');
  assert.equal(canAutoHandoffAsrEvidenceToHamta(evidence), true);

  const engine = new HamtaAlignmentEngine();
  // CTC path must not require full PCM materialization (AC-02-005).
  const result = engine.submitAlignment({
    audioId: 'aud-1',
    audioSamples: new Float32Array(0),
    audioSampleCount: 8000,
    audioSha256: 'sha-test',
    sampleRateHz: 16_000,
    transcriptText: 'سلام',
    transcriptRevisionId: 'rev-1',
    transcriptLayer: 'VERBATIM',
    transcriptOrigin: 'SHAHAB_ASR',
    ctcEvidence: evidence,
  });

  assert.equal(result.backendMode, 'CTC_VITERBI_LOGPROBS');
  assert.ok(
    result.words.some((w) => w.status === 'ALIGNED' && w.acousticRange !== null),
    'expected at least one aligned word from CTC evidence',
  );
});

test('AC-02-003/004: ysLogProbs must never fabricate CTC frames', () => {
  assert.throws(
    () => rejectYsLogProbsAsCtcFrames({ ysLogProbs: [-0.1, -0.2, -0.3], tokenCount: 3 }),
    (err: unknown) =>
      err instanceof Error &&
      err.message.includes('ysLogProbs') &&
      (err as { code?: string }).code === 'YS_LOGPROBS_ARE_NOT_FRAME_EVIDENCE',
  );
});

test('AC-02-005: CTC alignment proceeds with empty PCM + audioSampleCount', async () => {
  const vocabulary = ['<blk>', 'س', 'ل', 'ا', 'م', ' '];
  const frames = [1, 2, 3, 4, 5, 1, 2, 3, 4, 5].map((hot) => makeFrame(6, hot));
  const evidence = buildCtcEvidenceFromVerifiedAsrFrames({
    logProbsPerFrame: frames,
    frameStrideSec: 0.04,
    blankId: 0,
    vocabulary,
    vocabKind: 'char',
    modelId: 'bounded-ctc',
    modelRevision: '1',
    runtime: 'BROWSER_ONNX',
    audioCoverageSec: frames.length * 0.04,
  });
  const engine = new HamtaAlignmentEngine();
  const result = engine.submitAlignment({
    audioId: 'aud-ctc-bound',
    audioSamples: new Float32Array(0),
    audioSampleCount: 16_000,
    audioSha256: 'sha-ctc',
    sampleRateHz: 16_000,
    transcriptText: 'سلام',
    transcriptRevisionId: 'rev-ctc',
    transcriptLayer: 'VERBATIM',
    transcriptOrigin: 'SHAHAB_ASR',
    ctcEvidence: evidence,
  });
  assert.equal(result.backendMode, 'CTC_VITERBI_LOGPROBS');
  assert.ok(result.words.length > 0);
  // Path acceptance: CTC ran without materializing audioSamples (empty buffer + count).
  assert.equal(result.sampleCount, 16_000);
});

test('AC-02-005: windowed VAD path works without full PCM buffer', () => {
  const sampleRate = 16_000;
  const total = sampleRate * 2;
  const store = new Float32Array(total);
  // Inject a mid burst of energy so VAD finds a region.
  for (let i = sampleRate; i < sampleRate + 4000; i++) {
    store[i] = Math.sin((2 * Math.PI * 220 * i) / sampleRate) * 0.4;
  }
  const engine = new HamtaAlignmentEngine();
  const result = engine.submitAlignment({
    audioId: 'aud-vad',
    audioSamples: new Float32Array(0),
    audioSampleCount: total,
    audioSha256: 'sha-vad',
    readAudioWindow: (start, count) => store.slice(start, start + count),
    sampleRateHz: sampleRate,
    transcriptText: 'سلام دنیا',
    transcriptRevisionId: 'rev-vad',
    transcriptLayer: 'VERBATIM',
    transcriptOrigin: 'SHAHAB_ASR',
  });
  assert.equal(result.backendMode === 'CTC_VITERBI_LOGPROBS', false);
  assert.ok(
    result.effectiveGranularity === 'SEGMENT_LEVEL' ||
      result.effectiveGranularity === 'TIMING_UNAVAILABLE' ||
      result.words.length > 0,
  );
  // Honest: without CTC, words must not claim forced-alignment timingValid via studio adapter path.
  assert.ok(result.words.every((w) => w.granularity !== 'WORD_LEVEL' || w.status !== 'ALIGNED' || w.acousticRange));
});

test('AC-02-003/004: wire serialize/rebuild preserves ASR_FRAME_LOGPROBS provenance', () => {
  const evidence = buildCtcEvidenceFromVerifiedAsrFrames({
    logProbsPerFrame: [
      Float32Array.from([-0.1, -2.3, -3.0]),
      Float32Array.from([-2.0, -0.2, -2.5]),
    ],
    frameStrideSec: 0.04,
    blankId: 2,
    vocabulary: ['ا', 'ب', '<blk>'],
    vocabKind: 'char',
    modelId: 'wire-model',
    modelRevision: '1',
    runtime: 'BROWSER_ONNX',
  });
  const wire = serializeCtcEvidenceForWire(evidence);
  assert.ok(wire);
  const rebuilt = rebuildCtcEvidenceFromWire(wire);
  assert.equal(rebuilt?.provenance?.source, 'ASR_FRAME_LOGPROBS');
  assert.equal(rebuilt?.logProbsPerFrame.length, 2);
  assert.equal(rebuilt?.modelId, 'wire-model');
});

test('AC-02-002/003: applyHamtaToAsrTokens passes verified evidence into workflow', async () => {
  const vocabulary = ['<blk>', 'س', 'ل', 'ا', 'م'];
  const evidence = buildCtcEvidenceFromVerifiedAsrFrames({
    logProbsPerFrame: [makeFrame(5, 1), makeFrame(5, 2), makeFrame(5, 3), makeFrame(5, 4)],
    frameStrideSec: 0.04,
    blankId: 0,
    vocabulary,
    vocabKind: 'char',
    modelId: 'browser-ctc',
    modelRevision: 't1',
    runtime: 'BROWSER_ONNX',
  });

  let sawEvidence = false;
  const tokens: PersianWordToken[] = [
    {
      id: 't1',
      trackId: 'tr1',
      speakerName: 'گوینده',
      originalText: 'سلام',
      normalizedText: 'سلام',
      displayText: 'سلام',
      range: { startFlicks: 0, endFlicks: 1 },
      confidence: 0,
      confidenceAvailable: false,
      timingValid: false,
      alignmentSource: 'ASR',
      alignmentGranularity: 'SEGMENT_LEVEL',
      alignmentPrecision: 'missing',
      alignmentStatus: 'UNALIGNED',
      alignmentProvenance: 'ASR_ONLY',
      rawPreserved: true,
    },
  ];

  const out = await applyHamtaToAsrTokens({
    audioId: 'a1',
    pcm: new Float32Array(0),
    audioSampleCount: 16000,
    audioSha256: 'x',
    sampleRateHz: 16000,
    shahabTokens: tokens,
    transcriptRevisionId: 'tr_raw_r1',
    ctcEvidence: evidence,
    workflow: {
      async alignTrackWithHamta(params) {
        sawEvidence = params.request.ctcEvidence?.provenance?.source === 'ASR_FRAME_LOGPROBS';
        return {
          ok: true,
          tokens: tokens.map((t) => ({
            ...t,
            timingValid: true,
            alignmentSource: 'ForcedAlignment',
            alignmentGranularity: 'WORD_LEVEL',
            alignmentPrecision: 'ctc_frame_aligned',
            alignmentStatus: 'ALIGNED',
            alignmentProvenance: 'HAMTA_CTC_VITERBI_LOGPROBS',
          })),
          result: {
            effectiveGranularity: 'WORD_LEVEL',
          } as never,
        };
      },
    },
  });

  assert.equal(sawEvidence, true);
  assert.equal(out.hamta.ok, true);
  assert.equal(out.hamta.status, 'COMPLETED');
  assert.equal(out.tokens[0]?.timingValid, true);
});
