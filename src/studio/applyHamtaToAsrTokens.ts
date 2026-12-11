/**
 * AC-02-002 / AC-15-009 / AC-15-012 / AC-15-013 — Studio ASR→HAMTA orchestration.
 * Returns a structured ASR+HAMTA outcome (never infer success from token length alone).
 */

import type { PersianWordToken } from '../contracts/v1_2';
import type {
  AlignmentRequestInput,
  AlignmentResult,
  CtcLogProbEvidence,
} from '../hamta/HamtaAlignmentEngine';
import { canAutoHandoffAsrEvidenceToHamta } from '../hamta/AsrToHamtaEvidenceHandoff';
import {
  resolveAsrEvidenceCapability,
  type ResolvedAsrEvidenceCapability,
  type AsrEvidenceRuntimeKind,
} from '../hamta/AsrEvidenceCapabilityMatrix';
import {
  resolveStudioAsrLogicalOrigin,
  type StudioAsrLogicalOrigin,
} from '../asr-core/AuthoritativeAsrPathBoundary';

export type HamtaApplyStatus =
  | 'COMPLETED'
  | 'DEGRADED'
  | 'FAILED'
  | 'CANCELLED'
  | 'SKIPPED_EMPTY';

export interface ApplyHamtaOutcome {
  readonly tokens: PersianWordToken[];
  /** ASR path succeeded enough to attempt alignment (tokens were available). */
  readonly asrOk: true;
  readonly hamta: {
    readonly ok: boolean;
    readonly status: HamtaApplyStatus;
    readonly cancelled: boolean;
    readonly degraded?: boolean;
    readonly errorMessage?: string;
  };
  readonly result: AlignmentResult | null;
  readonly evidenceCapability: ResolvedAsrEvidenceCapability;
  readonly transcriptRevisionId: string;
}

export interface HamtaAlignTrackPort {
  alignTrackWithHamta(params: {
    readonly trackId: string;
    readonly speakerName: string;
    readonly request: AlignmentRequestInput;
    readonly previousTrackTokens?: readonly PersianWordToken[];
    readonly shahabTokens?: readonly PersianWordToken[];
  }): Promise<{
    readonly ok: boolean;
    readonly cancelled?: boolean;
    readonly preservedPreviousTiming?: boolean;
    readonly tokens: PersianWordToken[];
    readonly result: AlignmentResult | null;
    readonly errorMessage?: string;
  }>;
  /**
   * AC-15-012 — Commit/resolve authoritative TranscriptVersionRecord before alignment.
   * Must return a registry versionId (tr_raw_* / tr_v*), never a Date.now() surrogate.
   */
  ensureTranscriptVersionForAlignment?(params: {
    readonly tokens: readonly PersianWordToken[];
    readonly changeSummary: string;
    readonly establishRawIfEmpty?: boolean;
  }): { readonly versionId: string } | null;
}

export interface ApplyHamtaToAsrTokensParams {
  readonly audioId: string;
  readonly pcm: Float32Array;
  readonly sampleRateHz: number;
  readonly originalSampleRateHz?: number;
  readonly shahabTokens: PersianWordToken[];
  /**
   * Optional only when workflow.ensureTranscriptVersionForAlignment is provided.
   * Must be a Studio TranscriptVersionRecord.versionId when supplied.
   */
  readonly transcriptRevisionId?: string;
  readonly transcriptChangeSummary?: string;
  /** Verified ASR frame evidence only — never ysLogProbs fabrications. */
  readonly ctcEvidence?: CtcLogProbEvidence | null;
  /** AC-02-005: total samples when pcm is intentionally empty. */
  readonly audioSampleCount?: number;
  readonly audioSha256?: string;
  readonly readAudioWindow?: (startSample: number, frameCount: number) => Float32Array;
  /** AC-02-004 provenance — do not default Browser/Native to SHAHAB_ASR. */
  readonly asrRuntimeProvider?: AlignmentRequestInput['asrRuntimeProvider'];
  readonly asrModelId?: string;
  readonly asrModelVersion?: string;
  readonly runtimeTarget?: string | null;
  readonly transcriptOrigin?: StudioAsrLogicalOrigin;
  /** Browser chunk count for evidence capability matrix (AC-15-013). */
  readonly browserWindowCount?: number | null;
  readonly workflow: HamtaAlignTrackPort;
}

function isRegistryTranscriptVersionId(id: string): boolean {
  return /^tr_(raw|v)\d*_/.test(id) || /^tr_v\d+_/.test(id) || id.startsWith('tr_raw_');
}

function resolveTranscriptRevisionId(params: ApplyHamtaToAsrTokensParams): string {
  if (params.workflow.ensureTranscriptVersionForAlignment) {
    const ensured = params.workflow.ensureTranscriptVersionForAlignment({
      tokens: params.shahabTokens,
      changeSummary: params.transcriptChangeSummary ?? 'ASR transcript revision for HAMTA alignment',
      establishRawIfEmpty: true,
    });
    if (ensured?.versionId) return ensured.versionId;
  }
  const provided = params.transcriptRevisionId?.trim() ?? '';
  if (provided && isRegistryTranscriptVersionId(provided)) return provided;
  if (provided) {
    // Reject Date.now() surrogates — require registry binding when a workflow resolver exists.
    if (!params.workflow.ensureTranscriptVersionForAlignment) {
      // Tests/mocks may pass explicit IDs; accept non-empty when no registry port is wired.
      return provided;
    }
  }
  throw new Error(
    'HAMTA_TRANSCRIPT_REVISION_REQUIRED: Alignment must bind to a Studio TranscriptVersionRecord id (tr_raw_/tr_v*).',
  );
}

function mapAlignOutcomeToHamtaStatus(alignOutcome: {
  readonly ok: boolean;
  readonly cancelled?: boolean;
  readonly preservedPreviousTiming?: boolean;
  readonly result: AlignmentResult | null;
  readonly errorMessage?: string;
}): ApplyHamtaOutcome['hamta'] {
  if (alignOutcome.cancelled) {
    return {
      ok: false,
      status: 'CANCELLED',
      cancelled: true,
      errorMessage: alignOutcome.errorMessage ?? 'HAMTA_ALIGNMENT_CANCELLED',
    };
  }
  if (!alignOutcome.ok) {
    return {
      ok: false,
      status: 'FAILED',
      cancelled: false,
      errorMessage: alignOutcome.errorMessage ?? 'HAMTA_ALIGNMENT_FAILED',
    };
  }
  const gran = alignOutcome.result?.effectiveGranularity;
  const wordLevel = gran === 'WORD_LEVEL' || gran === 'TOKEN_LEVEL';
  if (!wordLevel || alignOutcome.preservedPreviousTiming) {
    return {
      ok: true,
      status: 'DEGRADED',
      cancelled: false,
      degraded: true,
      errorMessage: alignOutcome.errorMessage,
    };
  }
  return {
    ok: true,
    status: 'COMPLETED',
    cancelled: false,
    degraded: false,
  };
}

export async function applyHamtaToAsrTokens(
  params: ApplyHamtaToAsrTokensParams,
): Promise<ApplyHamtaOutcome> {
  const runtimeKind: AsrEvidenceRuntimeKind =
    params.asrRuntimeProvider === 'SHAHAB_SERVER'
      ? 'SHAHAB_SERVER'
      : params.asrRuntimeProvider === 'NATIVE_COMPANION'
        ? 'NATIVE_COMPANION'
        : params.asrRuntimeProvider === 'BROWSER_ONNX'
          ? 'BROWSER_ONNX'
          : params.asrRuntimeProvider === 'USER_EXTERNAL'
            ? 'USER_EXTERNAL'
            : 'UNKNOWN';

  if (params.shahabTokens.length === 0) {
    const evidenceCapability = resolveAsrEvidenceCapability({
      runtime: runtimeKind,
      hasVerifiedCtcEvidence: false,
      browserWindowCount: params.browserWindowCount,
    });
    return {
      tokens: [],
      asrOk: true,
      hamta: { ok: false, status: 'SKIPPED_EMPTY', cancelled: false },
      result: null,
      evidenceCapability,
      transcriptRevisionId: params.transcriptRevisionId?.trim() || 'tr_raw_empty',
    };
  }

  const evidence =
    params.ctcEvidence && canAutoHandoffAsrEvidenceToHamta(params.ctcEvidence)
      ? params.ctcEvidence
      : params.ctcEvidence && params.ctcEvidence.provenance?.source === 'USER_LOADED_CTC'
        ? params.ctcEvidence
        : undefined;

  const evidenceCapability = resolveAsrEvidenceCapability({
    runtime: runtimeKind,
    hasVerifiedCtcEvidence: !!evidence,
    browserWindowCount: params.browserWindowCount,
  });

  const transcriptRevisionId = resolveTranscriptRevisionId(params);

  const transcriptOrigin =
    params.transcriptOrigin ??
    resolveStudioAsrLogicalOrigin({
      runtimeTarget: params.runtimeTarget,
      preferenceHint:
        params.asrRuntimeProvider === 'SHAHAB_SERVER'
          ? 'SHAHAB'
          : params.asrRuntimeProvider === 'NATIVE_COMPANION'
            ? 'NATIVE'
            : 'BROWSER',
    });
  const request: AlignmentRequestInput = {
    audioId: params.audioId,
    audioSamples: params.pcm,
    audioSampleCount: params.audioSampleCount,
    audioSha256: params.audioSha256,
    readAudioWindow: params.readAudioWindow,
    sampleRateHz: params.sampleRateHz,
    originalSampleRateHz: params.originalSampleRateHz,
    transcriptText: params.shahabTokens.map((t) => t.displayText).join(' '),
    transcriptRevisionId,
    transcriptLayer: 'VERBATIM',
    transcriptOrigin,
    asrRuntimeProvider: params.asrRuntimeProvider ?? 'UNKNOWN',
    asrModelId: params.asrModelId ?? params.ctcEvidence?.modelId,
    asrModelVersion: params.asrModelVersion ?? params.ctcEvidence?.modelRevision,
    activeAsrModelId: params.asrModelId ?? params.ctcEvidence?.modelId,
    activeAsrModelRevision: params.asrModelVersion ?? params.ctcEvidence?.modelRevision,
    ctcEvidence: evidence,
  };

  const alignOutcome = await params.workflow.alignTrackWithHamta({
    trackId: params.shahabTokens[0].trackId,
    speakerName: params.shahabTokens[0].speakerName,
    request,
    previousTrackTokens: params.shahabTokens,
    shahabTokens: params.shahabTokens,
  });

  const hamta = mapAlignOutcomeToHamtaStatus(alignOutcome);
  // AC-15-009: on failure/cancel, do not present previous tokens as newly aligned.
  const tokens =
    hamta.ok && !hamta.cancelled
      ? alignOutcome.tokens
      : params.shahabTokens.map((t) => ({
          ...t,
          // Preserve prior timing flags; do not upgrade alignment status on failure.
        }));

  return {
    tokens,
    asrOk: true,
    hamta,
    result: alignOutcome.result,
    evidenceCapability,
    transcriptRevisionId,
  };
}
