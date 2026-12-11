/**
 * AC-13-011 — Never report acoustic ALIGNED without PCM/CTC evidence.
 * Estimated/text-only paths must be ESTIMATED/UNVERIFIED with real duration measurement.
 */
export type AcousticAlignmentStatus =
  | 'ALIGNED'
  | 'PARTIALLY_ALIGNED'
  | 'ESTIMATED'
  | 'UNVERIFIED'
  | 'UNALIGNED';

export interface AlignmentEvidence {
  readonly hasPcm: boolean;
  readonly hasCtcOrAcousticLattice: boolean;
  readonly alignerSucceeded: boolean;
}

export function resolveAcousticAlignmentStatus(evidence: AlignmentEvidence): AcousticAlignmentStatus {
  if (!evidence.hasPcm || !evidence.hasCtcOrAcousticLattice) {
    return 'ESTIMATED';
  }
  if (!evidence.alignerSucceeded) return 'UNALIGNED';
  return 'ALIGNED';
}

export function assertNoFakeAligned(status: AcousticAlignmentStatus, evidence: AlignmentEvidence): void {
  if (status === 'ALIGNED' && (!evidence.hasPcm || !evidence.hasCtcOrAcousticLattice)) {
    throw new Error('FAKE_ALIGNED_WITHOUT_ACOUSTIC_EVIDENCE');
  }
  if (status === 'ALIGNED' && !evidence.alignerSucceeded) {
    throw new Error('FAKE_ALIGNED_WITHOUT_ALIGNER_SUCCESS');
  }
}

/** Monotonic per-capability duration; forbids hard-coded placeholders. */
export function measureCapabilityDurationMs(work: () => void): number {
  const t0 = performance.now();
  work();
  const ms = performance.now() - t0;
  if (!(ms >= 0) || !Number.isFinite(ms)) {
    throw new Error('DURATION_MEASUREMENT_INVALID');
  }
  return Math.max(0, Number(ms.toFixed(3)));
}

export async function measureCapabilityDurationMsAsync(work: () => Promise<void>): Promise<number> {
  const t0 = performance.now();
  await work();
  const ms = performance.now() - t0;
  if (!(ms >= 0) || !Number.isFinite(ms)) {
    throw new Error('DURATION_MEASUREMENT_INVALID');
  }
  return Math.max(0, Number(ms.toFixed(3)));
}

export const FORBIDDEN_PLACEHOLDER_DURATION_MS = 4;
export const FORBIDDEN_PLACEHOLDER_CONFIDENCE = 0.72;
