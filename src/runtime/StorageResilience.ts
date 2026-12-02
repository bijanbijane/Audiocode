import type { StorageCapabilities, StorageEstimateSnapshot } from './StorageFoundation';

export type StoragePressureLevel =
  | 'NORMAL'
  | 'LOW'
  | 'WARNING'
  | 'CRITICAL'
  | 'EXHAUSTED'
  | 'UNKNOWN';

export type StorageHealthState =
  | 'INITIALIZING'
  | 'HEALTHY'
  | 'DEGRADED'
  | 'LOW_CAPACITY'
  | 'CRITICAL_CAPACITY'
  | 'READ_ONLY'
  | 'UNAVAILABLE'
  | 'CORRUPTED'
  | 'RECOVERY_REQUIRED'
  | 'UNKNOWN';

export interface StoragePreflightResult {
  readonly decision: 'SUFFICIENT' | 'INSUFFICIENT' | 'UNKNOWN' | 'PROVIDER_UNAVAILABLE';
  readonly pressure: StoragePressureLevel;
  readonly requiredBytes: number;
  readonly remainingBytes: number | null;
  readonly safetyMarginBytes: number;
  readonly reason: string;
}

export interface ReclamationCandidate {
  readonly artifactId: string;
  readonly ownerProjectId: string | null;
  readonly referencedByActiveProject: boolean;
  readonly referencedByCheckpoint: boolean;
  readonly referencedByHistory: boolean;
  readonly referencedByRecovery: boolean;
  readonly referencedByBackupOrRestore: boolean;
  readonly explicitlyDisposable: boolean;
  readonly temporaryArtifact: boolean;
}

export function deriveStoragePressure(
  estimate: StorageEstimateSnapshot,
): StoragePressureLevel {
  if (
    !estimate.supported ||
    estimate.status !== 'SUPPORTED_OPERATIONAL' ||
    estimate.quotaBytes === null ||
    estimate.usageBytes === null
  ) {
    return 'UNKNOWN';
  }
  if (estimate.quotaBytes <= 0) return 'EXHAUSTED';
  const remaining = estimate.remainingBytes ?? Math.max(0, estimate.quotaBytes - estimate.usageBytes);
  if (remaining <= 0) return 'EXHAUSTED';
  const ratio = remaining / estimate.quotaBytes;
  if (ratio <= 0.05) return 'CRITICAL';
  if (ratio <= 0.15) return 'WARNING';
  if (ratio <= 0.30) return 'LOW';
  return 'NORMAL';
}

export function preflightStorageWrite(params: {
  readonly requiredBytes: number;
  readonly estimate: StorageEstimateSnapshot;
  readonly safetyMarginBytes?: number;
  readonly providerAvailable: boolean;
}): StoragePreflightResult {
  const requiredBytes = Math.max(0, Math.trunc(params.requiredBytes));
  const safetyMarginBytes = Math.max(
    0,
    Math.trunc(params.safetyMarginBytes ?? 32 * 1024 * 1024),
  );
  const pressure = deriveStoragePressure(params.estimate);
  if (!params.providerAvailable) {
    return {
      decision: 'PROVIDER_UNAVAILABLE',
      pressure,
      requiredBytes,
      remainingBytes: params.estimate.remainingBytes,
      safetyMarginBytes,
      reason: 'The authoritative storage provider is unavailable.',
    };
  }
  if (params.estimate.remainingBytes === null) {
    return {
      decision: 'UNKNOWN',
      pressure,
      requiredBytes,
      remainingBytes: null,
      safetyMarginBytes,
      reason: 'Browser quota estimates are unavailable or advisory.',
    };
  }
  const needed = requiredBytes + safetyMarginBytes;
  if (params.estimate.remainingBytes < needed) {
    return {
      decision: 'INSUFFICIENT',
      pressure: pressure === 'NORMAL' ? 'WARNING' : pressure,
      requiredBytes,
      remainingBytes: params.estimate.remainingBytes,
      safetyMarginBytes,
      reason: 'Estimated remaining capacity is below the required write and safety margin.',
    };
  }
  return {
    decision: 'SUFFICIENT',
    pressure,
    requiredBytes,
    remainingBytes: params.estimate.remainingBytes,
    safetyMarginBytes,
    reason: 'Estimated capacity is sufficient for the write and safety margin.',
  };
}

export function deriveStorageHealth(params: {
  readonly capabilities: StorageCapabilities;
  readonly pressure: StoragePressureLevel;
  readonly readFailed?: boolean;
  readonly corruptionDetected?: boolean;
  readonly recoveryRequired?: boolean;
}): StorageHealthState {
  if (params.recoveryRequired) return 'RECOVERY_REQUIRED';
  if (params.corruptionDetected) return 'CORRUPTED';
  if (params.readFailed) return 'READ_ONLY';
  if (params.capabilities.indexedDb === 'UNSUPPORTED') return 'UNAVAILABLE';
  if (
    params.capabilities.indexedDb === 'PERMISSION_DENIED' ||
    params.capabilities.indexedDb === 'TEMPORARILY_UNAVAILABLE'
  ) return 'DEGRADED';
  if (params.pressure === 'CRITICAL' || params.pressure === 'EXHAUSTED') {
    return 'CRITICAL_CAPACITY';
  }
  if (params.pressure === 'LOW' || params.pressure === 'WARNING') return 'LOW_CAPACITY';
  if (params.capabilities.indexedDb === 'SUPPORTED_OPERATIONAL') return 'HEALTHY';
  if (params.capabilities.indexedDb === 'SUPPORTED_UNVERIFIED') return 'INITIALIZING';
  return 'UNKNOWN';
}

export function isSafeToReclaim(candidate: ReclamationCandidate): boolean {
  return (
    candidate.explicitlyDisposable &&
    candidate.temporaryArtifact &&
    !candidate.referencedByActiveProject &&
    !candidate.referencedByCheckpoint &&
    !candidate.referencedByHistory &&
    !candidate.referencedByRecovery &&
    !candidate.referencedByBackupOrRestore
  );
}
