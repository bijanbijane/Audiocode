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
