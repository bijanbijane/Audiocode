/**
 * AC-02-002 — Studio local ASR orchestration extracted from App.tsx god-object.
 * App retains UI state; engine execution lives here.
 */

import type { PersianWordToken } from '../contracts/v1_2';
import type { CtcLogProbEvidence } from '../hamta/HamtaAlignmentEngine';
import type { AvapardazTranscriptResult, LocalAsrRuntimeTarget } from '../asr-core/UnifiedLocalAsrRuntime';
import {
  UnifiedLocalAsrWorkflowService,
  type StudioLocalAsrRunOutcome,
  type StudioLocalAsrRunRequest,
} from '../workflow/UnifiedLocalAsrWorkflowService';
import { applyHamtaToAsrTokens, type HamtaAlignTrackPort } from './applyHamtaToAsrTokens';

export interface StudioLocalAsrOrchestrationResult {
  readonly outcome: StudioLocalAsrRunOutcome;
  readonly alignedTokens: PersianWordToken[];
  readonly ctcEvidence: CtcLogProbEvidence | null;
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
}): Promise<StudioLocalAsrOrchestrationResult> {
  const outcome = await params.workflowService.runTranscription(params.runRequest);
  if (!outcome.ok || !outcome.result || outcome.tokens.length === 0) {
    return { outcome, alignedTokens: outcome.tokens, ctcEvidence: outcome.ctcEvidence ?? null };
  }

  const ctcEvidence = outcome.ctcEvidence ?? null;
  const useBounded = params.preferBoundedPcmForCtc !== false && !!ctcEvidence;
  const alignedTokens = await applyHamtaToAsrTokens({
    audioId: params.audioId,
    pcm: useBounded ? new Float32Array(0) : params.pcm,
    audioSampleCount: params.pcm.length,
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
    transcriptRevisionId: `studio_local_${Date.now()}`,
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

  return { outcome, alignedTokens, ctcEvidence };
}

export type { AvapardazTranscriptResult };
