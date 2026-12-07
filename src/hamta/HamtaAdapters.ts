/**
 * @file src/hamta/HamtaAdapters.ts
 * @description Canonical HAMTA Adapter Layer unifying existing algorithmic alignment backends
 * (`PersianCtcForcedAligner`, `WhisperCrossAttentionDtwAligner`, `SpeakerTurnBoundaryWordAligner`,
 * and `runPersianForcedAlignmentContract`) under HAMTA orchestration contracts.
 *
 * Strictly pure isomorphic TypeScript — zero ONNX Runtime, zero SHAHAB ASR worker lifecycle,
 * and zero model weight loading dependencies.
 */

import {
  HamtaAlignmentEngine,
  type AlignmentResult,
  type AlignmentTranscriptLayer,
  type AlignmentTranscriptOrigin,
  type CtcLogProbEvidence,
  type ModelWordTimestampEvidence,
  type TransducerEmissionEvidence,
} from './HamtaAlignmentEngine.ts';
import { PersianTextNormalizer, type TimedPersianToken } from '../ai-engine/PersianTextNormalizer.ts';
import {
  WhisperCrossAttentionDtwAligner,
  type WhisperTokenWithLogProb,
} from '../ai-engine/asr/WhisperCrossAttentionDtwAligner.ts';
import {
  SpeakerTurnBoundaryWordAligner,
  type AlignedSpeakerTurn,
  type SpeakerAttributedToken,
} from '../ai-engine/asr/SpeakerTurnBoundaryWordAligner.ts';
import { type SpeakerTimelineSegment } from '../ai-engine/MultiSpeakerDiarizationAndCrosstalkEngine.ts';
import {
  runPersianForcedAlignmentContract,
  type PersianForcedAlignmentOutput,
} from '../audio-timing/PersianAlignmentContract.ts';

/**
 * Executes CTC Viterbi forced alignment through HAMTA's canonical engine orchestrator
 * for any transcript origin (`SHAHAB_ASR`, `USER_CORRECTED`, or `INDEPENDENT_SCRIPT`).
 */
export function runHamtaCtcAdapter(params: {
  readonly engine?: HamtaAlignmentEngine;
  readonly audioId: string;
  readonly audioSamples: Float32Array;
  readonly sampleRateHz: number;
  readonly originalSampleRateHz?: number;
  readonly sourceOffsetSample?: number;
  readonly transcriptText: string;
  readonly transcriptRevisionId: string;
  readonly transcriptLayer: AlignmentTranscriptLayer;
  readonly transcriptOrigin: AlignmentTranscriptOrigin;
  readonly shahabTranscriptJobId?: string | null;
  readonly ctcEvidence: CtcLogProbEvidence;
  readonly allowCache?: boolean;
  readonly abortSignal?: AbortSignal;
}): AlignmentResult {
  const engine = params.engine ?? new HamtaAlignmentEngine();
  return engine.submitAlignment({
    audioId: params.audioId,
    audioSamples: params.audioSamples,
    sampleRateHz: params.sampleRateHz,
    originalSampleRateHz: params.originalSampleRateHz,
    sourceOffsetSample: params.sourceOffsetSample,
    transcriptText: params.transcriptText,
    transcriptRevisionId: params.transcriptRevisionId,
    transcriptLayer: params.transcriptLayer,
    transcriptOrigin: params.transcriptOrigin,
    shahabTranscriptJobId: params.shahabTranscriptJobId,
    ctcEvidence: params.ctcEvidence,
    allowCache: params.allowCache,
    abortSignal: params.abortSignal,
  });
}

/**
 * Bridges external ASR / DTW model word-level timestamp hypotheses through HAMTA's
 * canonical monotonic alignment verifier (`modelWordEvidence`).
 */
export function runHamtaModelWordVerificationAdapter(params: {
  readonly engine?: HamtaAlignmentEngine;
  readonly audioId: string;
  readonly audioSamples: Float32Array;
  readonly sampleRateHz: number;
  readonly originalSampleRateHz?: number;
  readonly transcriptText: string;
  readonly transcriptRevisionId: string;
  readonly transcriptLayer: AlignmentTranscriptLayer;
  readonly transcriptOrigin: AlignmentTranscriptOrigin;
  readonly modelWordEvidence: ModelWordTimestampEvidence;
  readonly allowCache?: boolean;
  readonly abortSignal?: AbortSignal;
}): AlignmentResult {
  const engine = params.engine ?? new HamtaAlignmentEngine();
  return engine.submitAlignment({
    audioId: params.audioId,
    audioSamples: params.audioSamples,
    sampleRateHz: params.sampleRateHz,
    originalSampleRateHz: params.originalSampleRateHz ?? params.sampleRateHz,
    transcriptText: params.transcriptText,
    transcriptRevisionId: params.transcriptRevisionId,
    transcriptLayer: params.transcriptLayer,
    transcriptOrigin: params.transcriptOrigin,
    modelWordEvidence: params.modelWordEvidence,
    allowCache: params.allowCache,
    abortSignal: params.abortSignal,
  });
}

/**
 * Bridges Whisper cross-attention DTW output into HAMTA `TransducerEmissionEvidence`
 * and executes HAMTA canonical alignment so DTW tokens honor strict transcript preservation
 * and honest `TOKEN_LEVEL` / `LOW_OR_DEGRADED` provenance.
 */
export function runHamtaWhisperDtwAdapter(params: {
  readonly engine?: HamtaAlignmentEngine;
  readonly audioId: string;
  readonly audioSamples16k: Float32Array;
  readonly originalSampleRateHz?: number;
  readonly transcriptText: string;
  readonly transcriptRevisionId: string;
  readonly transcriptLayer: AlignmentTranscriptLayer;
  readonly transcriptOrigin: AlignmentTranscriptOrigin;
  readonly tokens: WhisperTokenWithLogProb[];
  readonly crossAttentionHeads: Float32Array[];
  readonly totalEncoderFramesPerRow: number;
  readonly medianFilterWidth?: number;
  readonly modelId?: string;
  readonly modelRevision?: string;
  readonly allowCache?: boolean;
  readonly abortSignal?: AbortSignal;
}): AlignmentResult {
  const dtwWords = WhisperCrossAttentionDtwAligner.alignTokensAndGroupWords({
    tokens: params.tokens,
    crossAttentionHeads: params.crossAttentionHeads,
    totalEncoderFramesPerRow: params.totalEncoderFramesPerRow,
    actualAudioSamples16k: params.audioSamples16k.length,
    medianFilterWidth: params.medianFilterWidth,
  });

  const frameStrideSec = 0.02;
  const emissions: TransducerEmissionEvidence['emissions'] = dtwWords.map((w) => ({
    tokenText: `\u2581${w.word}`,
    frameIndex: Math.max(0, Math.round(w.relativeStartSec / frameStrideSec)),
    rawLogProb:
      typeof w.probability === 'number' && Number.isFinite(w.probability) && w.probability > 0
        ? Number(Math.log(Math.min(1, w.probability)).toFixed(4))
        : undefined,
  }));

  const engine = params.engine ?? new HamtaAlignmentEngine();
  return engine.submitAlignment({
    audioId: params.audioId,
    audioSamples: params.audioSamples16k,
    sampleRateHz: 16000,
    originalSampleRateHz: params.originalSampleRateHz ?? 16000,
    transcriptText: params.transcriptText,
    transcriptRevisionId: params.transcriptRevisionId,
    transcriptLayer: params.transcriptLayer,
    transcriptOrigin: params.transcriptOrigin,
    transducerEvidence: {
      emissions,
      frameStrideSec,
      modelId: params.modelId ?? 'whisper-cross-attention-dtw',
      modelRevision: params.modelRevision ?? '1.0.0',
    },
    allowCache: params.allowCache,
    abortSignal: params.abortSignal,
  });
}

/**
 * Attributes HAMTA `AlignmentResult` word intervals onto multi-speaker diarization turns
 * using `SpeakerTurnBoundaryWordAligner`. Unaligned or missing-timing words keep `timingValid: false`
 * so speaker attribution never snaps missing words onto nearby speakers.
 */
export function attributeHamtaResultToSpeakerTurns(params: {
  readonly hamtaResult: AlignmentResult;
  readonly trackId?: string;
  readonly speakerSegments: SpeakerTimelineSegment[];
  readonly overlapCompetingMinRatio?: number;
  readonly maxNearestSegmentSnapMs?: number;
  readonly mergeShortInterruptionsUnderMs?: number;
}): {
  readonly attributedTokens: SpeakerAttributedToken[];
  readonly turns: AlignedSpeakerTurn[];
} {
  const trackId = params.trackId ?? 'track-1';
  const timedTokens: TimedPersianToken[] = params.hamtaResult.words.map((w) => {
    const hasAcousticTiming =
      w.acousticRange !== null &&
      w.acousticRange.endFlicks > w.acousticRange.startFlicks &&
      (w.status === 'ALIGNED' || w.status === 'PARTIALLY_ALIGNED');
    return PersianTextNormalizer.createToken({
      tokenId: w.wordId,
      trackId,
      originalText: w.originalSurface,
      startFlicks: hasAcousticTiming ? w.acousticRange!.startFlicks : 0,
      endFlicks: hasAcousticTiming ? w.acousticRange!.endFlicks : 0,
      confidence:
        hasAcousticTiming && typeof w.rawAcousticScore === 'number' && Number.isFinite(w.rawAcousticScore)
          ? w.rawAcousticScore
          : 0,
      alignmentPrecision:
        w.granularity === 'WORD_LEVEL'
          ? 'ctc_frame_aligned'
          : w.granularity === 'TOKEN_LEVEL'
            ? 'model_timestamps'
            : w.granularity === 'SEGMENT_LEVEL'
              ? 'segment_only'
              : 'missing',
      timingValid: hasAcousticTiming,
    });
  });

  return SpeakerTurnBoundaryWordAligner.alignTokensToSpeakerTurns(
    timedTokens,
    params.speakerSegments,
    {
      overlapCompetingMinRatio: params.overlapCompetingMinRatio,
      maxNearestSegmentSnapMs: params.maxNearestSegmentSnapMs,
      mergeShortInterruptionsUnderMs: params.mergeShortInterruptionsUnderMs,
    },
  );
}

/**
 * Delegates to canonical `PersianAlignmentContract` forced-alignment helper under HAMTA namespace.
 */
export function runHamtaAlignmentContract(
  params: Parameters<typeof runPersianForcedAlignmentContract>[0],
): PersianForcedAlignmentOutput {
  return runPersianForcedAlignmentContract(params);
}
