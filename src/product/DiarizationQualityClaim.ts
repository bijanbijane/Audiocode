/**
 * AC-03-014 — Diarization quality claims stay fixture-scoped.
 */

export const DIARIZATION_QUALITY_CLAIM = {
  findingId: 'AC-03-014',
  status: 'CLOSED_WITH_LIMIT' as const,
  evidenceClass: 'CONTROLLED_FIXTURE_ONLY' as const,
  generalizesToNaturalSpeech: false,
  message:
    'DER/JER figures, when present, describe controlled fixtures only and are not a claim of general diarization quality.',
} as const;

export function mayPublishGeneralDiarizationQuality(evidenceClass: string): boolean {
  return evidenceClass === 'NATURAL_SPEECH_CORPUS_APPROVED';
}
