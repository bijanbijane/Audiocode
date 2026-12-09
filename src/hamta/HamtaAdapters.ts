/**
 * HAMTA Adapters — Bridging SHAHAB ASR outputs, AudioTiming contracts, and external alignment
 * representations into canonical HAMTA contracts without breaking engine boundaries.
 */

import type { PersianForcedAlignmentOutput, AlignedTranscriptToken } from '../audio-timing/PersianAlignmentContract';
import {
  asSourceSamplePosition,
  type SourceSamplePosition,
} from '../audio-timing/SamplePosition';
import { sourceSampleToDisplaySec } from '../audio-timing/TimeConversion';
import type { PersianWordToken } from '../contracts/v1_2';
import {
  type AlignedWord,
  type AlignmentRequestInput,
  type AlignmentResult,
  type CtcLogProbEvidence,
  type TransducerEmissionEvidence,
  type TransducerEmissionToken,
} from './HamtaAlignmentEngine';

export interface ShahabAsrSegmentLike {
  readonly text: string;
  readonly startSec?: number;
  readonly endSec?: number;
  readonly tokens?: readonly {
    readonly token?: string;
    readonly text?: string;
    readonly startSec?: number;
    readonly endSec?: number;
    readonly emissionFrame?: number;
    readonly confidence?: number;
  }[];
}

/**
 * Builds an explicit HAMTA `AlignmentRequestInput` from SHAHAB ASR output without coupling
 * HAMTA internals to any specific ASR runtime.
 */
export function buildHamtaRequestFromShahabTranscript(params: {
  readonly audioId: string;
  readonly audioSamples: Float32Array;
  readonly sampleRateHz: number;
  readonly originalSampleRateHz?: number;
  readonly sourceOffsetSample?: number;
  readonly transcriptText: string;
  readonly transcriptRevisionId: string;
  readonly shahabTokens?: readonly PersianWordToken[];
  readonly shahabSegments?: readonly ShahabAsrSegmentLike[];
  readonly ctcEvidence?: CtcLogProbEvidence;
  readonly modelId?: string;
  readonly modelRevision?: string;
  readonly frameStrideSec?: number;
}): AlignmentRequestInput {
  const frameStrideSec =
    typeof params.frameStrideSec === 'number' && params.frameStrideSec > 0
      ? params.frameStrideSec
      : 0.04;

  let transducerEvidence: TransducerEmissionEvidence | undefined;
  if (!params.ctcEvidence && params.shahabSegments && params.shahabSegments.length > 0) {
    const emissionTokens: TransducerEmissionToken[] = [];
    for (const seg of params.shahabSegments) {
      if (!seg.tokens) continue;
      for (const t of seg.tokens) {
        const label = t.token ?? t.text ?? '';
        if (!label) continue;
        const frame =
          typeof t.emissionFrame === 'number' && Number.isFinite(t.emissionFrame)
            ? Math.max(0, Math.round(t.emissionFrame))
            : typeof t.startSec === 'number' && Number.isFinite(t.startSec)
              ? Math.max(0, Math.round(t.startSec / frameStrideSec))
              : null;
        if (frame !== null) {
          emissionTokens.push({
            token: label,
            emissionFrame: frame,
            confidence: t.confidence,
          });
        }
      }
    }
    if (emissionTokens.length > 0) {
      transducerEvidence = {
        tokens: emissionTokens,
        frameStrideSec,
        modelId: params.modelId ?? 'ramin-mahmoodi/persian-zipformer-asr',
        modelRevision: params.modelRevision ?? 'unknown',
        delayNote: 'Derived from SHAHAB transducer token emission timestamps (TOKEN_LEVEL).',
      };
    }
  }

  return {
    audioId: params.audioId,
    audioSamples: params.audioSamples,
    sampleRateHz: params.sampleRateHz,
    originalSampleRateHz: params.originalSampleRateHz,
    sourceOffsetSample: params.sourceOffsetSample,
    transcriptText: params.transcriptText,
    transcriptRevisionId: params.transcriptRevisionId,
    transcriptLayer: 'VERBATIM',
    // AC-02-004: this adapter is Shahab→HAMTA only; provider is explicit SHAHAB_SERVER.
    transcriptOrigin: 'SHAHAB_ASR',
    asrRuntimeProvider: 'SHAHAB_SERVER',
    asrModelId: params.modelId,
    asrModelVersion: params.modelRevision,
    ctcEvidence: params.ctcEvidence,
    transducerEvidence,
    activeAsrModelId: params.modelId,
    activeAsrModelRevision: params.modelRevision,
  };
}

/**
 * Converts a canonical `AlignmentResult` from HAMTA into the `PersianForcedAlignmentOutput`
 * contract used by `src/audio-timing/`.
 */
export function adaptHamtaResultToAudioTimingContract(
  result: AlignmentResult,
): PersianForcedAlignmentOutput {
  const tokens: AlignedTranscriptToken[] = [];
  let alignedCount = 0;
  let unalignedCount = 0;
  let ambiguousCount = 0;

  for (const w of result.words) {
    const aligned = w.status === 'ALIGNED' && w.acousticRange !== null;
    const rangeForSource = w.sourceRange ?? w.acousticRange;
    const sourceRate = rangeForSource?.sampleRateHz ?? result.resamplingLineage.originalSampleRateHz;
    const startPos: SourceSamplePosition | null =
      aligned && rangeForSource ? asSourceSamplePosition(rangeForSource.startSample) : null;
    const endPos: SourceSamplePosition | null =
      aligned && rangeForSource ? asSourceSamplePosition(rangeForSource.endSample) : null;

    if (aligned) alignedCount += 1;
    else if (w.status === 'AMBIGUOUS') ambiguousCount += 1;
    else unalignedCount += 1;

    tokens.push({
      tokenId: w.wordId,
      originalToken: w.originalSurface,
      alignmentNormalizedText: w.normalizedForm,
      displayNormalizedText: w.normalizedForm,
      sourceStartSample: startPos,
      sourceEndSample: endPos,
      derivedStartSec: startPos !== null ? sourceSampleToDisplaySec(startPos, sourceRate) : null,
      derivedEndSec: endPos !== null ? sourceSampleToDisplaySec(endPos, sourceRate) : null,
      sampleRate: sourceRate,
      alignmentState:
        w.status === 'ALIGNED'
          ? 'ALIGNED'
          : w.status === 'AMBIGUOUS'
            ? 'AMBIGUOUS'
            : w.status === 'ALIGNMENT_FAILED'
              ? 'FAILED'
              : 'UNALIGNED',
      alignmentMethod:
        aligned && result.backendMode === 'CTC_VITERBI_LOGPROBS'
          ? 'CTC_VITERBI_FORCED_ALIGNMENT'
          : aligned && result.backendMode === 'TRANSDUCER_TOKEN_EMISSION_LATTICE'
            ? 'ASR_TOKEN_TIMESTAMP'
            : 'NONE',
      modelId: aligned ? result.modelId : null,
      modelVersion: aligned ? result.modelRevision : null,
      acousticScore: aligned ? w.rawModelScore : null,
      evidenceProvenance: w.timingReliabilityReason,
      warnings: w.warnings,
    });
  }

  return {
    tokens,
    alignedCount,
    approximateCount: 0,
    unalignedCount,
    ambiguousCount,
  };
}

/**
 * Extracts timed word intervals `(word, startSec, endSec)` solely from genuinely aligned words.
 */
export function extractTimedWordsFromHamtaResult(
  result: AlignmentResult,
): { readonly wordId: string; readonly word: string; readonly startSec: number; readonly endSec: number; readonly rawScore: number | null }[] {
  const out: {
    readonly wordId: string;
    readonly word: string;
    readonly startSec: number;
    readonly endSec: number;
    readonly rawScore: number | null;
  }[] = [];

  for (const w of result.words as readonly AlignedWord[]) {
    if (
      (w.status === 'ALIGNED' || w.granularity === 'WORD_LEVEL' || w.granularity === 'TOKEN_LEVEL') &&
      w.acousticRange &&
      w.acousticRange.endSec > w.acousticRange.startSec
    ) {
      out.push({
        wordId: w.wordId,
        word: w.originalSurface,
        startSec: w.acousticRange.startSec,
        endSec: w.acousticRange.endSec,
        rawScore: w.rawModelScore,
      });
    }
  }
  return out;
}
