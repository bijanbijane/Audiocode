import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregateTimestampGranularity,
  isFullyWordTimedResult,
} from './AsrTimestampGranularity';

test('AC-07-010: mixed chunks → MIXED not WORD; coverage explicit', () => {
  const agg = aggregateTimestampGranularity([
    { text: 'hello', words: [{ word: 'hello' }], timestampGranularity: 'WORD' },
    { text: 'world', words: [], timestampGranularity: 'SEGMENT' },
  ]);
  assert.equal(agg.timestampGranularity, 'MIXED');
  assert.equal(agg.wordTimingCoverage, 0.5);
  assert.equal(isFullyWordTimedResult(agg), false);
});

test('AC-07-010: all valid words → WORD', () => {
  const agg = aggregateTimestampGranularity([
    { text: 'a', words: [{ word: 'a' }] },
    { text: 'b', words: [{ word: 'b' }] },
  ]);
  assert.equal(agg.timestampGranularity, 'WORD');
  assert.equal(agg.wordTimingCoverage, 1);
  assert.equal(isFullyWordTimedResult(agg), true);
});

test('AC-07-010: no words → SEGMENT', () => {
  const agg = aggregateTimestampGranularity([
    { text: 'فقط سگمنت', words: [] },
    { text: '   ', words: [] },
  ]);
  assert.equal(agg.timestampGranularity, 'SEGMENT');
  assert.equal(agg.wordTimingCoverage, 0);
});

test('AC-07-010: empty → TIMING_UNAVAILABLE', () => {
  const agg = aggregateTimestampGranularity([{ text: '', words: [] }]);
  assert.equal(agg.timestampGranularity, 'TIMING_UNAVAILABLE');
});
