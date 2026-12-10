import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CANONICAL_TIMEBASE,
  roundTripSamplesThroughFlicks,
  type SampleRate,
} from './CanonicalTimebase.ts';

test('AC-02-011: sample↔flicks round-trip for standard rates', () => {
  for (const rate of CANONICAL_TIMEBASE.supportedRatesHz) {
    const samples = rate * 3; // 3 seconds
    const { flicks, samplesFloor } = roundTripSamplesThroughFlicks(samples, rate as SampleRate);
    assert.equal(samplesFloor, samples);
    assert.ok(flicks > 0);
  }
});
