/**
 * Engine-specific session word-timing capability.
 *
 * Does NOT flip WORD_ALIGNMENT_CAPABILITY.supportsWordTimestamps (product advertisement).
 * Reports what the *current session evidence* can honestly claim.
 */

import { WORD_ALIGNMENT_CAPABILITY } from './WordAlignmentCapability';
import {
  classifyAuthoritativeAsrPath,
  type AuthoritativeAsrPathClassification,
} from '../asr-core/AuthoritativeAsrPathBoundary';
import { shouldAutoHandoffBrowserCtcEvidence } from '../asr-core/BrowserCtcHandoffCapability';
import type { CtcLogProbEvidence } from '../hamta/HamtaAlignmentEngine';
import { canAutoHandoffAsrEvidenceToHamta } from '../hamta/AsrToHamtaEvidenceHandoff';

export type SessionWordTimingMode =
  | 'PRODUCT_ADVERTISED_FALSE'
  | 'SESSION_CTC_WORD_LEVEL_ELIGIBLE'
  | 'SESSION_SEGMENT_ONLY'
  | 'SESSION_CTC_PRESENT_BUT_UNHANDOFFABLE';

export interface SessionWordTimingCapability {
  /** Always mirrors the conservative product advertisement flag. */
  readonly productSupportsWordTimestamps: false;
  readonly productGranularity: typeof WORD_ALIGNMENT_CAPABILITY.productionGranularity;
  readonly mode: SessionWordTimingMode;
  readonly mayProduceWordLevelThisSession: boolean;
  readonly asrPath: AuthoritativeAsrPathClassification;
  readonly rationale: string;
}

export function resolveSessionWordTimingCapability(input: {
  readonly architecture?: string | null;
  readonly runtimeTarget?: string | null;
  readonly modelId?: string | null;
  readonly windowCount?: number | null;
  readonly ctcEvidence?: CtcLogProbEvidence | null;
  readonly hasUserLoadedCtc?: boolean;
}): SessionWordTimingCapability {
  const productSupportsWordTimestamps = false as const;
  const asrPath = classifyAuthoritativeAsrPath({
    architecture: input.architecture,
    runtimeTarget: input.runtimeTarget,
    modelId: input.modelId,
    hasUserLoadedCtc: input.hasUserLoadedCtc === true || Boolean(input.ctcEvidence?.provenance?.source === 'USER_LOADED_CTC'),
  });

  const windowCount = input.windowCount ?? null;
  const multiWindowBlocked =
    typeof windowCount === 'number' &&
    windowCount > 0 &&
    !shouldAutoHandoffBrowserCtcEvidence(windowCount);

  if (multiWindowBlocked) {
    return {
      productSupportsWordTimestamps,
      productGranularity: WORD_ALIGNMENT_CAPABILITY.productionGranularity,
      mode: 'SESSION_CTC_PRESENT_BUT_UNHANDOFFABLE',
      mayProduceWordLevelThisSession: false,
      asrPath,
      rationale:
        'Multi-window FastConformer jobs withhold CTC auto-handoff (SINGLE_WINDOW_ONLY); session stays segment-level.',
    };
  }

  if (input.ctcEvidence && canAutoHandoffAsrEvidenceToHamta(input.ctcEvidence)) {
    return {
      productSupportsWordTimestamps,
      productGranularity: WORD_ALIGNMENT_CAPABILITY.productionGranularity,
      mode: 'SESSION_CTC_WORD_LEVEL_ELIGIBLE',
      mayProduceWordLevelThisSession: true,
      asrPath,
      rationale:
        'Verified frame×vocab CTC evidence is present for this session; HAMTA may produce WORD_LEVEL without flipping product advertisement.',
    };
  }

  if (input.hasUserLoadedCtc || asrPath.mayAutoHandoffToHamta) {
    // Path can supply CTC, but this call has no verified evidence yet.
    return {
      productSupportsWordTimestamps,
      productGranularity: WORD_ALIGNMENT_CAPABILITY.productionGranularity,
      mode: 'SESSION_SEGMENT_ONLY',
      mayProduceWordLevelThisSession: false,
      asrPath,
      rationale:
        asrPath.mayAutoHandoffToHamta
          ? 'Browser FastConformer path can hand off CTC after a single-window job; no verified evidence in hand yet.'
          : asrPath.rationale,
    };
  }

  return {
    productSupportsWordTimestamps,
    productGranularity: WORD_ALIGNMENT_CAPABILITY.productionGranularity,
    mode: 'SESSION_SEGMENT_ONLY',
    mayProduceWordLevelThisSession: false,
    asrPath,
    rationale: asrPath.rationale,
  };
}
