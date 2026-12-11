/**
 * Studio primary CTA progression (SHAHAB → HAMTA → Smart Edit → final confirm).
 *
 * UX-001: Header Source→Export stages stay primary. These engine phases are
 * nested sub-steps under Transcribe/Review (shown in stage coach), not a
 * competing top-level progress model.
 */

export type StudioNextStepPhase =
  | 'SHAHAB_ASR'
  | 'HAMTA_ALIGN'
  | 'SMART_EDIT'
  | 'FINAL_CONFIRM';

export interface StudioNextStepLabels {
  readonly buttonFa: string;
  readonly buttonEn: string;
  readonly ariaFa: string;
  readonly ariaEn: string;
  readonly titleFa: string;
  readonly titleEn: string;
  readonly helperFa: string;
  readonly helperEn: string;
}

/** Infer phase from durable workflow evidence (hydrate / reopen). */
export function resolveStudioNextStepPhase(input: {
  readonly tokenCount: number;
  readonly hamtaStatus: string | null | undefined;
  readonly hasEdlSnapshot: boolean;
}): StudioNextStepPhase {
  if (input.hasEdlSnapshot) return 'FINAL_CONFIRM';
  if (input.tokenCount <= 0) return 'SHAHAB_ASR';
  if (input.hamtaStatus === 'COMPLETED' || input.hamtaStatus === 'DEGRADED') {
    return 'SMART_EDIT';
  }
  return 'HAMTA_ALIGN';
}

export function labelsForStudioNextStepPhase(
  phase: StudioNextStepPhase,
): StudioNextStepLabels {
  switch (phase) {
    case 'SHAHAB_ASR':
      return {
        buttonFa: 'مرحله بعدی',
        buttonEn: 'Next step',
        ariaFa: 'مرحله بعدی: رونویسی با موتور شهاب',
        ariaEn: 'Next step: transcribe with SHAHAB',
        titleFa: 'موتور شهاب گفتار فارسی شما را به متن تبدیل می‌کند.',
        titleEn: 'SHAHAB converts your Persian speech to text.',
        helperFa: 'موتور شهاب گفتار فارسی شما را به متن تبدیل می‌کند.',
        helperEn: 'SHAHAB converts your Persian speech into text.',
      };
    case 'HAMTA_ALIGN':
      return {
        buttonFa: 'مرحله بعدی · همتا',
        buttonEn: 'Next step · Hamta',
        ariaFa: 'مرحله بعدی: هم‌ترازی متن با صوت توسط موتور همتا',
        ariaEn: 'Next step: align transcript to audio with HAMTA',
        titleFa:
          'موتور همتا متن را با صوت تراز می‌کند. بدون شواهد CTC، زمان‌بندی در سطح بخش (segment) اعلام می‌شود نه واژه قطعی.',
        titleEn:
          'HAMTA aligns transcript to audio. Without CTC evidence, timing is segment-level—not guaranteed word-level.',
        helperFa:
          'متن آماده است؛ هم‌ترازی همتا زمان‌بندی صادقانه می‌سازد (واژه‌ای فقط با شواهد CTC).',
        helperEn:
          'Transcript is ready; HAMTA builds honest timing (word-level only when CTC evidence exists).',
      };
    case 'SMART_EDIT':
      return {
        buttonFa: 'مرحله بعدی · تدوین هوشمند',
        buttonEn: 'Next step · Smart Edit',
        ariaFa: 'مرحله بعدی: تحلیل پیشنهادهای تدوین با موتور سوم',
        ariaEn: 'Next step: run Smart Speech Edit analysis (third engine)',
        titleFa: 'موتور سوم پیشنهادهای تدوین هوشمند را می‌سازد.',
        titleEn: 'The third engine builds Smart Speech Edit proposals.',
        helperFa: 'هم‌ترازی انجام شد؛ مرحله بعد تحلیل پیشنهادهای تدوین هوشمند است.',
        helperEn: 'Alignment is done; next step runs Smart Speech Edit analysis.',
      };
    case 'FINAL_CONFIRM':
      return {
        buttonFa: 'تأیید ویرایش نهایی',
        buttonEn: 'Confirm final edit',
        ariaFa: 'مرحله آخر: تأیید و اعمال پیشنهادهای موتور سوم در بازبینی EDL',
        ariaEn: 'Final step: approve and apply Engine III proposals in EDL review',
        titleFa: 'مرحله آخر تأیید برای ویرایش نهایی است؛ دکمه مرحله بعد دیگر نمایش داده نمی‌شود.',
        titleEn: 'Final step is confirmation for editing; the next-step button is hidden.',
        helperFa:
          'پیشنهادهای موتور سوم آماده است؛ در بازبینی EDL تأیید کنید و «تأیید و اعمال حذف‌ها» را بزنید.',
        helperEn:
          'Engine III proposals are ready; approve them in EDL review, then Confirm and Apply Deletions.',
      };
  }
}

export function isStudioNextStepCtaVisible(phase: StudioNextStepPhase): boolean {
  return phase !== 'FINAL_CONFIRM';
}
