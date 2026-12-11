import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeIndependentPauses,
  classifyAlignedWordDuration,
  detectAcousticSpeechRegions,
  validateCtcEvidenceDurationConsistency,
} from './HamtaAlignmentEngine.ts';
import { BENCHMARK_TOLERANCES_MS } from './HamtaEvaluationHarness.ts';

test('validateCtcEvidenceDurationConsistency flags large CTC/PCM duration mismatch', () => {
  const ok = validateCtcEvidenceDurationConsistency({
    frameCount: 100,
    frameStrideSec: 0.02,
    sampleCount: 32_000,
    sampleRateHz: 16_000,
  });
  assert.equal(ok, null);

  const bad = validateCtcEvidenceDurationConsistency({
    frameCount: 100,
    frameStrideSec: 0.02,
    sampleCount: 160_000,
    sampleRateHz: 16_000,
  });
  assert.ok(bad);
  assert.match(bad!, /CTC_PCM_DURATION_MISMATCH/);
});

test('classifyAlignedWordDuration tags elongated and rapid words from acoustic duration', () => {
  const elongated = classifyAlignedWordDuration({
    normalizedForm: 'سلام',
    durationMs: 900,
  });
  assert.equal(elongated.durationClass, 'ELONGATED');
  assert.equal(elongated.warning, 'DURATION_ELONGATED');

  const rapid = classifyAlignedWordDuration({
    normalizedForm: 'و',
    durationMs: 30,
  });
  assert.equal(rapid.durationClass, 'RAPID');
});

test('analyzeIndependentPauses classifies gaps between VAD speech regions', () => {
  const sr = 16_000;
  const pcm = new Float32Array(sr * 3);
  for (let i = Math.round(0.2 * sr); i < Math.round(0.8 * sr); i++) {
    pcm[i] = 0.3 * Math.sin((2 * Math.PI * 180 * i) / sr);
  }
  for (let i = Math.round(1.6 * sr); i < Math.round(2.2 * sr); i++) {
    pcm[i] = 0.3 * Math.sin((2 * Math.PI * 190 * i) / sr);
  }
  const regions = detectAcousticSpeechRegions(pcm, sr);
  assert.ok(regions.length >= 1);
  const pauses = analyzeIndependentPauses({
    speechRegions: regions,
    sampleCount: pcm.length,
    sampleRateHz: sr,
  });
  assert.ok(pauses.length >= 1);
  assert.ok(pauses.some((pause) => pause.kind === 'EDGE_SILENCE' || pause.kind === 'LONG_PAUSE' || pause.kind === 'SENTENCE_BOUNDARY_CANDIDATE' || pause.kind === 'SHORT_PAUSE'));
});

test('benchmark tolerances include ±10ms primary ladder rung', () => {
  assert.deepEqual([...BENCHMARK_TOLERANCES_MS], [10, 20, 25, 50, 100, 150]);
});
