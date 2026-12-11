import type { AudioAsset } from '../../contracts/v1_2';
import type { WordDeletionDecision } from './WordDeletionTypes';

/**
 * Working-session DSP (redact / denoise / similar) may replace decoded pcmSources
 * and refresh peak pyramids, but must never rebind the import source identity that
 * soft-delete decisions and WordDeletionService are keyed on.
 *
 * IndexedDB audio blobs remain the immutable original; pcmSources is a mutable mirror.
 */
export function preserveImportSourceIdentityOnAsset(
  asset: AudioAsset,
  patch: Partial<AudioAsset>,
): AudioAsset {
  return {
    ...asset,
    ...patch,
    id: asset.id,
    contentHash: asset.contentHash,
    partialFingerprint: asset.partialFingerprint,
    contentVersion: asset.contentVersion,
  };
}

export function softDeleteDecisionsBoundToImportHash(params: {
  readonly decisions: readonly WordDeletionDecision[];
  readonly importContentHash: string;
}): boolean {
  if (!params.importContentHash) return false;
  return params.decisions.every(
    (decision) => decision.sourceAudioHash === params.importContentHash,
  );
}

/**
 * After working-PCM DSP, soft-delete decisions must still match the import hash
 * (not a rehash of the mutated mirror buffer).
 */
export function assertSoftDeleteSurvivesWorkingPcmDsp(params: {
  readonly beforeAsset: AudioAsset;
  readonly afterAsset: AudioAsset;
  readonly decisions: readonly WordDeletionDecision[];
}): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  if (params.afterAsset.id !== params.beforeAsset.id) {
    return { ok: false, reason: 'ASSET_ID_REBOUND' };
  }
  if (params.afterAsset.contentHash !== params.beforeAsset.contentHash) {
    return { ok: false, reason: 'CONTENT_HASH_REBOUND' };
  }
  if (params.afterAsset.partialFingerprint !== params.beforeAsset.partialFingerprint) {
    return { ok: false, reason: 'PARTIAL_FINGERPRINT_REBOUND' };
  }
  if (params.afterAsset.contentVersion !== params.beforeAsset.contentVersion) {
    return { ok: false, reason: 'CONTENT_VERSION_REBOUND' };
  }
  if (
    !softDeleteDecisionsBoundToImportHash({
      decisions: params.decisions,
      importContentHash: params.afterAsset.contentHash,
    })
  ) {
    return { ok: false, reason: 'DECISION_HASH_MISMATCH' };
  }
  return { ok: true };
}
