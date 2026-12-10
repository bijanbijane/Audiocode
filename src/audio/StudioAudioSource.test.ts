import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SHORT_CLIP_MAX_SAMPLES,
  createWindowedBrokerAudioSource,
  openStudioAudioSourceForAsr,
} from './StudioAudioSource';

test('AC-08-003: long-form peak retained buffer tracks window not full duration', async () => {
  const totalSamples = SHORT_CLIP_MAX_SAMPLES * 3;
  const windowSize = 16_000; // 1s
  let fetches = 0;
  const source = createWindowedBrokerAudioSource({
    totalSamples,
    sampleRateHz: 16_000,
    readRemoteRange: async (start, count) => {
      fetches += 1;
      return new Float32Array(count).map((_, i) => ((start + i) % 97) / 97);
    },
  });
  assert.equal(source.isShortClipResident, false);
  assert.equal(source.tryGetResidentPcm(), null);
  await source.readRange(0, windowSize);
  await source.readRange(windowSize * 10, windowSize);
  await source.readRange(totalSamples - windowSize, windowSize);
  assert.equal(fetches, 3);
  assert.ok(source.peakRetainedSamples() <= windowSize);
  assert.ok(source.peakRetainedSamples() < totalSamples / 2);
  source.dispose();
});

test('AC-08-003: short clip may stay resident under ceiling', async () => {
  const pcm = new Float32Array(1000);
  const source = await openStudioAudioSourceForAsr({
    totalSamples: pcm.length,
    sampleRateHz: 16_000,
    maybeResidentPcm: pcm,
  });
  assert.equal(source.isShortClipResident, true);
  assert.equal(source.tryGetResidentPcm()?.length, 1000);
});

test('AC-08-003: over-ceiling without remote reader fails closed', async () => {
  await assert.rejects(
    openStudioAudioSourceForAsr({
      totalSamples: SHORT_CLIP_MAX_SAMPLES + 1,
      sampleRateHz: 16_000,
      maybeResidentPcm: new Float32Array(10),
    }),
    /BOUNDED_AUDIO_SOURCE_REQUIRES_READ_RANGE/,
  );
});
