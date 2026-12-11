/**
 * UX-001 — nest engine next-step phases under product stages.
 */
import type { StudioWorkflowStepId } from '../components/ReliabilityFailureBanner';
import type { StudioNextStepPhase } from './studioNextStepProgression';

export function enginePhasesForWorkflowStage(
  stage: StudioWorkflowStepId,
): readonly StudioNextStepPhase[] {
  switch (stage) {
    case 'transcribe':
      return ['SHAHAB_ASR'];
    case 'review':
      return ['HAMTA_ALIGN', 'SMART_EDIT', 'FINAL_CONFIRM'];
    case 'file':
    case 'export':
      return [];
  }
}

export function describeEnginePhaseChip(
  phase: StudioNextStepPhase,
  isFa: boolean,
): string {
  switch (phase) {
    case 'SHAHAB_ASR':
      return isFa ? '۱. رونویسی ASR' : '1. ASR';
    case 'HAMTA_ALIGN':
      return isFa ? '۲. هم‌ترازی همتا' : '2. HAMTA align';
    case 'SMART_EDIT':
      return isFa ? '۳. تدوین هوشمند' : '3. Smart Edit';
    case 'FINAL_CONFIRM':
      return isFa ? '۴. تأیید پیشنهادها' : '4. Confirm cuts';
  }
}
