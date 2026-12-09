import { SHAHAB_FA_LITE_MANIFEST } from '../asr-core/ShahabModelManifest';

/**
 * AC-04-009: onboarding / hub copy aligned with real SHAHAB/HAMTA capabilities.
 * supportsWordTimestamps=false ⇒ never promise deterministic word-level timing or magic one-click fixes.
 */

export const FORBIDDEN_ONBOARDING_CLAIMS_FA = [
  'کلمات زمان‌بندی‌شده',
  'با یک کلیک اصلاح',
  'متن زمان‌بندی‌شده استخراج و تپق‌ها با یک کلیک',
] as const;

export const FORBIDDEN_ONBOARDING_CLAIMS_EN = [
  'Word-level timed Persian transcript',
  'one-click',
  'magic',
] as const;

export function buildHubWelcomeBody(isFa: boolean): string {
  if (SHAHAB_FA_LITE_MANIFEST.supportsWordTimestamps) {
    return isFa
      ? 'فایل صوتی را بارگذاری کنید تا رونویسی با زمان‌بندی واژه‌ای در صورت پشتیبانی مدل استخراج شود؛ پیشنهادهای تدوین پس از بازبینی انسانی اعمال می‌شوند.'
      : 'Import audio to extract a timed transcript when the model supports word timing; edit suggestions apply only after human review.';
  }
  return isFa
    ? 'فایل صوتی گفتار یا پادکست را بکشید و رها کنید یا انتخاب کنید. رونویسی و زمان‌بندی در سطحی که مدل و شواهد صوتی پشتیبانی می‌کنند انجام می‌شود؛ زمان‌بندی دقیق واژه فقط با مدل/شواهد مناسب در دسترس است و پیشنهادهای تدوین پس از بازبینی و تأیید شما اعمال می‌شوند.'
    : 'Drag and drop or choose a speech/podcast file. Transcription and timing follow what the model and acoustic evidence support; precise word-level timing needs a capable model/evidence path, and edit suggestions apply only after your review and approval.';
}

export function buildHubTranscribeStepDesc(isFa: boolean): string {
  if (SHAHAB_FA_LITE_MANIFEST.supportsWordTimestamps) {
    return isFa ? 'استخراج رونویسی با زمان‌بندی واژه‌ای در صورت پشتیبانی' : 'Word-timed transcript when supported';
  }
  return isFa
    ? 'رونویسی فارسی با زمان‌بندی بخشی یا مشروط (نه وعدهٔ قطعی واژه‌ای)'
    : 'Persian transcript with segment-level or conditional timing (not a guaranteed word clock)';
}

export function assertHonestOnboardingCopy(source: string): void {
  for (const bad of FORBIDDEN_ONBOARDING_CLAIMS_FA) {
    if (source.includes(bad)) {
      throw new Error(`Forbidden onboarding claim present: ${bad}`);
    }
  }
  for (const bad of FORBIDDEN_ONBOARDING_CLAIMS_EN) {
    if (source.includes(bad)) {
      throw new Error(`Forbidden onboarding claim present: ${bad}`);
    }
  }
}
