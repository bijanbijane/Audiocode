/**
 * Engine III Persian smoke fixtures — synthetic, deterministic cases for
 * detection coverage. Not a substitute for the human-reviewed precision/recall
 * corpus (roadmap E3-G08); these guard regressions on known filler / repetition /
 * false-start / self-correction patterns.
 */

export interface PersianEngineIiiSmokeCase {
  readonly id: string;
  readonly descriptionFa: string;
  readonly tokens: readonly {
    readonly id: string;
    readonly text: string;
    readonly startSec: number;
    readonly endSec: number;
  }[];
  readonly speechSpansSec: readonly { readonly startSec: number; readonly endSec: number }[];
  readonly durationSec: number;
  /** At least one of these event categories must be detected. */
  readonly expectEventCategories: readonly string[];
  /** Optional EDL operations that must appear after generateEdl. */
  readonly expectEdlOperations?: readonly string[];
}

export const PERSIAN_ENGINE_III_SMOKE_CASES: readonly PersianEngineIiiSmokeCase[] = [
  {
    id: 'filler-emm',
    descriptionFa: 'پرکنندهٔ «امم» بین واژه‌های معنادار',
    tokens: [
      { id: 't1', text: 'سلام', startSec: 0.2, endSec: 0.6 },
      { id: 't2', text: 'امم', startSec: 0.7, endSec: 0.95 },
      { id: 't3', text: 'دوستان', startSec: 1.1, endSec: 1.6 },
    ],
    speechSpansSec: [
      { startSec: 0.2, endSec: 0.6 },
      { startSec: 0.7, endSec: 0.95 },
      { startSec: 1.1, endSec: 1.6 },
    ],
    durationSec: 2.0,
    expectEventCategories: ['FILLER'],
  },
  {
    id: 'word-repetition-man',
    descriptionFa: 'تکرار تصادفی «من من»',
    tokens: [
      { id: 't1', text: 'من', startSec: 0.2, endSec: 0.45 },
      { id: 't2', text: 'من', startSec: 0.5, endSec: 0.75 },
      { id: 't3', text: 'رفتم', startSec: 0.85, endSec: 1.3 },
    ],
    speechSpansSec: [
      { startSec: 0.2, endSec: 0.75 },
      { startSec: 0.85, endSec: 1.3 },
    ],
    durationSec: 1.6,
    expectEventCategories: ['WORD_REPETITION'],
  },
  {
    id: 'stutter-syllable',
    descriptionFa: 'تپق هجایی «م م من»',
    tokens: [
      { id: 't1', text: 'م', startSec: 0.2, endSec: 0.35 },
      { id: 't2', text: 'م', startSec: 0.4, endSec: 0.55 },
      { id: 't3', text: 'من', startSec: 0.6, endSec: 0.95 },
      { id: 't4', text: 'می‌خواهم', startSec: 1.0, endSec: 1.5 },
    ],
    speechSpansSec: [
      { startSec: 0.2, endSec: 0.35 },
      { startSec: 0.4, endSec: 0.55 },
      { startSec: 0.6, endSec: 1.5 },
    ],
    durationSec: 2.0,
    expectEventCategories: ['SYLLABLE_REPETITION', 'STUTTER'],
    expectEdlOperations: ['REVIEW_FALSE_START'],
  },
  {
    id: 'self-correction',
    descriptionFa: 'اصلاح درجا «قرار بود نه یعنی فردا»',
    tokens: [
      { id: 't1', text: 'قرار', startSec: 0.2, endSec: 0.5 },
      { id: 't2', text: 'بود', startSec: 0.52, endSec: 0.8 },
      { id: 't3', text: 'نه', startSec: 0.85, endSec: 1.05 },
      { id: 't4', text: 'یعنی', startSec: 1.1, endSec: 1.35 },
      { id: 't5', text: 'فردا', startSec: 1.4, endSec: 1.8 },
      { id: 't6', text: 'می‌ریم', startSec: 1.85, endSec: 2.25 },
    ],
    speechSpansSec: [{ startSec: 0.2, endSec: 2.25 }],
    durationSec: 2.5,
    expectEventCategories: ['SELF_CORRECTION', 'FALSE_START'],
    expectEdlOperations: ['REVIEW_SELF_CORRECTION', 'REVIEW_FALSE_START'],
  },
];
