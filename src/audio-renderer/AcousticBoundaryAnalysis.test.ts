import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeAcousticBoundary } from './AcousticBoundaryAnalysis';
import { AdaptiveBoundaryResolver } from './AdaptiveBoundaryResolver';

function makeSilentThenSpeech(): Float32Array {
  const pcm = new Float32Array(48_000);
  for (let i = 20_000; i < 22_000; i++) pcm[i] = 0.45;
  return pcm;
}

test('acoustic boundary analysis distinguishes silence and high-energy speech', () => {
  const pcm = makeSilentThenSpeech();
  const silence = analyzeAcousticBoundary({
    channels: [pcm],
    absoluteBoundarySample: 10_000,
    windowBoundarySample: 10_000,
    windowLength: 480,
    sampleRate: 48_000,
    alignmentPrecision: 'forced_aligned',
  });
  const speech = analyzeAcousticBoundary({
    channels: [pcm],
    absoluteBoundarySample: 21_000,
    windowBoundarySample: 21_000,
    windowLength: 480,
    sampleRate: 48_000,
    alignmentPrecision: 'model_timestamps',
  });
  assert.equal(silence.speechActivity, false);
  assert.equal(speech.speechActivity, true);
  assert.ok(speech.rmsDb > silence.rmsDb);
});

test('low-precision timestamps increase uncertainty and prevent unsupported GOOD', () => {
  const pcm = makeSilentThenSpeech();
  const resolver = new AdaptiveBoundaryResolver();
  const result = resolver.resolve({
    sourceAudioId: 'src-low-precision',
    sourceAudioHash: 'sha256:low-precision',
    sampleRate: 48_000,
    channels: [pcm],
    totalSamples: pcm.length,
    originalStartSample: 18_000,
    originalEndSample: 19_000,
    alignmentPrecision: 'distributed_segment',
  });
  assert.equal(result.quality, 'BEST_EFFORT');
  assert.ok(result.warnings.some((warning) => warning.includes('insufficient')));
  assert.ok(result.startEvidence.uncertaintySamples >= 48_000 * 0.09);
});

test('resolver rejects protected adjacent speech instead of silently clipping it', () => {
  const pcm = makeSilentThenSpeech();
  const resolver = new AdaptiveBoundaryResolver();
  const result = resolver.resolve({
    sourceAudioId: 'src-protected',
    sourceAudioHash: 'sha256:protected',
    sampleRate: 48_000,
    channels: [pcm],
    totalSamples: pcm.length,
    originalStartSample: 19_500,
    originalEndSample: 20_500,
    alignmentPrecision: 'forced_aligned',
    protectedIntervals: [{
      startSample: 20_000,
      endSample: 22_000,
      trackId: 'track-2',
      kind: 'WORD',
    }],
  });
  assert.equal(result.quality, 'FAILED');
  assert.equal(result.transitionMethod, 'FAILED');
  assert.equal(result.resolvedStartSample, 19_500);
  assert.equal(result.resolvedEndSample, 20_500);
});

test('resolver cache returns deterministic result and source invalidation works', () => {
  const pcm = makeSilentThenSpeech();
  const resolver = new AdaptiveBoundaryResolver();
  const first = resolver.resolve({
    sourceAudioId: 'src-cache',
    sourceAudioHash: 'sha256-cache',
    sampleRate: 48_000,
    channels: [pcm],
    totalSamples: pcm.length,
    originalStartSample: 10_000,
    originalEndSample: 11_000,
    alignmentPrecision: 'forced_aligned',
  });
  const second = resolver.resolve({
    sourceAudioId: 'src-cache',
    sourceAudioHash: 'sha256-cache',
    sampleRate: 48_000,
    channels: [pcm],
    totalSamples: pcm.length,
    originalStartSample: 10_000,
    originalEndSample: 11_000,
    alignmentPrecision: 'forced_aligned',
  });
  assert.equal(first.resolutionId, second.resolutionId);
  assert.equal(resolver.invalidateSource('sha256-cache'), 1);
});

test('invalid sample intervals and rates are rejected explicitly', () => {
  const resolver = new AdaptiveBoundaryResolver();
  assert.throws(
    () => resolver.resolve({
      sourceAudioId: 'src',
      sourceAudioHash: 'sha256',
      sampleRate: 48_000,
      channels: [new Float32Array(100)],
      totalSamples: 100,
      originalStartSample: 50,
      originalEndSample: 50,
    }),
    /INVALID_SAMPLE_INTERVAL/,
  );
  assert.throws(
    () =>
      resolver.resolve({
        sourceAudioId: 'src',
        sourceAudioHash: 'sha256',
        sampleRate: 1 as 48_000,
        channels: [new Float32Array(100)],
        totalSamples: 100,
        originalStartSample: 10,
        originalEndSample: 20,
      }),
    /INVALID_SAMPLE_RATE/,
  );
});
