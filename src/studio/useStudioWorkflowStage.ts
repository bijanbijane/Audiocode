/**
 * AUDIT-011 — workflow-stage derivation helpers for App composition.
 * Keeps equal behavior with prior inline App.tsx logic.
 */
import {
  deriveStudioWorkflowStep,
  studioWorkflowStepDescription,
  studioWorkflowStepLabel,
  type StudioWorkflowProgressInput,
} from './deriveStudioWorkflowStep';
import type { StudioWorkflowStepId } from '../components/ReliabilityFailureBanner';
import type { HeaderWorkflowStepItem } from '../components/HeaderNav';
import { shouldClearWorkflowStepOverride } from './projectOpenPreconditions';

export function resolveActiveStudioWorkflowStep(
  input: StudioWorkflowProgressInput,
): StudioWorkflowStepId {
  return deriveStudioWorkflowStep(input);
}

export function buildHeaderWorkflowSteps(input: {
  readonly isFa: boolean;
  readonly hasAudioLoaded: boolean;
  readonly hasTranscriptWords: boolean;
  readonly reviewDone: boolean;
  readonly exportDone: boolean;
}): HeaderWorkflowStepItem[] {
  const { isFa } = input;
  return [
    {
      id: 'file',
      num: isFa ? '۱' : '1',
      label: studioWorkflowStepLabel('file', isFa),
      done: input.hasAudioLoaded,
    },
    {
      id: 'transcribe',
      num: isFa ? '۲' : '2',
      label: studioWorkflowStepLabel('transcribe', isFa),
      done: input.hasTranscriptWords,
    },
    {
      id: 'review',
      num: isFa ? '۳' : '3',
      label: studioWorkflowStepLabel('review', isFa),
      done: input.reviewDone,
    },
    {
      id: 'export',
      num: isFa ? '۴' : '4',
      label: studioWorkflowStepLabel('export', isFa),
      done: input.exportDone,
    },
  ];
}

export function describeActiveWorkflowStep(
  step: StudioWorkflowStepId,
  isFa: boolean,
): string {
  return studioWorkflowStepDescription(step, isFa);
}

export {
  deriveStudioWorkflowStep,
  shouldClearWorkflowStepOverride,
  studioWorkflowStepDescription,
  studioWorkflowStepLabel,
};
export type { HeaderWorkflowStepItem };
