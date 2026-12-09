import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  runAntiMaterializationProbe,
  STUDIO_AUDIO_MATERIALIZATION_POLICY,
} from './StudioAudioMaterializationPolicy.ts';

test('AC-02-005: anti-materialization probe never residents full long track', () => {
  // 2 hours @ 48k would be ~345e6 samples — we only simulate the count.
  const totalSamples = 48_000 * 60 * 120;
  const storeMisses: number[] = [];
  const probe = runAntiMaterializationProbe({
    totalSamples,
    windowSamples: 48_000, // 1s windows
    readWindow: (start, count) => {
      storeMisses.push(count);
      // Allocate only the window, never the full track.
      return new Float32Array(count);
    },
  });
  assert.equal(STUDIO_AUDIO_MATERIALIZATION_POLICY.hamtaCtcWithoutFullPcmSupported, true);
  assert.equal(probe.fullTrackFloat32Allocations, 0);
  assert.ok(probe.maxResidentSamplesObserved <= 48_000);
  assert.ok(storeMisses.every((n) => n <= 48_000));
});
