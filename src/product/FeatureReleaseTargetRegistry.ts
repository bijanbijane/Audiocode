/**
 * AC-03-007 / AC-03-008 — Machine-readable feature release targets.
 * v1 editor experience hides lab/research surfaces unless lab mode is opted in.
 */

export type FeatureReleaseTarget = 'v1_audition' | 'post_v1_web' | 'internal_lab' | 'disabled';

export interface ProductFeatureRecord {
  readonly featureId: string;
  readonly releaseTarget: FeatureReleaseTarget;
  readonly visibleInV1Editor: boolean;
  readonly requiresLabOptIn: boolean;
}

export const PRODUCT_FEATURE_REGISTRY: readonly ProductFeatureRecord[] = [
  { featureId: 'studio.timeline', releaseTarget: 'v1_audition', visibleInV1Editor: true, requiresLabOptIn: false },
  { featureId: 'studio.local_asr', releaseTarget: 'v1_audition', visibleInV1Editor: true, requiresLabOptIn: false },
  { featureId: 'studio.hamta_align', releaseTarget: 'v1_audition', visibleInV1Editor: true, requiresLabOptIn: false },
  { featureId: 'studio.smart_edit', releaseTarget: 'v1_audition', visibleInV1Editor: true, requiresLabOptIn: false },
  { featureId: 'web.projects_hub', releaseTarget: 'post_v1_web', visibleInV1Editor: false, requiresLabOptIn: false },
  { featureId: 'lab.hamta_benchmark', releaseTarget: 'internal_lab', visibleInV1Editor: false, requiresLabOptIn: true },
  { featureId: 'lab.asr_research', releaseTarget: 'internal_lab', visibleInV1Editor: false, requiresLabOptIn: true },
  { featureId: 'lab.security_sandbox', releaseTarget: 'internal_lab', visibleInV1Editor: false, requiresLabOptIn: true },
  { featureId: 'cloud.asr', releaseTarget: 'disabled', visibleInV1Editor: false, requiresLabOptIn: false },
];

const LAB_TAB_IDS = new Set([
  'shahab',
  'hamta-benchmark',
  'graph',
  'storage',
  'research',
  'security',
  'portal',
]);

export function visibleEditorTabs(labMode: boolean): readonly string[] {
  const base = ['studio'];
  if (!labMode) return base;
  return [...base, ...LAB_TAB_IDS];
}

export function isLabSurfaceVisible(featureId: string, labMode: boolean): boolean {
  const feature = PRODUCT_FEATURE_REGISTRY.find((f) => f.featureId === featureId);
  if (!feature) return false;
  if (feature.releaseTarget === 'disabled') return false;
  if (feature.requiresLabOptIn) return labMode;
  return feature.visibleInV1Editor || labMode;
}
