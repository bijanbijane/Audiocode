import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  advertisedWordTimestampSupport,
  WORD_ALIGNMENT_CAPABILITY,
} from './WordAlignmentCapability.ts';

test('AC-03-004: product does not advertise word timestamps without bundled weights', () => {
  assert.equal(WORD_ALIGNMENT_CAPABILITY.supportsWordTimestamps, false);
  assert.equal(WORD_ALIGNMENT_CAPABILITY.productionGranularity, 'SEGMENT_LEVEL');
  assert.equal(advertisedWordTimestampSupport(), false);
  assert.match(WORD_ALIGNMENT_CAPABILITY.onboardingMessageFa, /قطعه‌ای/);
});
