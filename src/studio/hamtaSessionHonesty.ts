/**
 * Session-honest HAMTA status copy for Studio (does not flip product capability flags).
 */

import { WORD_ALIGNMENT_CAPABILITY } from '../product/WordAlignmentCapability';
import type { AlignmentGranularity } from '../hamta/HamtaAlignmentEngine';
import type { PersianWordToken } from '../contracts/v1_2';

export function buildHamtaSessionStatusNotice(params: {
  readonly isFa: boolean;
  readonly effectiveGranularity: AlignmentGranularity | null | undefined;
  readonly tokens: readonly PersianWordToken[];
  readonly hadCtcEvidence: boolean;
}): string {
  const timed = params.tokens.filter((token) => token.timingValid === true).length;
  const total = params.tokens.length;
  const granularity = params.effectiveGranularity ?? 'TIMING_UNAVAILABLE';

  if (granularity === 'WORD_LEVEL' || granularity === 'TOKEN_LEVEL') {
    return params.isFa
      ? `همتا: زمان‌بندی واژه‌ای فعال (${timed}/${total} واژه با مرز آکوستیک). انتخاب واژه بازه صوت را پخش می‌کند.`
      : `Hamta: word-level timing active (${timed}/${total} words with acoustic bounds). Selecting a word plays its interval.`;
  }

  if (granularity === 'SEGMENT_LEVEL') {
    const base = params.isFa
      ? WORD_ALIGNMENT_CAPABILITY.onboardingMessageFa
      : 'Word-level production alignment is unavailable; current timing is segment-level and word accuracy is not claimed.';
    const ctcHint = params.hadCtcEvidence
      ? ''
      : params.isFa
        ? ' برای مرز واژه‌ای، شواهد CTC معتبر بارگذاری کنید.'
        : ' Load verified CTC evidence for word boundaries.';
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
