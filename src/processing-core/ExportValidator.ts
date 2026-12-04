import { SampleRate } from '../contracts/timebase.contract';
import { ExportValidationReport } from '../contracts/v1_2';

export type { ExportValidationReport };

export interface RenderManifest {
  readonly manifestId: string;
  readonly graphCacheKey: string;
  readonly projectRevision: number;
  readonly versions: {
    readonly projectSchemaVersion: number | string;
    readonly audioEngineVersion: string;
    readonly activeModelBundleVersion: string;
  };
  readonly sampleRate: SampleRate;
  readonly channelCount: number;
  readonly totalSamples: number;
  readonly durationSeconds: number;
  readonly truePeakDbfs: number;
  readonly integratedLufs: number | null;
  readonly sha256Hex?: string;
  readonly createdAtMs: number;
}

export class ExportValidator {
  public static validateRenderedPcm(
    renderedChannels: readonly Float32Array[],
    sampleRate: SampleRate,
    expectedDurationSeconds: number,
  ): ExportValidationReport {
    if (renderedChannels.length === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
      return {
        readable: false,
        structurallyValid: false,
        invalidSampleCount: 0,
        durationSeconds: 0,
        channelCount: renderedChannels.length,
        sampleRate: Number.isFinite(sampleRate) ? sampleRate : 0,
        bitDepth: 16,
        clippedSampleCount: 0,
        truePeakDbfs: -Infinity,
        integratedLufs: -120,
        headTailFadeValid: false,
        passed: false,
        fileSizeBytes: 0,
      };
    }

    const sampleCount = renderedChannels[0].length;
    let clippedSampleCount = 0;
    let invalidSampleCount = 0;
    let maxAbs = 0;
    let sumSq = 0;
    let totalCount = 0;

    for (const ch of renderedChannels) {
      for (let i = 0; i < ch.length; i++) {
        const s = ch[i];
        if (!Number.isFinite(s)) {
          invalidSampleCount += 1;
          continue;
        }
        const abs = Math.abs(s);
        if (abs > maxAbs) maxAbs = abs;
        if (abs > 1.0) clippedSampleCount += 1;
        sumSq += s * s;
        totalCount += 1;
      }
    }

    const durationSeconds = sampleCount / sampleRate;
    const truePeakDbfs = maxAbs > 0 ? 20 * Math.log10(maxAbs) : -120;
    const meanSq = totalCount > 0 ? sumSq / totalCount : 0;
    const integratedLufs = meanSq > 0 ? Number((-0.691 + 10 * Math.log10(meanSq)).toFixed(2)) : -120;
    const durationOk =
      !Number.isFinite(expectedDurationSeconds) ||
      expectedDurationSeconds <= 0 ||
      Math.abs(durationSeconds - expectedDurationSeconds) <= 0.05;

    return {
      readable: true,
      structurallyValid: invalidSampleCount === 0,
      invalidSampleCount,
      durationSeconds,
      channelCount: renderedChannels.length,
      sampleRate,
      bitDepth: 16,
      clippedSampleCount,
      truePeakDbfs: Number(truePeakDbfs.toFixed(2)),
      integratedLufs,
      headTailFadeValid: sampleCount > 0,
      passed: invalidSampleCount === 0 && clippedSampleCount === 0 && durationOk,
      fileSizeBytes: 44 + sampleCount * renderedChannels.length * 2,
    };
  }
}
