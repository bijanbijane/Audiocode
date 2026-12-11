/**
 * CORE ASR ENGINE — BATCH & LONG-FORM TRANSCRIPTION ENGINE (MILESTONES CORE-02 & CORE-05)
 *
 * Implements:
 * - End-to-end FFmpeg ingestion + canonical 16kHz mono PCM16 conversion
 * - Energy-valley boundary-aware segmentation for long recordings
 * - Context overlap & phrase deduplication at stitched joins
 * - Sample-accurate offset timestamps back to recording start
 * - Bounded retry + explicit PARTIAL_WITH_FAILURES tracking (zero silent data loss)
 */

import crypto from 'node:crypto';
import { ingestAudioBufferToCanonical16kMono } from './CoreAudioIngestion';
import {
  CORE_SAMPLE_RATE,
  CoreAcousticCtcEngine,
  probeRuntimeBackendAvailability,
} from './CoreAcousticCtcEngine';
import { buildAllNormalizationProfiles, detectTextLanguageTag } from './CoreNormalizationAndLanguage';
import type {
  CoreTranscriptionResult,
  CoreTranscriptionSegment,
  DetectedLanguageTag,
  LongFormConfig,
} from './CoreAsrContracts';

export const DEFAULT_LONG_FORM_CONFIG: LongFormConfig = {
  maxSegmentDurationSec: 20.0,
  contextOverlapSec: 1.5,
  minSilenceValleyMs: 120,
  maxRetriesPerSegment: 2,
};

/**
 * Finds the lowest-energy silence valley near target split sample to avoid cutting mid-phoneme.
 */
export function findBestBoundaryValleySample(
  pcm16k: Float32Array,
  targetSample: number,
  searchRadiusSamples = CORE_SAMPLE_RATE * 2,
): number {
  const safeTarget = Number.isFinite(targetSample)
    ? Math.max(0, Math.min(pcm16k.length, Math.round(targetSample)))
    : Math.floor(pcm16k.length / 2);
  const safeRadius =
    Number.isFinite(searchRadiusSamples) && searchRadiusSamples >= 0
      ? Math.round(searchRadiusSamples)
      : CORE_SAMPLE_RATE * 2;
  const win = 320; // 20ms
  const lo = Math.max(win, safeTarget - safeRadius);
  const hi = Math.min(pcm16k.length - win, safeTarget + safeRadius);
  if (hi <= lo) return safeTarget;

  let bestSample = safeTarget;
  let bestEnergy = Infinity;

  for (let pos = lo; pos <= hi; pos += 160) {
    let e = 0;
    for (let i = pos; i < pos + win && i < pcm16k.length; i++) {
      const s = Number.isFinite(pcm16k[i]) ? pcm16k[i] : 0;
      e += s * s;
    }
    if (e < bestEnergy) {
      bestEnergy = e;
      bestSample = pos + Math.floor(win / 2);
    }
  }
  return bestSample;
}

/** Persian-aware overlap key: folds Arabic Yeh/Kaf to Persian forms and strips ZWNJ/punct. */
export function normalizeWordForOverlapMatch(word: string): string {
  return word
    .trim()
    .replace(/\u064A/g, '\u06CC') // ي -> ی
    .replace(/\u0649/g, '\u06CC') // ى -> ی
    .replace(/\u0643/g, '\u06A9') // ك -> ک
    .replace(/[\u200c\s.,،؛؟!?:«»"'()[\]-]+/g, '')
    .toLowerCase();
}

function wordsOverlapMatch(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const na = normalizeWordForOverlapMatch(a[i]);
    const nb = normalizeWordForOverlapMatch(b[i]);
    if (!na || na !== nb) return false;
  }
  return true;
}

/**
 * Deduplicates trailing/leading overlapping word tokens across stitched overlap windows.
 * Supports arbitrary overlap lengths (1 / 4 / 6 / 7+) with Persian ي/ی ك/ک normalization.
 * Returns reconciled stitchedSegments whose rawModelOutput matches the non-overlapping text
 * so that stitchedRawText === join of reconciled OK segment texts.
 */
export function stitchSegmentsWithOverlapDeduplication(
  segments: CoreTranscriptionSegment[],
): { stitchedRawText: string; stitchedSegments: CoreTranscriptionSegment[] } {
  if (segments.length === 0) {
    return { stitchedRawText: '', stitchedSegments: segments };
  }

  const stitchedWords: string[] = [];
  const stitchedSegments: CoreTranscriptionSegment[] = [];
  let priorOkEmitted = false;

  for (const seg of segments) {
    if (seg.status !== 'OK') {
      stitchedSegments.push(seg);
      continue;
    }

    const textWords = seg.rawModelOutput.trim().split(/\s+/).filter(Boolean);
    let matchedOverlap = 0;

    if (priorOkEmitted && textWords.length > 0 && stitchedWords.length > 0) {
      const maxK = Math.min(stitchedWords.length, textWords.length);
      for (let k = maxK; k >= 1; k--) {
        const tail = stitchedWords.slice(stitchedWords.length - k);
        const head = textWords.slice(0, k);
        if (wordsOverlapMatch(tail, head)) {
          matchedOverlap = k;
          break;
        }
      }
    }

    const reconciledWords = textWords.slice(matchedOverlap);
    stitchedWords.push(...reconciledWords);

    const sourceWordTimings = Array.isArray(seg.words) ? seg.words : [];
    let reconciledTimings = sourceWordTimings;
    if (sourceWordTimings.length > 0 && matchedOverlap > 0) {
      // Prefer dropping by word-text match count when counts align with text tokens;
      // otherwise drop the same prefix count when timing array length matches text words.
      if (sourceWordTimings.length === textWords.length) {
        reconciledTimings = sourceWordTimings.slice(matchedOverlap);
      } else if (sourceWordTimings.length > matchedOverlap) {
        reconciledTimings = sourceWordTimings.slice(matchedOverlap);
      }
    }

    const reconciledText = reconciledWords.join(' ').trim();
    stitchedSegments.push({
      ...seg,
      rawModelOutput: reconciledText,
      words: reconciledTimings,
    });
    priorOkEmitted = true;
  }

  const okReconciledTexts = stitchedSegments
    .filter((s) => s.status === 'OK')
    .map((s) => s.rawModelOutput.trim())
    .filter((t) => t.length > 0);
  const stitchedRawText = okReconciledTexts.join(' ').trim();

  return {
    stitchedRawText,
    stitchedSegments,
  };
}

export class CoreBatchAndLongFormEngine {
  constructor(private readonly ctcEngine: CoreAcousticCtcEngine = new CoreAcousticCtcEngine()) {}

  public transcribeLongFormPcm(params: {
    pcm16k: Float32Array;
    filename?: string;
    languageHint?: DetectedLanguageTag | 'auto';
    config?: Partial<LongFormConfig>;
    warnings?: string[];
    audioSha256?: string;
  }): CoreTranscriptionResult {
    const t0 = performance.now();
    const cfg: LongFormConfig = { ...DEFAULT_LONG_FORM_CONFIG, ...params.config };
    const { pcm16k, languageHint = 'auto', warnings = [] } = params;
    const sha256 =
      params.audioSha256 ??
      crypto
        .createHash('sha256')
        .update(Buffer.from(pcm16k.buffer, pcm16k.byteOffset, pcm16k.byteLength))
        .digest('hex');

    const maxSegmentDurationSec =
      Number.isFinite(cfg.maxSegmentDurationSec) && cfg.maxSegmentDurationSec >= 2.0
        ? cfg.maxSegmentDurationSec
        : DEFAULT_LONG_FORM_CONFIG.maxSegmentDurationSec;
    const contextOverlapSec =
      Number.isFinite(cfg.contextOverlapSec) && cfg.contextOverlapSec >= 0
        ? Math.min(maxSegmentDurationSec * 0.5, cfg.contextOverlapSec)
        : DEFAULT_LONG_FORM_CONFIG.contextOverlapSec;
    const maxRetriesPerSegment =
      Number.isFinite(cfg.maxRetriesPerSegment) && cfg.maxRetriesPerSegment >= 0
        ? Math.min(10, Math.floor(cfg.maxRetriesPerSegment))
        : DEFAULT_LONG_FORM_CONFIG.maxRetriesPerSegment;

    const maxSegSamples = Math.max(CORE_SAMPLE_RATE * 2, Math.round(maxSegmentDurationSec * CORE_SAMPLE_RATE));
    const overlapSamples = Math.max(0, Math.round(contextOverlapSec * CORE_SAMPLE_RATE));

    // Plan segments anchored cleanly on acoustic energy valleys
    const plannedRanges: Array<{ startSample: number; endSample: number }> = [];
    if (pcm16k.length <= maxSegSamples) {
      plannedRanges.push({ startSample: 0, endSample: pcm16k.length });
    } else {
      let cursor = 0;
      while (cursor < pcm16k.length) {
        const nominalEnd = Math.min(pcm16k.length, cursor + maxSegSamples);
        const endSample =
          nominalEnd >= pcm16k.length - CORE_SAMPLE_RATE
            ? pcm16k.length
            : findBestBoundaryValleySample(pcm16k, nominalEnd, Math.round(CORE_SAMPLE_RATE * 1.2));
        plannedRanges.push({ startSample: cursor, endSample });
        if (endSample >= pcm16k.length) break;
        cursor = Math.max(cursor + CORE_SAMPLE_RATE, endSample - overlapSamples);
      }
    }

    const segments: CoreTranscriptionSegment[] = [];
    const failedSegmentRanges: CoreTranscriptionResult['failedSegmentRanges'] = [];
    let peakRssMb = process.memoryUsage().rss / (1024 * 1024);

    for (let idx = 0; idx < plannedRanges.length; idx++) {
      const range = plannedRanges[idx];
      const slice = pcm16k.subarray(range.startSample, range.endSample);

      let retries = 0;
      let seg: CoreTranscriptionSegment | null = null;
      let lastErr: string | null = null;

      while (retries <= maxRetriesPerSegment) {
        try {
          if (cfg.simulateFailureOnSegmentIndex === idx) {
            throw new Error(`INJECTED_SEGMENT_FAILURE_ON_INDEX_${idx}`);
          }
          seg = this.ctcEngine.decodePcmSegment({
            pcm16k: slice,
            segmentIndex: idx,
            segmentOffsetSamples: range.startSample,
            languageHint,
          });
          seg = { ...seg, retryCount: retries };
          break;
        } catch (err) {
          lastErr = err instanceof Error ? err.message : String(err);
          const retryable =
            /TRANSIENT|RESOURCE|MEMORY|TEMPORARY|WARMUP|TIMEOUT|ECONN|EAGAIN/i.test(lastErr);
          if (!retryable) break;
          retries++;
        }
      }

      if (!seg) {
        const startSec = Number((range.startSample / CORE_SAMPLE_RATE).toFixed(3));
        const endSec = Number((range.endSample / CORE_SAMPLE_RATE).toFixed(3));
        const failedSeg: CoreTranscriptionSegment = {
          segmentId: `seg_${idx}`,
          segmentIndex: idx,
          startSec,
          endSec,
          startSample: range.startSample,
          endSample: range.endSample,
          language: 'unknown',
          languageConfidence: null,
          rawModelOutput: '',
          normalizedByProfile: buildAllNormalizationProfiles(''),
          words: [],
          timestampGranularity: 'SEGMENT',
          confidenceStatus: 'UNAVAILABLE_UNCALIBRATED',
          calibratedConfidence: null,
          acousticFrameCount: 0,
          backendUsed: 'LOCAL_CPU_ACOUSTIC_CTC_ADAPTER',
          retryCount: retries,
          status: 'FAILED',
          failureReason: lastErr ?? 'SEGMENT_DECODE_FAILED',
        };
        segments.push(failedSeg);
        failedSegmentRanges.push({
          segmentIndex: idx,
          startSec,
          endSec,
          reason: failedSeg.failureReason ?? 'UNKNOWN',
        });
      } else {
        segments.push(seg);
      }

      const curRssMb = process.memoryUsage().rss / (1024 * 1024);
      if (curRssMb > peakRssMb) peakRssMb = curRssMb;
    }

    const { stitchedRawText, stitchedSegments } = stitchSegmentsWithOverlapDeduplication(segments);
    const langInfo = detectTextLanguageTag(stitchedRawText);
    const normalizedByProfile = buildAllNormalizationProfiles(stitchedRawText);

    const processingTimeMs = Number((performance.now() - t0).toFixed(2));
    const durationSec = Number((pcm16k.length / CORE_SAMPLE_RATE).toFixed(4));
    const realTimeFactor = durationSec > 0 ? Number(((processingTimeMs / 1000) / durationSec).toFixed(4)) : 0;

    const okCount = stitchedSegments.filter((s) => s.status === 'OK').length;
    const status: CoreTranscriptionResult['status'] =
      failedSegmentRanges.length === 0
        ? 'COMPLETED'
        : okCount > 0
          ? 'PARTIAL_WITH_FAILURES'
          : 'FAILED';

    return {
      jobId: `asr_core_${crypto.randomBytes(5).toString('hex')}`,
      status,
      backendUsed: 'LOCAL_CPU_ACOUSTIC_CTC_ADAPTER',
      backendAvailabilitySnapshot: probeRuntimeBackendAvailability(),
      modelVersionId: this.ctcEngine.getModelVersionId(),
      durationSec,
      processingTimeMs,
      realTimeFactor,
      peakRssMb: Number(peakRssMb.toFixed(2)),
      dominantLanguage: langInfo.language,
      rawModelOutput: stitchedRawText,
      normalizedByProfile,
      confidenceStatus: 'UNAVAILABLE_UNCALIBRATED',
      calibratedConfidence: null,
      timestampGranularity: stitchedSegments.some((s) => s.words.length > 0) ? 'WORD' : 'SEGMENT',
      segments: stitchedSegments,
      failedSegmentRanges,
      ingestWarnings: warnings,
      audioSha256: sha256,
    };
  }

  public transcribeAudioBytes(params: {
    filename: string;
    rawBytes: Buffer;
    rawPcm16Hint?: boolean;
    languageHint?: DetectedLanguageTag | 'auto';
    longFormConfig?: Partial<LongFormConfig>;
  }): CoreTranscriptionResult {
    const ingested = ingestAudioBufferToCanonical16kMono({
      filename: params.filename,
      rawBytes: params.rawBytes,
      rawPcm16Hint: params.rawPcm16Hint,
    });

    return this.transcribeLongFormPcm({
      pcm16k: ingested.canonicalFloat32,
      filename: ingested.sourceFilename,
      languageHint: params.languageHint,
      config: params.longFormConfig,
      warnings: ingested.warnings,
      audioSha256: ingested.audioSha256,
    });
  }
}
