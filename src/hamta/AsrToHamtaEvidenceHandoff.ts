/**
 * AC-02-003 / AC-02-004 — Verified ASR frame evidence → HAMTA handoff.
 *
 * Rules:
 * - Never invent CTC frames from Native Sherpa `ysLogProbs` (token scalars ≠ frame×vocab).
 * - timingValid stays honest: only attach evidence when frames + provenance are verified.
 * - Vocab may be char-mapped or BPE-token-mapped; mismatch fails closed.
 */

import type { CtcLogProbEvidence } from './HamtaAlignmentEngine.ts';

export type HamtaCtcVocabKind = 'char' | 'bpe_token';

export type HamtaCtcEvidenceSource =
  | 'ASR_FRAME_LOGPROBS'
  | 'USER_LOADED_CTC'
  | 'TEST_FIXTURE';

export type HamtaCtcEvidenceRuntime =
  | 'BROWSER_ONNX'
  | 'EXTERNAL_USER_CTC'
  | 'SYNTHETIC_FIXTURE';

export interface VerifiedAsrFrameLogprobs {
  readonly logProbsPerFrame: readonly Float32Array[];
  readonly frameStrideSec: number;
  readonly blankId: number;
  readonly vocabulary: readonly string[];
  readonly vocabKind: HamtaCtcVocabKind;
  readonly modelId: string;
  readonly modelRevision: string;
  readonly modelSha256Hex?: string;
  readonly runtime: HamtaCtcEvidenceRuntime;
  readonly audioCoverageSec?: number;
}

export interface RejectYsLogProbsAsCtcFramesInput {
  readonly ysLogProbs: readonly number[] | null | undefined;
  readonly tokenCount?: number;
}

export class AsrToHamtaEvidenceHandoffError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'AsrToHamtaEvidenceHandoffError';
    this.code = code;
  }
}

/** Fail-closed: Native Sherpa ysLogProbs are per-token scalars, never frame evidence. */
export function rejectYsLogProbsAsCtcFrames(
  input: RejectYsLogProbsAsCtcFramesInput,
): never {
  const n = input.ysLogProbs?.length ?? 0;
  throw new AsrToHamtaEvidenceHandoffError(
    'YS_LOGPROBS_ARE_NOT_FRAME_EVIDENCE',
    `Refusing to fabricate CTC frame evidence from ysLogProbs (len=${n}, tokens=${input.tokenCount ?? 'n/a'}). Native Sherpa scalars are token confidence, not frame×vocab log-probs.`,
  );
}

export function buildCharToVocabIdMap(
  vocabulary: readonly string[],
  vocabKind: HamtaCtcVocabKind,
): Map<string, number> {
  const map = new Map<string, number>();
  for (let i = 0; i < vocabulary.length; i++) {
    const piece = vocabulary[i];
    if (!piece || piece === '<blk>' || piece === '<blank>' || piece === '<pad>') continue;
    if (vocabKind === 'char') {
      // Character vocabulary: map single chars; multi-char pieces keep full form for BPE-ish labels.
      if (piece.length === 1 || piece.startsWith('▁') || piece.startsWith('##')) {
        map.set(piece, i);
      } else {
        map.set(piece, i);
      }
    } else {
      map.set(piece, i);
    }
  }
  return map;
}

/**
 * Builds a HAMTA-ready `CtcLogProbEvidence` from verified ASR frame log-probs.
 * Owns frame copies so ORT tensor buffers can be released safely.
 */
export function buildCtcEvidenceFromVerifiedAsrFrames(
  input: VerifiedAsrFrameLogprobs,
): CtcLogProbEvidence {
  if (!input.logProbsPerFrame.length) {
    throw new AsrToHamtaEvidenceHandoffError(
      'EMPTY_FRAME_LOGPROBS',
      'Cannot hand off CTC evidence without at least one frame.',
    );
  }
  if (!(input.frameStrideSec > 0) || !Number.isFinite(input.frameStrideSec)) {
    throw new AsrToHamtaEvidenceHandoffError(
      'INVALID_FRAME_STRIDE',
      `frameStrideSec must be finite and > 0 (got ${input.frameStrideSec}).`,
    );
  }
  if (!input.vocabulary.length) {
    throw new AsrToHamtaEvidenceHandoffError(
      'EMPTY_VOCABULARY',
      'CTC evidence requires a non-empty vocabulary for provenance.',
    );
  }
  if (
    !Number.isInteger(input.blankId) ||
    input.blankId < 0 ||
    input.blankId >= input.vocabulary.length
  ) {
    throw new AsrToHamtaEvidenceHandoffError(
      'INVALID_BLANK_ID',
      `blankId ${input.blankId} is outside vocabulary [0, ${input.vocabulary.length}).`,
    );
  }

  const vocabSize = input.vocabulary.length;
  const ownedFrames: Float32Array[] = new Array(input.logProbsPerFrame.length);
  for (let t = 0; t < input.logProbsPerFrame.length; t++) {
    const src = input.logProbsPerFrame[t];
    if (!(src instanceof Float32Array) || src.length !== vocabSize) {
      throw new AsrToHamtaEvidenceHandoffError(
        'FRAME_VOCAB_SIZE_MISMATCH',
        `Frame ${t} length ${src?.length ?? 0} != vocabulary size ${vocabSize}.`,
      );
    }
    for (let i = 0; i < src.length; i++) {
      const v = src[i];
      if (!Number.isFinite(v)) {
        throw new AsrToHamtaEvidenceHandoffError(
          'NON_FINITE_LOGPROB',
          `Non-finite log-prob at frame=${t} vocab=${i}.`,
        );
      }
    }
    ownedFrames[t] = Float32Array.from(src);
  }

  const charToVocabId = buildCharToVocabIdMap(input.vocabulary, input.vocabKind);
  const coverage =
    typeof input.audioCoverageSec === 'number' && input.audioCoverageSec > 0
      ? input.audioCoverageSec
      : ownedFrames.length * input.frameStrideSec;

  return {
    logProbsPerFrame: ownedFrames,
    frameStrideSec: input.frameStrideSec,
    blankId: input.blankId,
    charToVocabId,
    modelId: input.modelId,
    modelRevision: input.modelRevision,
    frameRateHz: 1 / input.frameStrideSec,
    vocabKind: input.vocabKind,
    vocabulary: input.vocabulary.slice(),
    audioCoverageSec: coverage,
    provenance: {
      source: 'ASR_FRAME_LOGPROBS',
      runtime: input.runtime,
      modelSha256Hex: input.modelSha256Hex?.toLowerCase(),
      vocabularySize: vocabSize,
      frameCount: ownedFrames.length,
    },
  };
}

/** True when evidence carries verified ASR-frame provenance suitable for Studio→HAMTA. */
export function isVerifiedAsrFrameCtcEvidence(
  evidence: CtcLogProbEvidence | null | undefined,
): boolean {
  if (!evidence || evidence.logProbsPerFrame.length === 0) return false;
  if (evidence.provenance?.source === 'ASR_FRAME_LOGPROBS') return true;
  if (evidence.provenance?.source === 'USER_LOADED_CTC') return true;
  // Legacy evidence without provenance still usable for forced-align UI, but not ASR auto-handoff.
  return false;
}

export function canAutoHandoffAsrEvidenceToHamta(
  evidence: CtcLogProbEvidence | null | undefined,
): boolean {
  return (
    !!evidence &&
    evidence.logProbsPerFrame.length > 0 &&
    evidence.provenance?.source === 'ASR_FRAME_LOGPROBS'
  );
}

/**
 * Wire payload for Studio worker → main-thread transfer.
 * Rebuilt with `rebuildCtcEvidenceFromWire` so provenance stays verified.
 */
export interface CtcEvidenceWirePayload {
  readonly logProbsPerFrame: readonly Float32Array[];
  readonly frameStrideSec: number;
  readonly blankId: number;
  readonly vocabulary: readonly string[];
  readonly vocabKind: HamtaCtcVocabKind;
  readonly modelId: string;
  readonly modelRevision: string;
  readonly modelSha256Hex?: string;
  readonly runtime: HamtaCtcEvidenceRuntime;
  readonly audioCoverageSec?: number;
}

export function serializeCtcEvidenceForWire(
  evidence: CtcLogProbEvidence,
): CtcEvidenceWirePayload | null {
  if (
    !evidence.provenance ||
    evidence.provenance.source !== 'ASR_FRAME_LOGPROBS' ||
    !evidence.vocabulary ||
    evidence.vocabulary.length === 0 ||
    !evidence.vocabKind
  ) {
    return null;
  }
  return {
    logProbsPerFrame: evidence.logProbsPerFrame.map((f) => Float32Array.from(f)),
    frameStrideSec: evidence.frameStrideSec,
    blankId: evidence.blankId,
    vocabulary: evidence.vocabulary.slice(),
    vocabKind: evidence.vocabKind,
    modelId: evidence.modelId,
    modelRevision: evidence.modelRevision,
    modelSha256Hex: evidence.provenance.modelSha256Hex,
    runtime: evidence.provenance.runtime,
    audioCoverageSec: evidence.audioCoverageSec,
  };
}

export function rebuildCtcEvidenceFromWire(
  wire: CtcEvidenceWirePayload | null | undefined,
): CtcLogProbEvidence | null {
  if (!wire) return null;
  try {
    return buildCtcEvidenceFromVerifiedAsrFrames({
      logProbsPerFrame: wire.logProbsPerFrame,
      frameStrideSec: wire.frameStrideSec,
      blankId: wire.blankId,
      vocabulary: wire.vocabulary,
      vocabKind: wire.vocabKind,
      modelId: wire.modelId,
      modelRevision: wire.modelRevision,
      modelSha256Hex: wire.modelSha256Hex,
      runtime: wire.runtime,
      audioCoverageSec: wire.audioCoverageSec,
    });
  } catch {
    return null;
  }
}
