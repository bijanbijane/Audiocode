/**
 * AUDIT-011 — pure helpers for Studio project-open orchestration.
 * Extracted from App.tsx so open-project preconditions stay unit-testable
 * without rewriting Import/ASR engines.
 */

export interface ProjectOpenAssetLike {
  readonly id: string;
  readonly name: string;
  readonly contentHash: string;
  readonly container: string;
  readonly fileSizeBytes: number;
}

export interface ProjectOpenSnapshotLike {
  readonly projectName: string;
  readonly sampleRate: number;
  readonly assets: Record<string, ProjectOpenAssetLike | undefined>;
  readonly pcmSources: Record<string, ArrayLike<number> | undefined>;
  readonly tokens: readonly unknown[];
  readonly tracks: readonly { readonly id: string; readonly name: string }[];
}

export interface ProjectOpenReadyPayload {
  readonly ready: true;
  readonly primaryAsset: ProjectOpenAssetLike;
  readonly primaryPcm: ArrayLike<number>;
  readonly durationSec: number;
  readonly importStatus: 'SYNTHETIC_FIXTURE' | 'VALIDATED';
  readonly isDemoFixture: boolean;
  readonly trackNameById: Record<string, string>;
}

export interface ProjectOpenNotReady {
  readonly ready: false;
  readonly reason: 'MISSING_PRIMARY_ASSET' | 'MISSING_PRIMARY_PCM';
}

export type ProjectOpenPreconditions = ProjectOpenReadyPayload | ProjectOpenNotReady;

/**
 * Equal-behavior extraction of the App.tsx open-project gate:
 * require a primary asset AND its PCM buffer before calling workflow.openProject.
 */
export function evaluateProjectOpenPreconditions(
  project: ProjectOpenSnapshotLike,
): ProjectOpenPreconditions {
  const primaryAssetId = Object.keys(project.assets)[0];
  const primaryAsset = primaryAssetId ? project.assets[primaryAssetId] : undefined;
  const primaryPcm = primaryAssetId ? project.pcmSources[primaryAssetId] : undefined;

  if (!primaryAsset) {
    return { ready: false, reason: 'MISSING_PRIMARY_ASSET' };
  }
  if (!primaryPcm) {
    return { ready: false, reason: 'MISSING_PRIMARY_PCM' };
  }

  const sampleRate = project.sampleRate || 48000;
  const isDemo = primaryAsset.container === 'synthetic-pcm';

  return {
    ready: true,
    primaryAsset,
    primaryPcm,
    durationSec: primaryPcm.length / sampleRate,
    importStatus: isDemo ? 'SYNTHETIC_FIXTURE' : 'VALIDATED',
    isDemoFixture: isDemo,
    trackNameById: Object.fromEntries(project.tracks.map((tr) => [tr.id, tr.name])),
  };
}

export function shouldClearWorkflowStepOverride(
  derivedStep: string,
  override: string | null | undefined,
  order: readonly string[] = ['file', 'transcribe', 'review', 'export'],
): boolean {
  if (!override) return false;
  return order.indexOf(derivedStep) > order.indexOf(override);
}
