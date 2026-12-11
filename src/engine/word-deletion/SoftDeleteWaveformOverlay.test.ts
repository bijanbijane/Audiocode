import test from 'node:test';
import assert from 'node:assert/strict';
import type { PersianWordToken } from '../../contracts/v1_2';
import { FLICKS_PER_SECOND } from '../../contracts/timebase.contract';
import { buildSoftDeleteWaveformOverlays } from './SoftDeleteWaveformOverlay';

const FPS = FLICKS_PER_SECOND;

function token(
  id: string,
  trackId: string,
  startSec: number,
  endSec: number,
): PersianWordToken {
  return {
    id,
    trackId,
    speakerName: 'گوینده',
    originalText: id,
    normalizedText: id,
    displayText: id,
    range: {
      startFlicks: Math.round(startSec * FPS),
      endFlicks: Math.round(endSec * FPS),
    },
    confidence: 0.95,
    alignmentSource: 'ForcedAlignment',
  };
}

test('empty deleted ids yields no overlays', () => {
  const tokens = [token('w1', 't1', 1, 1.5)];
  assert.deepEqual(
    buildSoftDeleteWaveformOverlays({ tokens, deletedWordTokenIds: [] }),
    [],
  );
});

test('builds overlays only for deleted token ids with valid ranges', () => {
  const tokens = [
    token('w1', 't1', 1, 1.5),
    token('w2', 't1', 1.5, 2),
    token('w3', 't2', 0.5, 0.9),
    {
      ...token('w4', 't1', 3, 3),
      range: { startFlicks: Math.round(3 * FPS), endFlicks: Math.round(3 * FPS) },
    },
  ];
  const overlays = buildSoftDeleteWaveformOverlays({
    tokens,
    deletedWordTokenIds: ['w1', 'w3', 'w4', 'missing'],
  });
  assert.equal(overlays.length, 2);
  assert.deepEqual(overlays[0], {
    tokenId: 'w1',
    trackId: 't1',
    startSec: 1,
    endSec: 1.5,
  });
  assert.deepEqual(overlays[1], {
    tokenId: 'w3',
    trackId: 't2',
    startSec: 0.5,
    endSec: 0.9,
  });
});

test('soft-delete overlays stay independent of track EDL (text-only markers)', () => {
  const tokens = [token('keep', 't1', 0, 1), token('gone', 't1', 2, 2.4)];
  const overlays = buildSoftDeleteWaveformOverlays({
    tokens,
    deletedWordTokenIds: ['gone'],
  });
  assert.equal(overlays.length, 1);
  assert.equal(overlays[0]!.tokenId, 'gone');
  assert.ok(overlays[0]!.endSec - overlays[0]!.startSec > 0);
});
