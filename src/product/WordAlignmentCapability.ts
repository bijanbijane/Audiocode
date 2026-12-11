/**
 * AC-03-004 — Word-level alignment is not a production claim without verified CTC/transducer weights.
 *
 * Session-level WORD_LEVEL can still appear when Browser FastConformer (single window)
 * hands off real CTC frames to HAMTA, or when the user loads verified CTC evidence.
 * That does not flip this product advertisement flag.
 *
 * For engine-specific *session* eligibility (without advertising product support), see
 * `resolveSessionWordTimingCapability` in `SessionWordTimingCapability.ts`.
 */

export const WORD_ALIGNMENT_CAPABILITY = {
  findingId: 'AC-03-004',
  status: 'CLOSED_WITH_LIMIT' as const,
  supportsWordTimestamps: false,
  productionGranularity: 'SEGMENT_LEVEL' as const,
  reason:
    'No redistributable dedicated Persian CTC/transducer aligner weights are bundled as a product guarantee. Default Studio timing stays segment-level. Session word bounds require Browser FastConformer single-window CTC handoff or a checksummed user-loaded CTC artifact.',
  onboardingMessageFa:
    'هم‌ترازی سطح واژه به‌صورت تضمین محصول در دسترس نیست؛ زمان‌بندی پیش‌فرض قطعه‌ای است و دقت واژه‌ای ادعا نمی‌شود.',
} as const;

export function productionSupportsWordTimestamps(weightsPresent: boolean): boolean {
  return weightsPresent && WORD_ALIGNMENT_CAPABILITY.supportsWordTimestamps;
}

/** Honest: bundled product flag stays false even if a caller claims weights, until the flag is intentionally flipped with an artifact. */
export function advertisedWordTimestampSupport(): boolean {
  return WORD_ALIGNMENT_CAPABILITY.supportsWordTimestamps;
}
