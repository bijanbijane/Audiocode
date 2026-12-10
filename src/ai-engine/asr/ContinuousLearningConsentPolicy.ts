/**
 * AC-06-005: ALLOW_AUDIO_RETENTION only on explicit boolean true.
 * missing / null / undefined / false → false (never positive permission).
 */
export function resolveAudioRetentionConsent(value: unknown): boolean {
  return value === true;
}
