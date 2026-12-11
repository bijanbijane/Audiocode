/**
 * AC-02-002 / AC-15-009 / AC-15-012 — Studio local ASR orchestration extracted from App.tsx.
 * App retains UI state; engine execution lives here.
 */

import type { PersianWordToken } from '../contracts/v1_2';
import type { AlignmentResult, CtcLogProbEvidence } from '../hamta/HamtaAlignmentEngine';
import type { AvapardazTranscriptResult, LocalAsrRuntimeTarget } from '../asr-core/UnifiedLocalAsrRuntime';
import {
  UnifiedLocalAsrWorkflowService,
  type StudioLocalAsrRunOutcome,
  type StudioLocalAsrRunRequest,
} from '../workflow/UnifiedLocalAsrWorkflowService';
import {
  applyHamtaToAsrTokens,
  type ApplyHamtaOutcome,
  type HamtaAlignTrackPort,
} from './applyHamtaToAsrTokens';

export interface StudioLocalAsrOrchestrationResult {
  readonly outcome: StudioLocalAsrRunOutcome;
  readonly alignedTokens: PersianWordToken[];
  readonly ctcEvidence: CtcLogProbEvidence | null;
  /** AC-15-009 — structured HAMTA outcome (absent when ASR produced no tokens). */
  readonly hamta: ApplyHamtaOutcome['hamta'] | null;
  readonly hamtaResult: AlignmentResult | null;
  readonly evidenceCapability: ApplyHamtaOutcome['evidenceCapability'] | null;
  readonly transcriptRevisionId: string | null;
}

export async function runStudioLocalAsrAndAlign(params: {
  readonly workflowService: UnifiedLocalAsrWorkflowService;
  readonly runRequest: StudioLocalAsrRunRequest;
  readonly audioId: string;
  readonly pcm: Float32Array;
  readonly sampleRateHz: number;
  readonly originalSampleRateHz?: number;
  readonly hamtaWorkflow: HamtaAlignTrackPort;
  readonly preferBoundedPcmForCtc?: boolean;
  readonly audioSha256?: string;
}): Promise<StudioLocalAsrOrchestrationResult> {
  const outcome = await params.workflowService.runTranscription(params.runRequest);
  if (!outcome.ok || !outcome.result || outcome.tokens.length === 0) {
    return {
      outcome,
      alignedTokens: outcome.tokens,
      ctcEvidence: outcome.ctcEvidence ?? null,
      hamta: null,
      hamtaResult: null,
      evidenceCapability: null,
      transcriptRevisionId: null,
    };
  }

  const ctcEvidence = outcome.ctcEvidence ?? null;
  const useBounded = params.preferBoundedPcmForCtc !== false && !!ctcEvidence;
  // AC-15-007 — prefer verified source asset digest for windowed/no-PCM path.
  const audioSha256 =
    params.audioSha256?.trim() ||
    params.runRequest.sourceAssetSha256?.trim() ||
    undefined;

  const applyOutcome = await applyHamtaToAsrTokens({
    audioId: params.audioId,
    pcm: useBounded ? new Float32Array(0) : params.pcm,
    audioSampleCount: params.pcm.length,
    audioSha256,
    readAudioWindow: (startSample, frameCount) => {
      const safeStart = Math.max(0, Math.min(params.pcm.length, Math.floor(startSample)));
      const safeEnd = Math.max(
        safeStart,
        Math.min(params.pcm.length, safeStart + Math.floor(frameCount)),
      );
      return params.pcm.subarray(safeStart, safeEnd);
    },
    sampleRateHz: params.sampleRateHz,
    originalSampleRateHz: params.originalSampleRateHz,
    shahabTokens: outcome.tokens,
    transcriptChangeSummary: `ASR local (${outcome.result.modelId}) for HAMTA`,
    ctcEvidence,
    runtimeTarget: outcome.runtimeTarget,
    asrRuntimeProvider:
      outcome.runtimeTarget === ('NATIVE_COMPANION_CPU' satisfies LocalAsrRuntimeTarget)
        ? 'NATIVE_COMPANION'
        : 'BROWSER_ONNX',
    asrModelId: outcome.result.modelId,
    asrModelVersion: outcome.result.modelVersion,
    workflow: params.hamtaWorkflow,
  });

  return {
    outcome,
    alignedTokens: applyOutcome.tokens,
    ctcEvidence,
    hamta: applyOutcome.hamta,
    hamtaResult: applyOutcome.result,
    evidenceCapability: applyOutcome.evidenceCapability,
    transcriptRevisionId: applyOutcome.transcriptRevisionId,
  };
}

export type { AvapardazTranscriptResult };
