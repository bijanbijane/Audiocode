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
