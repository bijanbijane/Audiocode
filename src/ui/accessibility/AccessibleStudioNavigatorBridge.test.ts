import test from 'node:test';
import assert from 'node:assert/strict';
import { AccessibleStudioNavigatorBridge } from './AccessibleStudioNavigatorBridge';
import { TimeMath } from '../../contracts/timebase.contract';
import type { PersianWordToken } from '../../contracts/v1_2';

function tok(partial: Partial<PersianWordToken> & Pick<PersianWordToken, 'id' | 'displayText'>): PersianWordToken {
  return {
    trackId: 'trk',
    speakerName: 'مهمان',
    originalText: partial.displayText,
    normalizedText: partial.displayText,
    range: {
      startFlicks: TimeMath.secondsToFlicks(0.1),
      endFlicks: TimeMath.secondsToFlicks(0.4),
    },
    confidence: 0.9,
    alignmentSource: 'ASR',
    timingValid: false,
    alignmentGranularity: 'SEGMENT_LEVEL',
    ...partial,
  };
}

test('AC-04-003: bridge consumes navigator and publishes enriched live announcement', () => {
  const bridge = new AccessibleStudioNavigatorBridge(0);
  const tokens = [
    tok({ id: '1', displayText: 'سلام' }),
    tok({
      id: '2',
      displayText: 'دنیا',
      range: {
        startFlicks: TimeMath.secondsToFlicks(0.5),
        endFlicks: TimeMath.secondsToFlicks(0.9),
      },
    }),
  ];
  const step = bridge.navigateWordStep(tokens, 1, 48000, 1_000);
  assert.ok(step, 'consumer must produce an announcement');
  assert.ok(step.message.includes('سلام'));
  assert.ok(step.message.includes('گوینده'));
  assert.ok(step.message.includes('بخشی') || step.message.includes('ناموجود') || step.message.includes('از'));
  assert.equal(step.tokenIndex, 0);
  assert.equal(bridge.getNavigator().getCurrentTokenCursor(), 0);
});

test('AC-04-003: identical announcements within interval are suppressed', () => {
  const bridge = new AccessibleStudioNavigatorBridge(1_000);
  const tokens = [tok({ id: '1', displayText: 'تنها' })];
  const first = bridge.navigateWordStep(tokens, 1, 48000, 10);
  assert.ok(first);
  const second = bridge.navigateWordStep(tokens, 1, 48000, 20);
  assert.equal(second, null);
});
