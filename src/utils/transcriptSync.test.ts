import test from 'node:test';
import assert from 'node:assert/strict';
import type { PersianWordToken } from '../contracts/v1_2';
import {
  findTrackAwareTokensInTimeRange,
  reconcileSelectedTokenIds,
  resolveSelectionAudioRange,
  resolvePlayheadTranscriptSync,
} from './transcriptSync';

function token(
  id: string,
  trackId: string,
  startFlicks: number,
  endFlicks: number,
  text = id,
): PersianWordToken {
  return {
    id,
    trackId,
    speakerName: trackId,
    originalText: text,
    normalizedText: text,
    displayText: text,
    range: { startFlicks, endFlicks },
    confidence: 0.95,
    alignmentSource: 'ForcedAlignment',
  };
}

test('selection reconciliation preserves stable IDs and removes stale references', () => {
  const tokens = [
    token('w1', 'track-a', 1_000, 2_000),
    token('w2', 'track-a', 2_000, 3_000),
  ];
  assert.deepEqual(
    [...reconcileSelectedTokenIds(['w1', 'stale', 'w1'], tokens)],
    ['w1'],
  );
});

test('track-aware reverse selection prevents coincident ranges on another speaker', () => {
  const tokens = [
    token('a1', 'track-a', 1_000, 2_000),
    token('b1', 'track-b', 1_000, 2_000),
  ];
  assert.deepEqual(
    findTrackAwareTokensInTimeRange(tokens, 1_000 / 705_600_000, 2_000 / 705_600_000, 'track-b')
      .map((token) => token.id),
    ['b1'],
  );
});

test('duplicate word text remains distinguishable by stable token ID', () => {
  const tokens = [
    token('w1', 'track-a', 1_000, 2_000, 'سلام'),
    token('w2', 'track-b', 3_000, 4_000, 'سلام'),
  ];
  assert.deepEqual(
    [...reconcileSelectedTokenIds(['w2'], tokens)],
    ['w2'],
  );
  assert.equal(resolveSelectionAudioRange(tokens, ['w2'])?.startFlicks, 3_000);
});

test('playhead synchronization distinguishes active words from silence', () => {
  const tokens = [
    token('w1', 'track-a', 1_000, 2_000),
    token('w2', 'track-a', 3_000, 4_000),
  ];
  const active = resolvePlayheadTranscriptSync(tokens, 1_500, 10);
  const silence = resolvePlayheadTranscriptSync(tokens, 2_500, 10);
  assert.equal(active.activeTokenIndex, 0);
  assert.equal(silence.activeTokenIndex, -1);
});
