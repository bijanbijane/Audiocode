/**
 * Session-honest HAMTA status copy for Studio (does not flip product capability flags).
 */

import { WORD_ALIGNMENT_CAPABILITY } from '../product/WordAlignmentCapability';
import type { AlignmentGranularity } from '../hamta/HamtaAlignmentEngine';
import type { PersianWordToken } from '../contracts/v1_2';

export type HamtaCtcEvidenceSource = 'USER_JSON' | 'USER_ONNX' | 'ASR_HANDOFF' | 'NONE';

export function buildHamtaSessionStatusNotice(params: {
  readonly isFa: boolean;
  readonly effectiveGranularity: AlignmentGranularity | null | undefined;
  readonly tokens: readonly PersianWordToken[];
  readonly hadCtcEvidence: boolean;
  readonly ctcSource?: HamtaCtcEvidenceSource;
}): string {
  const timed = params.tokens.filter((token) => token.timingValid === true).length;
  const total = params.tokens.length;
  const granularity = params.effectiveGranularity ?? 'TIMING_UNAVAILABLE';
  const source = params.ctcSource ?? (params.hadCtcEvidence ? 'USER_JSON' : 'NONE');

  if (granularity === 'WORD_LEVEL' || granularity === 'TOKEN_LEVEL') {
    const sourceFa =
      source === 'ASR_HANDOFF'
        ? 'از CTC موتور رونویسی مرورگر'
        : source === 'USER_ONNX' || source === 'USER_JSON'
          ? 'از شواهد CTC بارگذاری‌شده'
          : 'با شواهد CTC';
    const sourceEn =
      source === 'ASR_HANDOFF'
        ? 'from browser ASR CTC handoff'
        : source === 'USER_ONNX' || source === 'USER_JSON'
          ? 'from loaded CTC evidence'
          : 'with CTC evidence';
    return params.isFa
      ? `همتا: زمان‌بندی واژه‌ای فعال (${timed}/${total} واژه با مرز آکوستیک، ${sourceFa}). انتخاب واژه بازه صوت را پخش می‌کند.`
      : `Hamta: word-level timing active (${timed}/${total} words with acoustic bounds, ${sourceEn}). Selecting a word plays its interval.`;
  }

  if (granularity === 'SEGMENT_LEVEL') {
    const base = params.isFa
      ? WORD_ALIGNMENT_CAPABILITY.onboardingMessageFa
      : 'Word-level production alignment is unavailable; current timing is segment-level and word accuracy is not claimed.';
    if (params.hadCtcEvidence) {
      return params.isFa
        ? `${base} شواهد CTC وجود داشت اما هم‌ترازی واژه‌ای تأیید نشد؛ زمان‌بندی قطعه‌ای حفظ شد.`
        : `${base} CTC evidence was present but word-level alignment was not verified; segment timing kept.`;
    }
    const ctcHint = params.isFa
      ? ' برای مرز واژه‌ای، رونویسی مرورگر FastConformer تک‌پنجره‌ای یا شواهد CTC تأییدشده لازم است.'
      : ' Word boundaries require Browser FastConformer single-window CTC handoff or verified CTC evidence.';
    return `${base}${ctcHint}`;
  }

  return params.isFa
    ? 'همتا: زمان‌بندی واژه‌ای در دسترس نیست؛ متن بدون مرز آکوستیک دقیق حفظ شد.'
    : 'Hamta: word timing unavailable; transcript kept without acoustic word bounds.';
}

export function durationClassLabel(
  durationClass: PersianWordToken['acousticDurationClass'] | undefined,
  isFa: boolean,
): string {
  switch (durationClass) {
    case 'ELONGATED':
      return isFa ? 'کشیده (آکوستیک)' : 'elongated (acoustic)';
    case 'RAPID':
      return isFa ? 'کوتاه/سریع (آکوستیک)' : 'rapid (acoustic)';
    case 'SHORTENED':
      return isFa ? 'کوتاه‌شده (آکوستیک)' : 'shortened (acoustic)';
    case 'NOMINAL':
      return isFa ? 'مدت معمولی' : 'nominal duration';
    default:
      return '';
  }
}
