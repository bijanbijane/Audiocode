/**
 * AC-02-001 — Authoritative ASR path boundary for Studio→HAMTA evidence.
 *
 * Declares which runtimes may emit verified frame×vocab CTC evidence versus
 * token-only confidence (never fabricate frames from scalars).
 */

export type AuthoritativeAsrRuntimeKind =
  | 'BROWSER_ONNX_FASTCONFORMER_CTC'
  | 'BROWSER_ONNX_WHISPER'
  | 'NATIVE_SHERPA_ZIPFORMER'
  | 'NATIVE_COMPANION'
  | 'SHAHAB_SERVER_ZIPFORMER'
  | 'USER_EXTERNAL_CTC'
  | 'UNKNOWN';

export type AuthoritativeAsrEvidenceCapability =
  | 'FRAME_LOGPROBS'
  | 'TOKEN_SCALARS_ONLY'
  | 'NONE';

export interface AuthoritativeAsrPathClassification {
  readonly runtimeKind: AuthoritativeAsrRuntimeKind;
  readonly evidenceCapability: AuthoritativeAsrEvidenceCapability;
  readonly mayAutoHandoffToHamta: boolean;
  readonly rationale: string;
}

export function classifyAuthoritativeAsrPath(input: {
  readonly architecture?: string | null;
  readonly runtimeTarget?: string | null;
  readonly modelId?: string | null;
  readonly hasUserLoadedCtc?: boolean;
}): AuthoritativeAsrPathClassification {
  if (input.hasUserLoadedCtc) {
    return {
      runtimeKind: 'USER_EXTERNAL_CTC',
      evidenceCapability: 'FRAME_LOGPROBS',
      mayAutoHandoffToHamta: true,
      rationale: 'User-loaded CTC ONNX/JSON supplies verified frame evidence with USER_LOADED_CTC provenance.',
    };
  }

  const arch = (input.architecture ?? '').toUpperCase();
  const target = (input.runtimeTarget ?? '').toUpperCase();
  const modelId = (input.modelId ?? '').toLowerCase();

  if (arch.includes('FASTCONFORMER') && (target.includes('BROWSER') || target.includes('WASM') || !target)) {
    return {
      runtimeKind: 'BROWSER_ONNX_FASTCONFORMER_CTC',
      evidenceCapability: 'FRAME_LOGPROBS',
      mayAutoHandoffToHamta: true,
      rationale: 'Browser FastConformer-CTC emits frame×vocab log-probs suitable for ASR_FRAME_LOGPROBS handoff.',
    };
  }

  if (arch.includes('WHISPER')) {
    return {
      runtimeKind: 'BROWSER_ONNX_WHISPER',
      evidenceCapability: 'NONE',
      mayAutoHandoffToHamta: false,
      rationale: 'Whisper seq2seq does not expose CTC frame matrices; HAMTA must not invent evidence.',
    };
  }

  if (target.includes('NATIVE') || target.includes('COMPANION') || modelId.includes('sherpa') || modelId.includes('zipformer')) {
    return {
      runtimeKind: target.includes('COMPANION') ? 'NATIVE_COMPANION' : 'NATIVE_SHERPA_ZIPFORMER',
      evidenceCapability: 'TOKEN_SCALARS_ONLY',
      mayAutoHandoffToHamta: false,
      rationale: 'Native Sherpa/Zipformer ysLogProbs are per-token scalars, not frame×vocab CTC evidence.',
    };
  }

  if (modelId.includes('shahab') || target.includes('SHAHAB')) {
    return {
      runtimeKind: 'SHAHAB_SERVER_ZIPFORMER',
      evidenceCapability: 'TOKEN_SCALARS_ONLY',
      mayAutoHandoffToHamta: false,
      rationale: 'Shahab Zipformer path is token-timed; frame CTC requires separate user-loaded evidence.',
    };
  }

  return {
    runtimeKind: 'UNKNOWN',
    evidenceCapability: 'NONE',
    mayAutoHandoffToHamta: false,
    rationale: 'Unknown ASR path — fail closed: no automatic CTC handoff.',
  };
}

/** Parallel ASR surfaces and their authoritative owners (AC-02-001). */
export const ASR_PATH_OWNER_REGISTRY = {
  STUDIO_UI: {
    ownerModule: 'src/workflow/UnifiedLocalAsrWorkflowService.ts',
    contract: 'StudioLocalAsrRunRequest → LocalAsrRuntimeAdapter (Browser/Native)',
    authoritativeForStudio: true,
  },
  SHAHAB_HTTP: {
    ownerModule: 'src/shahab/ShahabHttpRouter.ts',
    contract: 'Local Shahab Zipformer HTTP surface — not Studio default ASR',
    authoritativeForStudio: false,
  },
  ASR_CORE: {
    ownerModule: 'src/asr-core/',
    contract: 'Core ASR engines/benchmarks — lab/core, not Studio default',
    authoritativeForStudio: false,
  },
  PLATFORM_DATA_PLANE: {
    ownerModule: 'src/platform/PlatformDataPlaneGateway.ts',
    contract: 'Public data-plane transcription API — separate from Studio',
    authoritativeForStudio: false,
  },
} as const;

export type StudioAsrLogicalOrigin =
  | 'BROWSER_LOCAL_ASR'
  | 'NATIVE_LOCAL_ASR'
  | 'SHAHAB_ASR'
  | 'USER_CORRECTED'
  | 'INDEPENDENT_SCRIPT';

export function resolveStudioAsrLogicalOrigin(input: {
  readonly runtimeTarget?: string | null;
  readonly preferenceHint?: 'SHAHAB' | 'BROWSER' | 'NATIVE' | 'AUTO';
}): StudioAsrLogicalOrigin {
  const target = (input.runtimeTarget ?? '').toUpperCase();
  if (input.preferenceHint === 'SHAHAB' || target.includes('SHAHAB')) return 'SHAHAB_ASR';
  if (target.includes('NATIVE') || target.includes('COMPANION')) return 'NATIVE_LOCAL_ASR';
  if (target.includes('BROWSER') || target.includes('WASM')) return 'BROWSER_LOCAL_ASR';
  if (input.preferenceHint === 'NATIVE') return 'NATIVE_LOCAL_ASR';
  if (input.preferenceHint === 'BROWSER') return 'BROWSER_LOCAL_ASR';
  return 'BROWSER_LOCAL_ASR';
}

export function isStudioAuthoritativeAsrOwner(ownerKey: keyof typeof ASR_PATH_OWNER_REGISTRY): boolean {
  return ASR_PATH_OWNER_REGISTRY[ownerKey].authoritativeForStudio === true;
}
