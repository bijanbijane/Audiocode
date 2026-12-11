import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { FLICKS_PER_SECOND, type PersianWordToken } from '../contracts/v1_2';
import {
  assessTranscriptTokensForExport,
  excludeSoftDeletedTokensFromExport,
  extractApprovedCutsFromSnapshot,
  formatShahabFootprintSummary,
  mergeApprovedCutIntervals,
  projectTokensAndDurationForApprovedCuts,
  shiftFlicksForApprovedCuts,
} from './exportProjection';
import { exportTranscriptToSrt } from '../engine/persianAsrTranscriber';

function makeToken(id: string, text: string, startSec: number, endSec: number): PersianWordToken {
  return {
    id,
    trackId: 'track-1',
    speakerName: 'گوینده',
    originalText: text,
    normalizedText: text,
    displayText: text,
    range: {
      startFlicks: Math.round(startSec * FLICKS_PER_SECOND),
      endFlicks: Math.round(endSec * FLICKS_PER_SECOND),
    },
    confidence: 0.95,
    alignmentSource: 'ForcedAlignment',
  };
}

describe('utils/exportProjection', () => {
  it('merges overlapping and adjacent approved cut intervals deterministically', () => {
    const merged = mergeApprovedCutIntervals([
      { startFlicks: 3 * FLICKS_PER_SECOND, endFlicks: 5 * FLICKS_PER_SECOND },
      { startFlicks: 1 * FLICKS_PER_SECOND, endFlicks: 2.5 * FLICKS_PER_SECOND },
      { startFlicks: 2 * FLICKS_PER_SECOND, endFlicks: 3 * FLICKS_PER_SECOND },
    ]);
    assert.equal(merged.length, 1);
    assert.equal(merged[0].startFlicks, 1 * FLICKS_PER_SECOND);
    assert.equal(merged[0].endFlicks, 5 * FLICKS_PER_SECOND);
  });

  it('extracts only APPROVED EDL cuts and ignores PROPOSED/REJECTED proposals', () => {
    const cuts = extractApprovedCutsFromSnapshot({
      proposals: [
        {
          status: 'PROPOSED',
          originalRange: { startFlicks: 0, endFlicks: 1 * FLICKS_PER_SECOND },
          proposedRange: null,
        },
        {
          status: 'APPROVED',
          originalRange: { startFlicks: 2 * FLICKS_PER_SECOND, endFlicks: 4 * FLICKS_PER_SECOND },
          proposedRange: null,
        },
        {
          status: 'REJECTED',
          originalRange: { startFlicks: 5 * FLICKS_PER_SECOND, endFlicks: 6 * FLICKS_PER_SECOND },
          proposedRange: null,
        },
      ],
    });
    assert.equal(cuts.length, 1);
    assert.equal(cuts[0].startFlicks, 2 * FLICKS_PER_SECOND);
    assert.equal(cuts[0].endFlicks, 4 * FLICKS_PER_SECOND);
  });

  it('projects tokens and total duration accurately across approved cuts', () => {
    const tokens = [
      makeToken('t1', 'سلام', 0.5, 1.5),
      makeToken('t2', 'امم', 2.2, 3.6), // inside approved cut [2s, 4s)
      makeToken('t3', 'دنیا', 5.0, 6.0),
    ];

    const cuts = [{ startFlicks: 2 * FLICKS_PER_SECOND, endFlicks: 4 * FLICKS_PER_SECOND }];
    const projected = projectTokensAndDurationForApprovedCuts(tokens, 8.0, cuts);

    assert.equal(projected.removedWordCount, 1);
    assert.equal(projected.durationSec, 6.0);
    assert.deepEqual(
      projected.tokens.map((t) => t.displayText),
      ['سلام', 'دنیا'],
    );
    assert.equal(projected.tokens[0].range.startFlicks, Math.round(0.5 * FLICKS_PER_SECOND));
    // Token 3 at [5s, 6s) shifts earlier by 2s to [3s, 4s)
    assert.equal(projected.tokens[1].range.startFlicks, 3 * FLICKS_PER_SECOND);
    assert.equal(projected.tokens[1].range.endFlicks, 4 * FLICKS_PER_SECOND);
  });

  it('shifts Flick positions inside or after cuts cleanly without negative coordinates', () => {
    const cuts = [{ startFlicks: 2 * FLICKS_PER_SECOND, endFlicks: 5 * FLICKS_PER_SECOND }];
    assert.equal(shiftFlicksForApprovedCuts(1 * FLICKS_PER_SECOND, cuts), 1 * FLICKS_PER_SECOND);
    assert.equal(shiftFlicksForApprovedCuts(3 * FLICKS_PER_SECOND, cuts), 2 * FLICKS_PER_SECOND);
    assert.equal(shiftFlicksForApprovedCuts(7 * FLICKS_PER_SECOND, cuts), 4 * FLICKS_PER_SECOND);
  });

  it('formats SHAHAB package footprint honestly without hardcoded numeric fallbacks', () => {
    assert.equal(formatShahabFootprintSummary({ impl: null, compact: null }), 'NOT_MEASURED');
    assert.equal(
      formatShahabFootprintSummary({
        impl: {
          compressionLab: {
            variantA: { uncompressedDisplay: '98.40 MiB' },
            variantD_gzip: { display: '49.10 MiB' },
          },
        },
        compact: null,
      }),
      '98.40 MiB Disk · 49.10 Gzip',
    );
  });

  it('assessTranscriptTokensForExport blocks Praat TextGrid on Estimated/SegmentAnchored tokens and catches NaN/out-of-bounds', () => {
    const segToken: PersianWordToken = {
      ...makeToken('seg1', 'سلام', 0.2, 0.8),
      alignmentSource: 'SegmentAnchored',
      alignmentGranularity: 'SEGMENT_LEVEL',
      alignmentPrecision: 'segment_anchored',
      timingValid: false,
      confidenceAvailable: false,
      confidence: 0,
    };
    const segAssessment = assessTranscriptTokensForExport([segToken], 2.0);
    assert.equal(segAssessment.canExportPraatWordTier, false);
    assert.equal(segAssessment.canExportSubtitlesWithConfirmation, true);
    assert.equal(segAssessment.requiresApproximateConfirmation, true);

    const nanToken: PersianWordToken = {
      ...makeToken('bad1', 'خراب', 0.1, 0.5),
      range: { startFlicks: Number.NaN, endFlicks: 1000 },
    };
    const badAssessment = assessTranscriptTokensForExport([nanToken], 2.0);
    assert.equal(badAssessment.hasInvalidTimestamps, true);
    assert.equal(badAssessment.canExportPraatWordTier, false);
    assert.equal(badAssessment.canExportSubtitlesWithConfirmation, false);

    const oobToken = makeToken('oob1', 'دیر', 5.0, 6.0);
    const oobAssessment = assessTranscriptTokensForExport([oobToken], 3.0);
    assert.equal(oobAssessment.outOfBoundsTokenIds.includes('oob1'), true);
    assert.equal(oobAssessment.canExportPraatWordTier, false);
  });

  it('requires confirmation and preserves all tracks when SegmentAnchored track is mixed with ASR track', () => {
    const segToken: PersianWordToken = {
      ...makeToken('seg-mix-1', 'سلام', 0.2, 0.9),
      trackId: 'track-sara',
      speakerName: 'سارا',
      alignmentSource: 'SegmentAnchored',
      alignmentGranularity: 'SEGMENT_LEVEL',
      alignmentPrecision: 'segment_anchored',
      timingValid: false,
      confidenceAvailable: false,
      confidence: 0,
    };
    const asrToken: PersianWordToken = {
      ...makeToken('asr-mix-1', 'موافقم', 1.2, 1.8),
      trackId: 'track-arash',
      speakerName: 'آرش',
      alignmentSource: 'ASR',
    };

    const mixedAssessment = assessTranscriptTokensForExport([segToken, asrToken], 3.0);
    assert.equal(mixedAssessment.hasAcousticWordTiming, true);
    assert.equal(mixedAssessment.hasSegmentOrEstimatedTokens, true);
    assert.equal(mixedAssessment.segmentOrEstimatedCount, 1);
    assert.equal(mixedAssessment.isSegmentOnlyOrEstimated, false);
    assert.equal(mixedAssessment.requiresApproximateConfirmation, true);
    assert.equal(mixedAssessment.canExportSubtitlesWithConfirmation, true);
    assert.ok(mixedAssessment.warningMessagesFa.length > 0);

    assert.throws(
      () => exportTranscriptToSrt([segToken, asrToken]),
      /SUBTITLE_REQUIRES_TIMED_TOKENS_OR_EXPLICIT_CONFIRMATION/,
    );
    const confirmedSrt = exportTranscriptToSrt([segToken, asrToken], {
      allowApproximateSubtitles: true,
    });
    assert.ok(confirmedSrt.includes('سلام'));
    assert.ok(confirmedSrt.includes('موافقم'));
  });

  it('excludeSoftDeletedTokensFromExport omits marked words but keeps duration', () => {
    const tokens = [
      makeToken('t1', 'سلام', 0.5, 1.5),
      makeToken('t2', 'دنیا', 2.0, 3.0),
    ];
    const base = projectTokensAndDurationForApprovedCuts(tokens, 5.0, []);
    const filtered = excludeSoftDeletedTokensFromExport(base, ['t1']);
    assert.deepEqual(
      filtered.tokens.map((t) => t.id),
      ['t2'],
    );
    assert.equal(filtered.durationSec, base.durationSec);
    assert.equal(filtered.removedWordCount, base.removedWordCount + 1);
  });
});
