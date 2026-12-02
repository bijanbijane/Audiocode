import type { SampleIndex, SampleRate } from '../contracts/timebase.contract';
import type { CrossfadeCurve } from './AudioRenderTypes';
import { AudioBoundaryProcessor } from './AudioBoundaryProcessor';
import {
  analyzeAcousticBoundary,
  type AlignmentPrecision,
  type BoundaryEvidence,
  type ProtectedSourceInterval,
} from './AcousticBoundaryAnalysis';

export type AdaptiveDeletionQuality = 'UNASSESSED' | 'GOOD' | 'BEST_EFFORT' | 'FAILED';
export type AdaptiveTransitionMethod =
  | 'DIRECT_SPLICE'
  | 'NO_CROSSFADE'
  | 'SHORT_CROSSFADE'
  | 'LONG_CROSSFADE'
  | 'ROOM_TONE'
  | 'FAILED';

export interface AdaptiveBoundaryResolution {
  readonly resolutionId: string;
  readonly sourceAudioId: string;
  readonly sourceAudioHash: string;
  readonly analysisRevision: string;
  readonly originalStartSample: SampleIndex;
  readonly originalEndSample: SampleIndex;
  readonly resolvedStartSample: SampleIndex;
  readonly resolvedEndSample: SampleIndex;
  readonly startEvidence: BoundaryEvidence;
  readonly endEvidence: BoundaryEvidence;
  readonly protectedIntervals: readonly ProtectedSourceInterval[];
  readonly transitionMethod: AdaptiveTransitionMethod;
  readonly crossfadeSamples: number;
  readonly crossfadeCurve: CrossfadeCurve | 'none';
  readonly quality: AdaptiveDeletionQuality;
  readonly warnings: readonly string[];
  readonly evidenceReferences: readonly string[];
  readonly assessmentRevision: number;
  readonly assessedAtMs: number;
}

export interface AdaptiveBoundaryResolverOptions {
  readonly sourceAudioId: string;
  readonly sourceAudioHash: string;
  readonly sampleRate: SampleRate;
  readonly channels: readonly Float32Array[];
  readonly totalSamples: number;
  readonly originalStartSample: SampleIndex;
  readonly originalEndSample: SampleIndex;
  readonly alignmentPrecision?: AlignmentPrecision;
  readonly protectedIntervals?: readonly ProtectedSourceInterval[];
  readonly maxAdjustmentSamples?: number;
  readonly maxCrossfadeSamples?: number;
  readonly nowMs?: number;
  readonly analysisRevision?: string;
}

function intervalOverlaps(
  startA: number,
  endA: number,
  startB: number,
  endB: number,
): boolean {
  return startA < endB && startB < endA;
}

export class AdaptiveBoundaryResolver {
  private readonly cache = new Map<string, AdaptiveBoundaryResolution>();

  public resolve(params: AdaptiveBoundaryResolverOptions): AdaptiveBoundaryResolution {
    if (
      !Number.isSafeInteger(params.originalStartSample) ||
      !Number.isSafeInteger(params.originalEndSample) ||
      params.originalStartSample < 0 ||
      params.originalEndSample <= params.originalStartSample ||
      params.originalEndSample > params.totalSamples
    ) {
      throw new RangeError('INVALID_SAMPLE_INTERVAL');
    }
    if (
      !Number.isSafeInteger(params.sampleRate) ||
      params.sampleRate < 8000 ||
      params.sampleRate > 192000
    ) {
      throw new RangeError('INVALID_SAMPLE_RATE');
    }

    const maxAdjustment = Math.max(
      0,
      Math.min(
        240,
        Number.isFinite(params.maxAdjustmentSamples)
          ? Math.trunc(params.maxAdjustmentSamples!)
          : Math.round(params.sampleRate * 0.005),
      ),
    );
    const maxCrossfade = Math.max(
      0,
      Math.min(
        4800,
        Number.isFinite(params.maxCrossfadeSamples)
          ? Math.trunc(params.maxCrossfadeSamples!)
          : Math.round(params.sampleRate * 0.015),
      ),
    );
    const cacheKey = [
      params.sourceAudioId,
      params.sourceAudioHash,
      params.analysisRevision ?? 'unversioned',
      params.originalStartSample,
      params.originalEndSample,
      params.maxAdjustmentSamples ?? 'default',
      params.maxCrossfadeSamples ?? 'default',
      params.alignmentPrecision ?? 'unknown',
      params.channels.length,
    ].join('|');
    const cached = this.cache.get(cacheKey);
    if (cached) return cached;

    const startWindowIndex = Math.min(params.channels[0]?.length ?? 0, maxAdjustment);
    const endLocalIndex = Math.min(
      params.channels[0]?.length ?? 0,
      maxAdjustment,
    );
    const leftWindow = params.channels.map((channel) =>
      channel.subarray(
        Math.max(0, params.originalStartSample - startWindowIndex),
        params.originalStartSample,
      ),
    );
    const rightWindow = params.channels.map((channel) =>
      channel.subarray(
        params.originalEndSample,
        Math.min(channel.length, params.originalEndSample + endLocalIndex),
      ),
    );

    const startEvidence = analyzeAcousticBoundary({
      channels: leftWindow,
      absoluteBoundarySample: params.originalStartSample,
      windowBoundarySample: leftWindow[0]?.length ?? 0,
      windowLength: leftWindow[0]?.length ?? 0,
      sampleRate: params.sampleRate,
      alignmentPrecision: params.alignmentPrecision,
      config: { windowSamples: maxAdjustment },
    });
    const endEvidence = analyzeAcousticBoundary({
      channels: rightWindow,
      absoluteBoundarySample: params.originalEndSample,
      windowBoundarySample: 0,
      windowLength: rightWindow[0]?.length ?? 0,
      sampleRate: params.sampleRate,
      alignmentPrecision: params.alignmentPrecision,
      config: { windowSamples: maxAdjustment },
    });

    const boundaryCheck = AudioBoundaryProcessor.evaluateAndRefineJunction({
      transitionIndex: 0,
      proposalId: 'word-deletion',
      sampleRate: params.sampleRate,
      originalLeftSample: params.originalStartSample,
      originalRightSample: params.originalEndSample,
      leftWindow,
      rightWindow,
      preserveTotalLength: true,
      maxAdjustmentSamples: maxAdjustment,
      maxLeftPullbackSamples: maxAdjustment,
      maxRightAdvanceSamples: maxAdjustment,
    });

    let resolvedStart = params.originalStartSample;
    let resolvedEnd = params.originalEndSample;
    if (
      boundaryCheck.adjustmentApplied &&
      boundaryCheck.adjustedLeftSample < boundaryCheck.originalLeftSample &&
      boundaryCheck.adjustedRightSample > boundaryCheck.originalRightSample &&
      boundaryCheck.adjustedLeftSample >= 0 &&
      boundaryCheck.adjustedRightSample <= params.totalSamples
    ) {
      resolvedStart = boundaryCheck.adjustedLeftSample;
      resolvedEnd = boundaryCheck.adjustedRightSample;
    }

    const protectedIntervals = params.protectedIntervals ?? [];
    const blocked = protectedIntervals.some((interval) =>
      intervalOverlaps(
        resolvedStart,
        resolvedEnd,
        interval.startSample,
        interval.endSample,
      ),
    );

    const warnings: string[] = [];
    if (blocked) {
      warnings.push('Protected adjacent speech overlaps the resolved deletion interval.');
    }
    if (
      params.alignmentPrecision !== 'forced_aligned' &&
      params.alignmentPrecision !== 'model_timestamps'
    ) {
      warnings.push('Word boundary precision is insufficient for an evidence-supported GOOD grade.');
    }
    if (startEvidence.speechActivity || endEvidence.speechActivity) {
      warnings.push('Boundary-adjacent speech activity is present; perceptual listening is not verified.');
    }

    let quality: AdaptiveDeletionQuality = 'UNASSESSED';
    let transitionMethod: AdaptiveTransitionMethod = 'NO_CROSSFADE';
    let crossfadeSamples = 0;
    let crossfadeCurve: CrossfadeCurve | 'none' = 'none';

    if (blocked) {
      quality = 'FAILED';
      transitionMethod = 'FAILED';
    } else if (
      boundaryCheck.qualityClass === 'UNSAFE'
    ) {
      quality = 'FAILED';
      transitionMethod = 'FAILED';
      warnings.push('Existing boundary processor classified the splice as UNSAFE.');
    } else {
      const cleanBoundary =
        boundaryCheck.discontinuityJump < 0.025 &&
        boundaryCheck.energyDeltaDb <= 8 &&
        boundaryCheck.qualityClass === 'CLEAN';
      if (cleanBoundary) {
        quality = 'BEST_EFFORT';
        warnings.push(
          'GOOD awaits independent technical and perceptual validation of the rendered boundary.',
        );
        transitionMethod = 'NO_CROSSFADE';
      } else {
        quality =
          params.alignmentPrecision === 'forced_aligned' ||
          params.alignmentPrecision === 'model_timestamps'
            ? 'BEST_EFFORT'
            : 'BEST_EFFORT';
        crossfadeSamples = Math.min(
          maxCrossfade,
          Math.max(
            64,
            Math.round(params.sampleRate * 0.003),
          ),
        );
        crossfadeCurve =
          boundaryCheck.slopeSignMatch &&
          boundaryCheck.discontinuityJump < 0.12
            ? 'smooth-cosine'
            : 'linear';
        transitionMethod =
          crossfadeSamples <= Math.round(params.sampleRate * 0.008)
            ? 'SHORT_CROSSFADE'
            : 'LONG_CROSSFADE';
      }
    }

    const evidenceReferences = [
      `boundary:start:${startEvidence.boundarySample}`,
      `boundary:end:${endEvidence.boundarySample}`,
      `protected:${protectedIntervals.length}`,
      `boundary-quality:${boundaryCheck.qualityClass}`,
    ];
    const nowMs = params.nowMs ?? Date.now();
    const analysisRevision =
      params.analysisRevision ??
      `ac_${params.sourceAudioHash}_${params.sampleRate}_${params.originalStartSample}_${params.originalEndSample}`;
    const resolutionId = `abr_${Math.abs(
      evidenceReferences.join('|').split('').reduce(
        (hash, char) => Math.imul(hash ^ char.charCodeAt(0), 16777619),
        2166136261,
      ),
    ).toString(16)}_${resolvedStart}_${resolvedEnd}`;
    const resolution: AdaptiveBoundaryResolution = Object.freeze({
      resolutionId,
      sourceAudioId: params.sourceAudioId,
      sourceAudioHash: params.sourceAudioHash,
      analysisRevision,
      originalStartSample: params.originalStartSample,
      originalEndSample: params.originalEndSample,
      resolvedStartSample: resolvedStart,
      resolvedEndSample: resolvedEnd,
      startEvidence: Object.freeze({ ...startEvidence, notes: Object.freeze([...startEvidence.notes]) }),
      endEvidence: Object.freeze({ ...endEvidence, notes: Object.freeze([...endEvidence.notes]) }),
      protectedIntervals: Object.freeze(protectedIntervals.map((interval) => Object.freeze({ ...interval }))),
      transitionMethod,
      crossfadeSamples,
      crossfadeCurve,
      quality,
      warnings: Object.freeze([...warnings]),
      evidenceReferences: Object.freeze([...evidenceReferences]),
      assessmentRevision: 1,
      assessedAtMs: nowMs,
    });
    this.cache.set(cacheKey, resolution);
    if (this.cache.size > 256) {
      const oldest = this.cache.keys().next().value;
      if (oldest) this.cache.delete(oldest);
    }
    return resolution;
  }

  public invalidateSource(sourceAudioHash: string): number {
    let removed = 0;
    for (const [key, resolution] of this.cache) {
      if (resolution.sourceAudioHash === sourceAudioHash) {
        this.cache.delete(key);
        removed++;
      }
    }
    return removed;
  }

  public clearCache(): void {
    this.cache.clear();
  }
}
