/**
 * AC-02-002 slice — Studio ASR→HAMTA alignment orchestration extracted from App.tsx.
 * Keeps evidence/provenance handoff (AC-02-003/004) and bounded PCM options (AC-02-005)
 * outside the App god-object while preserving honest timingValid behavior.
 */

import type { PersianWordToken } from '../contracts/v1_2';
import type {
  AlignmentRequestInput,
  AlignmentResult,
  CtcLogProbEvidence,
} from '../hamta/HamtaAlignmentEngine';
import { canAutoHandoffAsrEvidenceToHamta } from '../hamta/AsrToHamtaEvidenceHandoff';
import {
  resolveStudioAsrLogicalOrigin,
  type StudioAsrLogicalOrigin,
} from '../asr-core/AuthoritativeAsrPathBoundary';

export interface HamtaAlignTrackPort {
  alignTrackWithHamta(params: {
    readonly trackId: string;
    readonly speakerName: string;
    readonly request: AlignmentRequestInput;
    readonly previousTrackTokens?: readonly PersianWordToken[];
    readonly shahabTokens?: readonly PersianWordToken[];
  }): Promise<{
    readonly ok: boolean;
    readonly tokens: PersianWordToken[];
    readonly result: AlignmentResult | null;
  }>;
}

export interface ApplyHamtaToAsrTokensParams {
  readonly audioId: string;
  readonly pcm: Float32Array;
  readonly sampleRateHz: number;
  readonly originalSampleRateHz?: number;
  readonly shahabTokens: PersianWordToken[];
  readonly transcriptRevisionId: string;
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
  readonly workflow: HamtaAlignTrackPort;
}

export async function applyHamtaToAsrTokens(
  params: ApplyHamtaToAsrTokensParams,
): Promise<PersianWordToken[]> {
  if (params.shahabTokens.length === 0) return [];
  const primaryToken = params.shahabTokens[0];
  const evidence =
    params.ctcEvidence && canAutoHandoffAsrEvidenceToHamta(params.ctcEvidence)
      ? params.ctcEvidence
      : params.ctcEvidence && params.ctcEvidence.provenance?.source === 'USER_LOADED_CTC'
        ? params.ctcEvidence
        : undefined;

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
    transcriptRevisionId: params.transcriptRevisionId,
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
    trackId: primaryToken.trackId,
    speakerName: primaryToken.speakerName,
    request,
    previousTrackTokens: params.shahabTokens,
    shahabTokens: params.shahabTokens,
  });
  return alignOutcome.tokens;
}
