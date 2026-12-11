import type { PersianWordToken } from '../contracts/v1_2';
import type { EditDecisionListSnapshot } from '../ai-engine/edit-decision/EditDecisionTypes';
import { flicksToSeconds } from '../engine/timebase';

export interface ApprovedCutInterval {
  readonly startFlicks: number;
  readonly endFlicks: number;
}

export interface EdlCutProposalLike {
  readonly status: string;
  readonly originalRange?: { readonly startFlicks: number; readonly endFlicks: number } | null;
  readonly proposedRange?: { readonly startFlicks: number; readonly endFlicks: number } | null;
}

/**
 * Extracts and normalizes all APPROVED EDL cut ranges into non-overlapping sorted intervals.
 */
export function extractApprovedCutsFromSnapshot(
  edlSnapshot: Pick<EditDecisionListSnapshot, 'proposals'> | { readonly proposals: readonly EdlCutProposalLike[] } | null | undefined,
): ApprovedCutInterval[] {
  if (!edlSnapshot?.proposals?.length) return [];
  const raw: ApprovedCutInterval[] = [];
  for (const proposal of edlSnapshot.proposals) {
    if (proposal.status !== 'APPROVED') continue;
    const rawStart = proposal.originalRange?.startFlicks ?? proposal.proposedRange?.startFlicks ?? 0;
    const rawEnd = proposal.originalRange?.endFlicks ?? proposal.proposedRange?.endFlicks ?? 0;
    const startFlicks = Math.max(0, Math.min(rawStart, rawEnd));
    const endFlicks = Math.max(0, Math.max(rawStart, rawEnd));
    if (endFlicks > startFlicks) {
      raw.push({ startFlicks, endFlicks });
    }
  }
  return mergeApprovedCutIntervals(raw);
}

/**
 * Sorts and merges overlapping or adjacent approved cut intervals so downstream time
 * projection never double-subtracts overlapping ranges.
 */
export function mergeApprovedCutIntervals(
  intervals: readonly ApprovedCutInterval[],
): ApprovedCutInterval[] {
  const valid = intervals
    .filter((item) => Number.isFinite(item.startFlicks) && Number.isFinite(item.endFlicks) && item.endFlicks > item.startFlicks)
    .map((item) => ({
      startFlicks: Math.max(0, item.startFlicks),
      endFlicks: Math.max(0, item.endFlicks),
    }))
    .sort((a, b) => a.startFlicks - b.startFlicks);

  if (valid.length === 0) return [];
  const merged: ApprovedCutInterval[] = [valid[0]];
  for (let i = 1; i < valid.length; i += 1) {
    const prev = merged[merged.length - 1];
    const curr = valid[i];
    if (curr.startFlicks <= prev.endFlicks) {
      merged[merged.length - 1] = {
        startFlicks: prev.startFlicks,
        endFlicks: Math.max(prev.endFlicks, curr.endFlicks),
      };
    } else {
      merged.push(curr);
    }
  }
  return merged;
}

/**
 * Maps a timeline Flick coordinate forward onto the post-cut compacted timeline.
 */
export function shiftFlicksForApprovedCuts(
  sourceFlicks: number,
  mergedCuts: readonly ApprovedCutInterval[],
): number {
  let shifted = Math.max(0, sourceFlicks);
  for (const cut of mergedCuts) {
    if (sourceFlicks >= cut.endFlicks) {
      shifted -= Math.max(0, cut.endFlicks - cut.startFlicks);
    } else if (sourceFlicks > cut.startFlicks) {
      shifted -= Math.max(0, sourceFlicks - cut.startFlicks);
    }
  }
  return Math.max(0, Math.round(shifted));
}

export interface ProjectedExportTranscript {
  readonly tokens: PersianWordToken[];
  readonly durationSec: number;
  readonly removedWordCount: number;
}

export interface ExportTimingAssessment {
  readonly hasTokens: boolean;
  readonly activeTokens: PersianWordToken[];
  readonly validTimestampTokens: PersianWordToken[];
  readonly invalidTimestampTokenIds: string[];
  readonly outOfBoundsTokenIds: string[];
  readonly hasInvalidTimestamps: boolean;
  readonly hasAcousticWordTiming: boolean;
  readonly isSegmentOnlyOrEstimated: boolean;
  readonly hasSegmentOrEstimatedTokens: boolean;
  readonly segmentOrEstimatedCount: number;
  readonly hasUnalignedWords: boolean;
  readonly canExportPraatWordTier: boolean;
  readonly canExportSubtitlesWithConfirmation: boolean;
  readonly requiresApproximateConfirmation: boolean;
  readonly blockingReasonsFa: string[];
  readonly blockingReasonsEn: string[];
  readonly warningMessagesFa: string[];
  readonly warningMessagesEn: string[];
}

export function isGenuineAcousticWordToken(tok: PersianWordToken): boolean {
  if (tok.timingValid === false) return false;
  if (
    tok.alignmentSource === 'Estimated' ||
    tok.alignmentSource === 'ESTIMATED_WORD' ||
    tok.alignmentSource === 'SegmentAnchored' ||
    tok.alignmentSource === 'SEGMENT' ||
    tok.alignmentSource === 'TIMING_UNAVAILABLE' ||
    // AC-07-001: AcousticSnap must never be treated as acoustic word timing.
    tok.alignmentSource === 'AcousticSnap'
  ) {
    return false;
  }
  if (
    tok.alignmentGranularity === 'SEGMENT_LEVEL' ||
    tok.alignmentGranularity === 'TIMING_UNAVAILABLE'
  ) {
    return false;
  }
  if (
    tok.alignmentPrecision === 'missing' ||
    tok.alignmentPrecision === 'segment_anchored' ||
    tok.alignmentPrecision === 'distributed_segment'
  ) {
    return false;
  }
  return tok.alignmentSource === 'ForcedAlignment' || tok.alignmentSource === 'ASR' || tok.alignmentSource === 'ASR_WORD';
}

export function assessTranscriptTokensForExport(
  tokens: readonly PersianWordToken[],
  durationSec?: number,
): ExportTimingAssessment {
  const activeTokens = tokens.filter((t) => !t.isCrosstalkSuppressed);
  const hasDurationLimit = typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > 0;
  const maxAllowedSec = hasDurationLimit ? durationSec! + 0.05 : Infinity;

  const validTimestampTokens: PersianWordToken[] = [];
  const invalidTimestampTokenIds: string[] = [];
  const outOfBoundsTokenIds: string[] = [];
  let acousticWordCount = 0;
  let segmentOrEstimatedCount = 0;
  let unalignedCount = 0;

  for (const tok of activeTokens) {
    const startFlicks = tok.range?.startFlicks;
    const endFlicks = tok.range?.endFlicks;
    const finiteCoords =
      Number.isFinite(startFlicks) &&
      Number.isFinite(endFlicks) &&
      startFlicks >= 0 &&
      endFlicks >= startFlicks;

    if (!finiteCoords) {
      invalidTimestampTokenIds.push(tok.id);
      continue;
    }

    const startSec = flicksToSeconds(startFlicks);
    const endSec = flicksToSeconds(endFlicks);
    if (startSec > maxAllowedSec || endSec > maxAllowedSec) {
      outOfBoundsTokenIds.push(tok.id);
      continue;
    }

    if (tok.alignmentGranularity === 'TIMING_UNAVAILABLE' || tok.alignmentPrecision === 'missing') {
      unalignedCount += 1;
      continue;
    }

    if (isGenuineAcousticWordToken(tok)) {
      if (endFlicks > startFlicks) {
        acousticWordCount += 1;
        validTimestampTokens.push(tok);
      } else {
        unalignedCount += 1;
      }
    } else {
      segmentOrEstimatedCount += 1;
      if (endFlicks > startFlicks) {
        validTimestampTokens.push(tok);
      } else {
        unalignedCount += 1;
      }
    }
  }

  const hasInvalidTimestamps = invalidTimestampTokenIds.length > 0 || outOfBoundsTokenIds.length > 0;
  const hasAcousticWordTiming = acousticWordCount > 0;
  const hasSegmentOrEstimatedTokens = segmentOrEstimatedCount > 0;
  const isSegmentOnlyOrEstimated = !hasAcousticWordTiming && hasSegmentOrEstimatedTokens;
  const hasUnalignedWords = unalignedCount > 0;
  const canExportPraatWordTier =
    activeTokens.length > 0 && hasAcousticWordTiming && !hasInvalidTimestamps;
  const canExportSubtitlesWithConfirmation =
    validTimestampTokens.length > 0 && !hasInvalidTimestamps;
  const requiresApproximateConfirmation =
    activeTokens.length > 0 && (hasSegmentOrEstimatedTokens || hasUnalignedWords);

  const blockingReasonsFa: string[] = [];
  const blockingReasonsEn: string[] = [];
  const warningMessagesFa: string[] = [];
  const warningMessagesEn: string[] = [];

  if (activeTokens.length === 0) {
    blockingReasonsFa.push('هیچ واژه فعالی برای خروجی وجود ندارد.');
    blockingReasonsEn.push('No active transcript tokens available for export.');
  }
  if (invalidTimestampTokenIds.length > 0) {
    blockingReasonsFa.push(
      `${invalidTimestampTokenIds.length} واژه دارای تایم‌کد نامعتبر (NaN/منفی/معکوس) است.`,
    );
    blockingReasonsEn.push(
      `${invalidTimestampTokenIds.length} token(s) contain invalid (NaN/negative/inverted) timestamps.`,
    );
  }
  if (outOfBoundsTokenIds.length > 0) {
    blockingReasonsFa.push(
      `${outOfBoundsTokenIds.length} واژه خارج از طول واقعی فایل صوتی قرار دارد.`,
    );
    blockingReasonsEn.push(
      `${outOfBoundsTokenIds.length} token(s) exceed audio duration bounds.`,
    );
  }
  if (!hasAcousticWordTiming && activeTokens.length > 0) {
    blockingReasonsFa.push(
      'خروجی Praat TextGrid نیازمند زمان‌بندی آکوستیک واژگانی است و از نشانگرهای تقریبی یا سطح قطعه ساخته نمی‌شود.',
    );
    blockingReasonsEn.push(
      'Praat TextGrid export requires acoustic word-level alignment and is blocked for segment-only or estimated markers.',
    );
  }
  if (isSegmentOnlyOrEstimated) {
    warningMessagesFa.push(
      'زمان‌بندی فعلی در سطح قطعه یا نشانگر ناوبری است و دقت واجی واژگانی (CTC) ندارد.',
    );
    warningMessagesEn.push(
      'Current timings are segment-anchored/navigation markers without phoneme-exact CTC word boundaries.',
    );
  } else if (hasSegmentOrEstimatedTokens && hasAcousticWordTiming) {
    warningMessagesFa.push(
      `${segmentOrEstimatedCount} واژه در سطح قطعه یا تقریبی است (بدون دقت واجی CTC)؛ خروجی زیرنویس نیازمند تأیید است و این واژگان از لایه واژگانی Praat TextGrid حذف می‌شوند.`,
    );
    warningMessagesEn.push(
      `${segmentOrEstimatedCount} token(s) have segment-anchored/approximate timing without phoneme-exact CTC boundaries; subtitles require confirmation and these tokens are omitted from the Praat word tier.`,
    );
  }
  if (hasUnalignedWords) {
    warningMessagesFa.push(
      `${unalignedCount} واژه بدون زمان‌بندی معتبر است (TIMING_UNAVAILABLE) و در فایل‌های زمان‌دار بااحتیاط حذف یا علامت‌گذاری می‌شود.`,
    );
    warningMessagesEn.push(
      `${unalignedCount} token(s) have TIMING_UNAVAILABLE and lack verified timestamps.`,
    );
  }

  return {
    hasTokens: activeTokens.length > 0,
    activeTokens,
    validTimestampTokens,
    invalidTimestampTokenIds,
    outOfBoundsTokenIds,
    hasInvalidTimestamps,
    hasAcousticWordTiming,
    isSegmentOnlyOrEstimated,
    hasSegmentOrEstimatedTokens,
    segmentOrEstimatedCount,
    hasUnalignedWords,
    canExportPraatWordTier,
    canExportSubtitlesWithConfirmation,
    requiresApproximateConfirmation,
    blockingReasonsFa,
    blockingReasonsEn,
    warningMessagesFa,
    warningMessagesEn,
  };
}

/**
 * Removes soft-deleted transcript tokens from export text deliverables.
 * Duration is preserved (soft-delete is silence, not a timeline ripple).
 */
export function excludeSoftDeletedTokensFromExport(
  projected: ProjectedExportTranscript,
  softDeletedTokenIds: readonly string[] | null | undefined,
): ProjectedExportTranscript {
  if (!softDeletedTokenIds || softDeletedTokenIds.length === 0) {
    return projected;
  }
  const deleted = new Set(softDeletedTokenIds);
  const tokens = projected.tokens.filter((tok) => !deleted.has(tok.id));
  const removedBySoftDelete = projected.tokens.length - tokens.length;
  if (removedBySoftDelete === 0) {
    return projected;
  }
  return {
    tokens,
    durationSec: projected.durationSec,
    removedWordCount: projected.removedWordCount + removedBySoftDelete,
  };
}

/**
 * Projects active transcript tokens and total duration across merged APPROVED cut intervals,
 * ensuring TXT, SRT, WebVTT, Praat TextGrid, and JSON summary deliverables remain synchronized.
 */
export function projectTokensAndDurationForApprovedCuts(
  tokens: readonly PersianWordToken[],
  totalDurationSec: number,
  approvedCuts: readonly ApprovedCutInterval[],
): ProjectedExportTranscript {
  const merged = mergeApprovedCutIntervals(approvedCuts);
  const removedFlicks = merged.reduce((acc, cut) => acc + Math.max(0, cut.endFlicks - cut.startFlicks), 0);
  const removedSec = flicksToSeconds(removedFlicks);
  const safeBaseDuration = Number.isFinite(totalDurationSec) && totalDurationSec > 0 ? totalDurationSec : 0;
  const projectedDurationSec = Math.max(0.1, Number((safeBaseDuration - removedSec).toFixed(4)));

  if (merged.length === 0) {
    return {
      tokens: [...tokens],
      durationSec: Math.max(0.1, safeBaseDuration),
      removedWordCount: 0,
    };
  }

  const projectedTokens: PersianWordToken[] = [];
  let removedWordCount = 0;

  for (const tok of tokens) {
    if (
      !Number.isFinite(tok.range?.startFlicks) ||
      !Number.isFinite(tok.range?.endFlicks) ||
      tok.range.startFlicks < 0 ||
      tok.range.endFlicks < tok.range.startFlicks
    ) {
      projectedTokens.push(tok);
      continue;
    }

    const start = Math.max(0, tok.range.startFlicks);
    const end = Math.max(start, tok.range.endFlicks);
    const tokLen = Math.max(1, end - start);

    // Measure overlap with merged approved cut intervals
    let overlapFlicks = 0;
    for (const cut of merged) {
      if (cut.endFlicks <= start) continue;
      if (cut.startFlicks >= end) break;
      overlapFlicks += Math.max(0, Math.min(end, cut.endFlicks) - Math.max(start, cut.startFlicks));
    }

    const midpoint = start + tokLen / 2;
    const midpointInsideCut = merged.some((cut) => midpoint >= cut.startFlicks && midpoint < cut.endFlicks);

    if (overlapFlicks >= tokLen * 0.5 || midpointInsideCut) {
      removedWordCount += 1;
      continue;
    }

    const newStart = shiftFlicksForApprovedCuts(start, merged);
    const newEnd = Math.max(newStart + 1, shiftFlicksForApprovedCuts(end, merged));

    projectedTokens.push({
      ...tok,
      range: {
        startFlicks: newStart,
        endFlicks: newEnd,
      },
    });
  }

  return {
    tokens: projectedTokens,
    durationSec: projectedDurationSec,
    removedWordCount,
  };
}

/**
 * Formats SHAHAB compact package footprint strictly from persisted artifact metrics
 * instead of hardcoding static numbers when telemetry has not yet been measured.
 */
export function formatShahabFootprintSummary(params: {
  impl?: Record<string, any> | null;
  compact?: Record<string, any> | null;
}): string {
  const { impl, compact } = params;
  const diskDisplay: unknown =
    impl?.compressionLab?.variantA?.uncompressedDisplay ??
    compact?.activeVariantOnDiskDisplay ??
    (typeof impl?.compressionLab?.variantA?.uncompressedMiB === 'number'
      ? `${impl.compressionLab.variantA.uncompressedMiB.toFixed(2)} MiB`
      : typeof compact?.activePackageOnDiskMiB === 'number'
        ? `${compact.activePackageOnDiskMiB.toFixed(2)} MiB`
        : null);

  const gzipDisplay: unknown =
    impl?.compressionLab?.variantD_gzip?.display ??
    compact?.gzipTransferDisplay ??
    (typeof impl?.compressionLab?.variantD_gzip?.gzipMiB === 'number'
      ? `${impl.compressionLab.variantD_gzip.gzipMiB.toFixed(2)} MiB`
      : typeof compact?.gzipTransferMiB === 'number'
        ? `${compact.gzipTransferMiB.toFixed(2)} MiB`
        : null);

  const cleanDisk = typeof diskDisplay === 'string' && diskDisplay.trim() ? diskDisplay.trim() : null;
  const cleanGzip = typeof gzipDisplay === 'string' && gzipDisplay.trim() ? gzipDisplay.trim() : null;

  if (cleanDisk && cleanGzip) {
    return `${cleanDisk} Disk · ${cleanGzip.replace(/\s*MiB$/i, '')} Gzip`;
  }
  if (cleanDisk) {
    return `${cleanDisk} Disk`;
  }
  if (cleanGzip) {
    return `${cleanGzip} Gzip`;
  }
  return 'NOT_MEASURED';
}
