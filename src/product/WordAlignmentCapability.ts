/**
 * AC-03-004 — Word-level alignment is not a production claim without verified CTC/transducer weights.
 */

export const WORD_ALIGNMENT_CAPABILITY = {
  findingId: 'AC-03-004',
  status: 'CLOSED_WITH_LIMIT' as const,
  supportsWordTimestamps: false,
  productionGranularity: 'SEGMENT_LEVEL' as const,
  reason:
    'No redistributable Persian CTC/transducer alignment weights are bundled. Product timing stays segment-level until a checksummed licensed artifact is installed.',
  onboardingMessageFa:
    'هم‌ترازی سطح واژه تولیدی در دسترس نیست؛ زمان‌بندی فعلی قطعه‌ای است و دقت واژه‌ای ادعا نمی‌شود.',
} as const;

export function productionSupportsWordTimestamps(weightsPresent: boolean): boolean {
  return weightsPresent && WORD_ALIGNMENT_CAPABILITY.supportsWordTimestamps;
}

/** Honest: bundled product flag stays false even if a caller claims weights, until the flag is intentionally flipped with an artifact. */
export function advertisedWordTimestampSupport(): boolean {
  return WORD_ALIGNMENT_CAPABILITY.supportsWordTimestamps;
}
