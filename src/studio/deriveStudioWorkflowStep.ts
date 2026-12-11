import type { StudioWorkflowStepId } from '../components/ReliabilityFailureBanner';

export interface StudioWorkflowProgressInput {
  readonly hasAudioLoaded: boolean;
  readonly hasTranscriptWords: boolean;
  readonly exportDone: boolean;
  /** Explicit user override; when set, wins until cleared. */
  readonly userOverride?: StudioWorkflowStepId | null;
}

/**
 * R2 — derive the active project stage from honest progress flags.
 * Source → Transcribe → Review → Export (ids remain file|transcribe|review|export).
 * After transcript exists, default stage is Review until export completes or the user overrides.
 */
export function deriveStudioWorkflowStep(
  input: StudioWorkflowProgressInput,
): StudioWorkflowStepId {
  if (input.userOverride) return input.userOverride;
  if (!input.hasAudioLoaded) return 'file';
  if (!input.hasTranscriptWords) return 'transcribe';
  if (input.exportDone) return 'export';
  return 'review';
}

export function studioWorkflowStepLabel(
  id: StudioWorkflowStepId,
  isFa: boolean,
): string {
  switch (id) {
    case 'file':
      return isFa ? 'منبع' : 'Source';
    case 'transcribe':
      return isFa ? 'رونویسی' : 'Transcribe';
    case 'review':
      return isFa ? 'بازبینی' : 'Review';
    case 'export':
      return isFa ? 'خروجی' : 'Export';
  }
}

export function studioWorkflowStepDescription(
  id: StudioWorkflowStepId,
  isFa: boolean,
): string {
  switch (id) {
    case 'file':
      return isFa
        ? 'فایل صوتی را وارد کنید و منبع محلی را تأیید کنید.'
        : 'Import audio and confirm the local source.';
    case 'transcribe':
      return isFa
        ? 'با مدل محلی مرورگر رونویسی کنید؛ دانلود مدل فقط با تأیید شما و ذخیره محلی است.'
        : 'Transcribe with the browser-local model; model download requires consent and stays on-device.';
    case 'review':
      return isFa
        ? 'متن و موج صوت را هم‌زمان بازبینی کنید؛ پیشنهادها فقط پس از تأیید اعمال می‌شوند.'
        : 'Review transcript and waveform together; suggestions apply only after you accept them.';
    case 'export':
      return isFa
        ? 'با پیش‌فرض مطمئن خروجی بگیرید؛ تنظیمات پیشرفته اختیاری است.'
        : 'Export with a safe default preset; advanced settings stay optional.';
  }
}
