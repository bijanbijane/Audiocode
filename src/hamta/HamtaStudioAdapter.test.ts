import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStudioTokensFromHamtaResult,
  mergeShahabAsrTokensWithHamta,
  reconcileUserEditedTokensPreservingAcousticTiming,
} from './HamtaStudioAdapter.ts';
import { HamtaAlignmentEngine } from './HamtaAlignmentEngine.ts';
import { isGenuineAcousticWordToken } from '../utils/exportProjection.ts';
import type { PersianWordToken } from '../contracts/v1_2.ts';

function buildSpeechPcm(sr = 16_000): Float32Array {
  const pcm = new Float32Array(sr * 2);
  for (let i = 1600; i < 28000; i++) {
    pcm[i] = 0.25 * Math.sin((2 * Math.PI * 220 * i) / sr);
  }
  return pcm;
}

test('HamtaStudioAdapter: segment-only fallback creates SegmentAnchored markers without fake word timing', () => {
  const engine = new HamtaAlignmentEngine();
  const res = engine.submitAlignment({
    audioId: 'studio-seg-test',
    audioSamples: buildSpeechPcm(),
    sampleRateHz: 16_000,
    transcriptText: 'سلام و وقت بخیر',
    transcriptRevisionId: 'r1',
    transcriptLayer: 'USER_CORRECTED',
  });

  const tokens = buildStudioTokensFromHamtaResult({
    hamtaResult: res,
    trackId: 't1',
    speakerName: 'گوینده',
  });
  assert.equal(tokens.length, 4);
  for (const t of tokens) {
    assert.equal(t.timingValid, false);
    assert.equal(t.alignmentSource, 'SegmentAnchored');
    assert.equal(t.alignmentGranularity, 'SEGMENT_LEVEL');
    assert.equal(isGenuineAcousticWordToken(t), false);
  }
  // All words in segment share identical segment span (no fake proportional word splitting)
  assert.equal(tokens[0].range.startFlicks, tokens[1].range.startFlicks);
  assert.equal(tokens[0].range.endFlicks, tokens[1].range.endFlicks);
});

test('HamtaStudioAdapter: mergeShahabAsrTokensWithHamta updates timing on CTC alignment while keeping IDs', () => {
  const engine = new HamtaAlignmentEngine();
  const vocab = new Map<string, number>([['س', 1], ['ل', 2], ['ا', 3], ['م', 4]]);
  const frames = [0, 1, 2, 3, 4, 0].map((id) => {
    const r = new Float32Array(5).fill(-8);
    r[id] = -0.05;
    return r;
  });
  const res = engine.submitAlignment({
    audioId: 'studio-merge-test',
    audioSamples: buildSpeechPcm(),
    sampleRateHz: 16_000,
    transcriptText: 'سلام',
    transcriptRevisionId: 'r_ctc',
    transcriptLayer: 'VERBATIM',
    ctcEvidence: {
      logProbsPerFrame: frames,
      frameStrideSec: 0.02,
      blankId: 0,
      charToVocabId: vocab,
      modelId: 'ctc-test',
      modelRevision: '1.0',
    },
  });

  const shahabTokens: PersianWordToken[] = [
    {
      id: 'shahab_tok_1',
      trackId: 't1',
      speakerName: 'گوینده',
      originalText: 'سلام',
      normalizedText: 'سلام',
      displayText: 'سلام',
      range: { startFlicks: 0, endFlicks: 0 },
      confidence: 0,
      timingValid: false,
      alignmentSource: 'ASR',
      alignmentGranularity: 'TIMING_UNAVAILABLE',
      alignmentPrecision: 'missing',
    },
  ];

  const merged = mergeShahabAsrTokensWithHamta({ shahabTokens, hamtaResult: res });
  assert.equal(merged[0].id, 'shahab_tok_1');
  assert.equal(merged[0].timingValid, true);
  assert.equal(merged[0].alignmentSource, 'ForcedAlignment');
  assert.equal(merged[0].alignmentPrecision, 'ctc_frame_aligned');
  assert.ok(merged[0].range.endFlicks > merged[0].range.startFlicks);
  assert.equal(isGenuineAcousticWordToken(merged[0]), true);
});

test('HamtaStudioAdapter: orthographic edit preserves valid timing; semantic edit invalidates it', () => {
  const baseToks: PersianWordToken[] = [
    {
      id: 'tok_a',
      trackId: 't1',
      speakerName: 'گوینده',
      originalText: 'كنيم',
      normalizedText: 'کنیم',
      displayText: 'كنيم',
      range: { startFlicks: 100_000, endFlicks: 500_000 },
      confidence: 0.9,
      timingValid: true,
      alignmentSource: 'ForcedAlignment',
      alignmentGranularity: 'WORD_LEVEL',
      alignmentPrecision: 'ctc_frame_aligned',
    },
    {
      id: 'tok_b',
      trackId: 't1',
      speakerName: 'گوینده',
      originalText: 'امروز',
      normalizedText: 'امروز',
      displayText: 'امروز',
      range: { startFlicks: 600_000, endFlicks: 900_000 },
      confidence: 0.9,
      timingValid: true,
      alignmentSource: 'ForcedAlignment',
      alignmentGranularity: 'WORD_LEVEL',
      alignmentPrecision: 'ctc_frame_aligned',
    },
  ];

  const reconciled = reconcileUserEditedTokensPreservingAcousticTiming({
    previousTokens: baseToks,
    updatedTokens: [
      { ...baseToks[0], displayText: 'کنیم' }, // pure Arabic Kaf/Yeh -> Persian polish
      { ...baseToks[1], displayText: 'فردا' }, // semantic lexical replacement
    ],
  });

  assert.deepEqual(reconciled.preservedOrthographicIds, ['tok_a']);
  assert.deepEqual(reconciled.invalidatedTokenIds, ['tok_b']);
  assert.equal(reconciled.tokens[0].timingValid, true);
  assert.equal(reconciled.tokens[1].timingValid, false);
  assert.equal(reconciled.tokens[1].alignmentProvenance, 'USER_EDITED_NEEDS_REALIGNMENT');
});
