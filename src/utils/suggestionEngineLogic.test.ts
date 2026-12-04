import assert from 'node:assert/strict';
import test from 'node:test';
import type { SmartRecommendation } from '../contracts/v1_2';
import {
  buildSuggestionEditPlan,
  computeDeduplicatedDurationSec,
  type AnalyzedSuggestionItem,
} from './suggestionEngineLogic';

function makeAnalyzedItem(
  id: string,
  startSec: number,
  endSec: number,
  recommendedMode: SmartRecommendation['recommendedMode'],
): AnalyzedSuggestionItem {
  const range = {
    startFlicks: Math.round(startSec * 10_000_000),
    endFlicks: Math.round(endSec * 10_000_000),
  };
  return {
    recommendation: {
      id,
      trackId: 'track-1',
      kind: 'standalone-filler',
      recommendedMode,
      range,
      relatedText: 'filler',
      reasonFa: 'test',
      confidence: 1,
      sourceTier: 'Group-B-Persian-ASR',
      status: 'Pending',
      boundary: {
        rawRange: range,
        snappedRange: range,
        rmsValleyShiftMs: 0,
        zeroCrossingAdjusted: false,
        microCrossfadeMs: 0,
        pitchPlateauDetected: false,
        trailingEzafeRisk: false,
        reasonFa: 'test',
      },
    },
    category: 'filler',
    lifecycle: 'approved',
    startSec,
    endSec,
    durationSec: endSec - startSec,
    isRangeValid: true,
    duplicateOfId: null,
    conflictingIds: [],
    overlapKind: 'none',
    contextBefore: '',
    contextInside: '',
    contextAfter: '',
  };
}

test('deduplicates overlaps and counts only ripple-cut removal time', () => {
  assert.equal(
    computeDeduplicatedDurationSec([
      { startSec: 1, endSec: 2.5 },
      { startSec: 2, endSec: 3.5 },
      { startSec: 5, endSec: 6 },
    ]),
    3.5,
  );

  const items = [
    makeAnalyzedItem('ripple-a', 1, 3, 'sync-locked-ripple-cut'),
    makeAnalyzedItem('ripple-b', 2, 4, 'sync-locked-ripple-cut'),
    makeAnalyzedItem('in-place', 5, 8, 'in-place-room-tone-suppression'),
  ];
  const plan = buildSuggestionEditPlan(items, new Set(items.map((item) => item.recommendation.id)));

  assert.equal(plan.totalRemovalSec, 3);
});
