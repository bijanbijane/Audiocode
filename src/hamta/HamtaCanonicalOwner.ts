/**
 * AC-02-010 — Canonical alignment owner is HAMTA.
 * `ShahabAlignmentEngine` is a compatibility facade that re-exports HAMTA.
 */

export const HAMTA_CANONICAL_ALIGNMENT_OWNER = {
  findingId: 'AC-02-010',
  status: 'CLOSED' as const,
  canonicalModule: 'src/hamta/HamtaAlignmentEngine.ts',
  compatibilityFacade: 'src/shahab/ShahabAlignmentEngine.ts',
  facadePolicy: 'DEPRECATED_COMPAT_REEXPORT' as const,
  migration:
    'Import HamtaAlignmentEngine directly for new code. ShahabAlignmentEngine remains a thin re-export for SHAHAB-025 SDK compatibility.',
} as const;

export function resolveCanonicalAlignmentOwnerModule(
  importPath: string,
): 'HAMTA' | 'SHAHAB_FACADE' | 'UNKNOWN' {
  const p = importPath.replace(/\\/g, '/');
  if (p.includes('/hamta/HamtaAlignmentEngine')) return 'HAMTA';
  if (p.includes('/shahab/ShahabAlignmentEngine')) return 'SHAHAB_FACADE';
  return 'UNKNOWN';
}
