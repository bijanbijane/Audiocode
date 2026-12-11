import test from 'node:test';
import assert from 'node:assert/strict';
import type { PersianWordToken, Track } from '../../contracts/v1_2';
import { FLICKS_PER_SECOND } from '../../contracts/timebase.contract';
import { planPrecisionWordCut } from './PrecisionWordCutPlanner.ts';
import { applySyncSafeCut, projectTokensAfterCut } from '../timeline.ts';
import { secondsToFlicks } from '../timebase.ts';

function timedToken(
  id: string,
  text: string,
  startSec: number,
  endSec: number,
  extras: Partial<PersianWordToken> = {},
): PersianWordToken {
  return {
    id,
    trackId: 't1',
    speakerName: 'گوینده',
    originalText: text,
    normalizedText: text,
    displayText: text,
    range: {
      startFlicks: Math.round(startSec * FLICKS_PER_SECOND),
      endFlicks: Math.round(endSec * FLICKS_PER_SECOND),
    },
    confidence: 0.92,
    timingValid: true,
    alignmentSource: 'ForcedAlignment',
    alignmentGranularity: 'WORD_LEVEL',
    alignmentPrecision: 'ctc_frame_aligned',
    ...extras,
  };
}

test('precision planner refuses segment-only timing instead of fabricating a cut', () => {
  const tokens = [
    timedToken('w1', 'سلام', 0.5, 0.9, {
      timingValid: false,
      alignmentPrecision: 'segment_anchored',
      alignmentGranularity: 'SEGMENT_LEVEL',
      alignmentSource: 'SegmentAnchored',
    }),
    timedToken('w2', 'دنیا', 0.9, 1.3, {
      timingValid: false,
      alignmentPrecision: 'segment_anchored',
      alignmentGranularity: 'SEGMENT_LEVEL',
      alignmentSource: 'SegmentAnchored',
    }),
  ];
  const plan = planPrecisionWordCut({
    tokens,
    tokenId: 'w1',
    sampleRate: 16_000,
    totalSourceSamples: 32_000,
  });
  assert.equal(plan.status, 'REJECTED_INSUFFICIENT_TIMING');
  assert.equal(plan.refinedCutRange, null);
});

test('precision planner returns READY cut inside CTC-aligned word and protects neighbors', () => {
  const tokens = [
    timedToken('w1', 'پیش', 0.2, 0.45),
    timedToken('w2', 'سلام', 0.5, 0.9),
    timedToken('w3', 'بعد', 1.0, 1.3),
  ];
  const plan = planPrecisionWordCut({
    tokens,
    tokenId: 'w2',
    sampleRate: 16_000,
    totalSourceSamples: 32_000,
  });
  assert.equal(plan.status, 'READY');
  assert.ok(plan.refinedCutRange);
  assert.ok(plan.refinedCutRange!.startFlicks >= tokens[1].range.startFlicks);
  assert.ok(plan.refinedCutRange!.endFlicks <= tokens[1].range.endFlicks);
  assert.ok(plan.protectedNeighborIntervals.length >= 1);
});

test('PCM neighbor preservation: deleting middle word does not shrink neighbor source ranges', () => {
  const sampleRate = 16_000;
  const tokens = [
    timedToken('w1', 'یکی', 0.1, 0.4),
    timedToken('w2', 'دو', 0.45, 0.75),
    timedToken('w3', 'سه', 0.8, 1.1),
  ];
  const plan = planPrecisionWordCut({
    tokens,
    tokenId: 'w2',
    sampleRate,
    totalSourceSamples: sampleRate * 2,
  });
  assert.equal(plan.status, 'READY');
  const cutRange = plan.refinedCutRange!;

  const tracks: Track[] = [
    {
      id: 't1',
      name: 'track',
      speakerLabel: 'گوینده',
      syncGroupId: null,
      muted: false,
      solo: false,
      gainDb: 0,
      pan: 0,
      clips: [
        {
          id: 'c1',
          assetId: 'a1',
          trackId: 't1',
          kind: 'speech',
          timelineRange: { startFlicks: 0, endFlicks: secondsToFlicks(2) },
          sourceStartFlicks: 0,
          fadeInMs: 0,
          fadeOutMs: 0,
          gainDb: 0,
          muted: false,
        },
      ],
    },
  ];

  const nextTracks = applySyncSafeCut(tracks, 't1', cutRange, 'sync-locked-ripple-cut');
  const nextTokens = projectTokensAfterCut(
    tokens,
    tracks,
    't1',
    cutRange,
    'sync-locked-ripple-cut',
  );

  assert.ok(nextTracks[0].clips.length >= 1);
  assert.equal(nextTokens.some((token) => token.id === 'w2'), false);
  const left = nextTokens.find((token) => token.id === 'w1');
  const right = nextTokens.find((token) => token.id === 'w3');
  assert.ok(left);
  assert.ok(right);
  assert.equal(left!.range.startFlicks, tokens[0].range.startFlicks);
  assert.equal(left!.range.endFlicks, tokens[0].range.endFlicks);
  const cutDur = cutRange.endFlicks - cutRange.startFlicks;
  assert.equal(
    right!.range.endFlicks - right!.range.startFlicks,
    tokens[2].range.endFlicks - tokens[2].range.startFlicks,
  );
  assert.equal(right!.range.startFlicks, tokens[2].range.startFlicks - cutDur);
});

test('adjacent words without silence: cut stays inside target and leaves left neighbor intact', () => {
  const sampleRate = 16_000;
  const tokens = [
    timedToken('w1', 'کتاب', 0.2, 0.5),
    timedToken('w2', 'خانه', 0.5, 0.8),
    timedToken('w3', 'من', 0.8, 1.0),
  ];
  const plan = planPrecisionWordCut({
    tokens,
    tokenId: 'w2',
    sampleRate,
    totalSourceSamples: sampleRate * 2,
  });
  assert.equal(plan.status, 'READY');
  assert.ok(plan.refinedCutRange);
  assert.ok(plan.refinedCutRange!.startFlicks >= tokens[1].range.startFlicks);
  assert.ok(plan.refinedCutRange!.endFlicks <= tokens[1].range.endFlicks);

  const nextTokens = projectTokensAfterCut(
    tokens,
    [
      {
        id: 't1',
        name: 'track',
        speakerLabel: 'گوینده',
        syncGroupId: null,
        muted: false,
        solo: false,
        gainDb: 0,
        pan: 0,
        clips: [
          {
            id: 'c1',
            assetId: 'a1',
            trackId: 't1',
            kind: 'speech',
            timelineRange: { startFlicks: 0, endFlicks: secondsToFlicks(2) },
            sourceStartFlicks: 0,
            fadeInMs: 0,
            fadeOutMs: 0,
            gainDb: 0,
            muted: false,
          },
        ],
      },
    ],
    't1',
    plan.refinedCutRange!,
    'sync-locked-ripple-cut',
  );
  assert.equal(nextTokens.some((t) => t.id === 'w2'), false);
  const left = nextTokens.find((t) => t.id === 'w1');
  assert.ok(left);
  assert.equal(left!.range.startFlicks, tokens[0].range.startFlicks);
  assert.equal(left!.range.endFlicks, tokens[0].range.endFlicks);
});

test('first and last word deletes project remaining tokens without duration drift', () => {
  const sampleRate = 48_000;
  const tokens = [
    timedToken('w1', 'اول', 0.1, 0.35),
    timedToken('w2', 'وسط', 0.4, 0.7),
    timedToken('w3', 'آخر', 0.75, 1.05),
  ];

  const tracks: Track[] = [
    {
      id: 't1',
      name: 'track',
      speakerLabel: 'گوینده',
      syncGroupId: null,
      muted: false,
      solo: false,
      gainDb: 0,
      pan: 0,
      clips: [
        {
          id: 'c1',
          assetId: 'a1',
          trackId: 't1',
          kind: 'speech',
          timelineRange: { startFlicks: 0, endFlicks: secondsToFlicks(2) },
          sourceStartFlicks: 0,
          fadeInMs: 0,
          fadeOutMs: 0,
          gainDb: 0,
          muted: false,
        },
      ],
    },
  ];

  const firstPlan = planPrecisionWordCut({
    tokens,
    tokenId: 'w1',
    sampleRate,
    totalSourceSamples: sampleRate * 2,
  });
  assert.equal(firstPlan.status, 'READY');
  const afterFirst = projectTokensAfterCut(
    tokens,
    tracks,
    't1',
    firstPlan.refinedCutRange!,
    'sync-locked-ripple-cut',
  );
  assert.equal(afterFirst.some((t) => t.id === 'w1'), false);
  const mid = afterFirst.find((t) => t.id === 'w2');
  assert.ok(mid);
  assert.equal(
    mid!.range.endFlicks - mid!.range.startFlicks,
    tokens[1].range.endFlicks - tokens[1].range.startFlicks,
  );

  const lastPlan = planPrecisionWordCut({
    tokens,
    tokenId: 'w3',
    sampleRate,
    totalSourceSamples: sampleRate * 2,
  });
  assert.equal(lastPlan.status, 'READY');
  const afterLast = projectTokensAfterCut(
    tokens,
    tracks,
    't1',
    lastPlan.refinedCutRange!,
    'sync-locked-ripple-cut',
  );
  assert.equal(afterLast.some((t) => t.id === 'w3'), false);
  const mid2 = afterLast.find((t) => t.id === 'w2');
  assert.ok(mid2);
  assert.equal(mid2!.range.startFlicks, tokens[1].range.startFlicks);
  assert.equal(mid2!.range.endFlicks, tokens[1].range.endFlicks);
});

test('consecutive deletes: second cut uses projected tokens and preserves remaining duration', () => {
  const sampleRate = 16_000;
  let tokens = [
    timedToken('w1', 'یک', 0.1, 0.35),
    timedToken('w2', 'دو', 0.4, 0.65),
    timedToken('w3', 'سه', 0.7, 0.95),
    timedToken('w4', 'چهار', 1.0, 1.3),
  ];
  const tracks: Track[] = [
    {
      id: 't1',
      name: 'track',
      speakerLabel: 'گوینده',
      syncGroupId: null,
      muted: false,
      solo: false,
      gainDb: 0,
      pan: 0,
      clips: [
        {
          id: 'c1',
          assetId: 'a1',
          trackId: 't1',
          kind: 'speech',
          timelineRange: { startFlicks: 0, endFlicks: secondsToFlicks(2) },
          sourceStartFlicks: 0,
          fadeInMs: 0,
          fadeOutMs: 0,
          gainDb: 0,
          muted: false,
        },
      ],
    },
  ];

  const planA = planPrecisionWordCut({
    tokens,
    tokenId: 'w2',
    sampleRate,
    totalSourceSamples: sampleRate * 2,
  });
  assert.equal(planA.status, 'READY');
  tokens = [...projectTokensAfterCut(
    tokens,
    tracks,
    't1',
    planA.refinedCutRange!,
    'sync-locked-ripple-cut',
  )];
  assert.equal(tokens.some((t) => t.id === 'w2'), false);

  const planB = planPrecisionWordCut({
    tokens,
    tokenId: 'w3',
    sampleRate,
    totalSourceSamples: sampleRate * 2,
  });
  assert.equal(planB.status, 'READY');
  tokens = [...projectTokensAfterCut(
    tokens,
    tracks,
    't1',
    planB.refinedCutRange!,
    'sync-locked-ripple-cut',
  )];
  assert.equal(tokens.map((t) => t.id).join(','), 'w1,w4');
  const w1 = tokens.find((t) => t.id === 'w1')!;
  const w4 = tokens.find((t) => t.id === 'w4')!;
  assert.equal(w1.range.endFlicks - w1.range.startFlicks, Math.round(0.25 * FLICKS_PER_SECOND));
  assert.equal(w4.range.endFlicks - w4.range.startFlicks, Math.round(0.3 * FLICKS_PER_SECOND));
});

test('unsupported sample rate is rejected without inventing a cut', () => {
  const tokens = [timedToken('w1', 'سلام', 0.2, 0.5)];
  const plan = planPrecisionWordCut({
    tokens,
    tokenId: 'w1',
    sampleRate: 12_000 as never,
    totalSourceSamples: 24_000,
  });
  assert.equal(plan.status, 'REJECTED_UNSUPPORTED_SAMPLE_RATE');
  assert.equal(plan.refinedCutRange, null);
});

test('missing token and invalid flick range reject without inventing cuts', () => {
  const tokens = [timedToken('w1', 'سلام', 0.2, 0.5)];
  const missing = planPrecisionWordCut({
    tokens,
    tokenId: 'missing',
    sampleRate: 16_000,
    totalSourceSamples: 32_000,
  });
  assert.equal(missing.status, 'REJECTED_MISSING_TOKEN');

  const invalid = planPrecisionWordCut({
    tokens: [
      timedToken('w1', 'سلام', 0.5, 0.2),
    ],
    tokenId: 'w1',
    sampleRate: 16_000,
    totalSourceSamples: 32_000,
  });
  assert.equal(invalid.status, 'REJECTED_INVALID_RANGE');
  assert.equal(invalid.refinedCutRange, null);
});

test('44.1 kHz mono buffer plans a READY cut for CTC-timed middle word', () => {
  const sampleRate = 44_100;
  const tokens = [
    timedToken('w1', 'پیش', 0.2, 0.45),
    timedToken('w2', 'سلام', 0.5, 0.9),
    timedToken('w3', 'بعد', 1.0, 1.3),
  ];
  const plan = planPrecisionWordCut({
    tokens,
    tokenId: 'w2',
    sampleRate,
    totalSourceSamples: sampleRate * 2,
  });
  assert.equal(plan.status, 'READY');
  assert.ok(plan.refinedCutRange);
});

test('long token sequence: mid-file cut projects all downstream tokens without duration drift', () => {
  const sampleRate = 16_000;
  const tokens = Array.from({ length: 40 }, (_, index) => {
    const start = 0.05 + index * 0.35;
    return timedToken(`w${index}`, `کلمه${index}`, start, start + 0.25);
  });
  const tracks: Track[] = [
    {
      id: 't1',
      name: 'track',
      speakerLabel: 'گوینده',
      syncGroupId: null,
      muted: false,
      solo: false,
      gainDb: 0,
      pan: 0,
      clips: [
        {
          id: 'c1',
          assetId: 'a1',
          trackId: 't1',
          kind: 'speech',
          timelineRange: { startFlicks: 0, endFlicks: secondsToFlicks(20) },
          sourceStartFlicks: 0,
          fadeInMs: 0,
          fadeOutMs: 0,
          gainDb: 0,
          muted: false,
        },
      ],
    },
  ];
  const targetId = 'w20';
  const before = tokens.find((token) => token.id === targetId)!;
  const plan = planPrecisionWordCut({
    tokens,
    tokenId: targetId,
    sampleRate,
    totalSourceSamples: sampleRate * 20,
  });
  assert.equal(plan.status, 'READY');
  const after = projectTokensAfterCut(
    tokens,
    tracks,
    't1',
    plan.refinedCutRange!,
    'sync-locked-ripple-cut',
  );
  assert.equal(after.some((token) => token.id === targetId), false);
  assert.equal(after.length, tokens.length - 1);
  const cutDur = plan.refinedCutRange!.endFlicks - plan.refinedCutRange!.startFlicks;
  for (const token of after) {
    const original = tokens.find((candidate) => candidate.id === token.id)!;
    assert.equal(
      token.range.endFlicks - token.range.startFlicks,
      original.range.endFlicks - original.range.startFlicks,
    );
    if (original.range.startFlicks >= before.range.endFlicks) {
      assert.equal(token.range.startFlicks, original.range.startFlicks - cutDur);
    }
  }
});

test('history-style undo/redo restores pre-cut token ranges without drift', () => {
  const sampleRate = 16_000;
  const beforeTokens = [
    timedToken('w1', 'یک', 0.1, 0.35),
    timedToken('w2', 'دو', 0.4, 0.65),
    timedToken('w3', 'سه', 0.7, 0.95),
  ];
  const tracks: Track[] = [
    {
      id: 't1',
      name: 'track',
      speakerLabel: 'گوینده',
      syncGroupId: null,
      muted: false,
      solo: false,
      gainDb: 0,
      pan: 0,
      clips: [
        {
          id: 'c1',
          assetId: 'a1',
          trackId: 't1',
          kind: 'speech',
          timelineRange: { startFlicks: 0, endFlicks: secondsToFlicks(2) },
          sourceStartFlicks: 0,
          fadeInMs: 0,
          fadeOutMs: 0,
          gainDb: 0,
          muted: false,
        },
      ],
    },
  ];
  const plan = planPrecisionWordCut({
    tokens: beforeTokens,
    tokenId: 'w2',
    sampleRate,
    totalSourceSamples: sampleRate * 2,
  });
  assert.equal(plan.status, 'READY');
  const afterTokens = projectTokensAfterCut(
    beforeTokens,
    tracks,
    't1',
    plan.refinedCutRange!,
    'sync-locked-ripple-cut',
  );
  assert.equal(afterTokens.some((token) => token.id === 'w2'), false);

  // Undo: restore beforeTokens snapshot (App history stores projected afterTokens).
  const undone = beforeTokens.map((token) => ({ ...token, range: { ...token.range } }));
  assert.equal(undone.length, 3);
  assert.equal(undone[1].id, 'w2');
  assert.equal(undone[1].range.startFlicks, beforeTokens[1].range.startFlicks);
  assert.equal(undone[2].range.startFlicks, beforeTokens[2].range.startFlicks);

  // Redo: re-apply the same cut plan projection.
  const redone = projectTokensAfterCut(
    undone,
    tracks,
    't1',
    plan.refinedCutRange!,
    'sync-locked-ripple-cut',
  );
  assert.deepEqual(
    redone.map((token) => [token.id, token.range.startFlicks, token.range.endFlicks]),
    afterTokens.map((token) => [token.id, token.range.startFlicks, token.range.endFlicks]),
  );
});
