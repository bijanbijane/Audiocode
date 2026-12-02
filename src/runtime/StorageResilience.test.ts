import assert from 'node:assert/strict';
import test from 'node:test';

import {
  deriveStorageHealth,
  deriveStoragePressure,
  isSafeToReclaim,
  preflightStorageWrite,
} from './StorageResilience';
import type { StorageCapabilities } from './StorageFoundation';

const indexedCapabilities: StorageCapabilities = {
  indexedDb: 'SUPPORTED_OPERATIONAL',
  opfs: 'SUPPORTED_OPERATIONAL',
  storageEstimate: {
    supported: true,
    status: 'SUPPORTED_OPERATIONAL',
    usageBytes: 50,
    quotaBytes: 100,
    remainingBytes: 50,
  },
  persistentStorageRequest: 'SUPPORTED_UNVERIFIED',
  worker: 'SUPPORTED_UNVERIFIED',
  fileSystemAccess: 'UNSUPPORTED',
};

test('Quota pressure levels distinguish normal, warning, critical, and exhausted', () => {
  assert.equal(deriveStoragePressure({
    supported: true,
    status: 'SUPPORTED_OPERATIONAL',
    usageBytes: 10,
    quotaBytes: 100,
    remainingBytes: 90,
  }), 'NORMAL');
  assert.equal(deriveStoragePressure({
    supported: true,
    status: 'SUPPORTED_OPERATIONAL',
    usageBytes: 88,
    quotaBytes: 100,
    remainingBytes: 12,
  }), 'WARNING');
  assert.equal(deriveStoragePressure({
    supported: true,
    status: 'SUPPORTED_OPERATIONAL',
    usageBytes: 98,
    quotaBytes: 100,
    remainingBytes: 2,
  }), 'CRITICAL');
  assert.equal(deriveStoragePressure({
    supported: true,
    status: 'SUPPORTED_OPERATIONAL',
    usageBytes: 100,
    quotaBytes: 100,
    remainingBytes: 0,
  }), 'EXHAUSTED');
  assert.equal(deriveStoragePressure({
    supported: false,
    status: 'UNSUPPORTED',
    usageBytes: null,
    quotaBytes: null,
    remainingBytes: null,
  }), 'UNKNOWN');
});

test('Preflight distinguishes sufficient, insufficient, unknown, and unavailable writes', () => {
  const estimate = {
    supported: true,
    status: 'SUPPORTED_OPERATIONAL' as const,
    usageBytes: 50,
    quotaBytes: 100,
    remainingBytes: 50,
  };
  assert.equal(preflightStorageWrite({
    requiredBytes: 10,
    safetyMarginBytes: 5,
    estimate,
    providerAvailable: true,
  }).decision, 'SUFFICIENT');
  assert.equal(preflightStorageWrite({
    requiredBytes: 60,
    safetyMarginBytes: 5,
    estimate,
    providerAvailable: true,
  }).decision, 'INSUFFICIENT');
  assert.equal(preflightStorageWrite({
    requiredBytes: 10,
    estimate: { ...estimate, remainingBytes: null },
    providerAvailable: true,
  }).decision, 'UNKNOWN');
  assert.equal(preflightStorageWrite({
    requiredBytes: 10,
    estimate,
    providerAvailable: false,
  }).decision, 'PROVIDER_UNAVAILABLE');
});

test('Provider health distinguishes corruption and recovery from temporary degradation', () => {
  assert.equal(deriveStorageHealth({
    capabilities: indexedCapabilities,
    pressure: 'NORMAL',
  }), 'HEALTHY');
  assert.equal(deriveStorageHealth({
    capabilities: indexedCapabilities,
    pressure: 'NORMAL',
    readFailed: true,
  }), 'READ_ONLY');
  assert.equal(deriveStorageHealth({
    capabilities: indexedCapabilities,
    pressure: 'NORMAL',
    corruptionDetected: true,
  }), 'CORRUPTED');
  assert.equal(deriveStorageHealth({
    capabilities: indexedCapabilities,
    pressure: 'NORMAL',
    recoveryRequired: true,
  }), 'RECOVERY_REQUIRED');
  assert.equal(deriveStorageHealth({
    capabilities: indexedCapabilities,
    pressure: 'EXHAUSTED',
  }), 'CRITICAL_CAPACITY');
});

test('Reclamation is allowed only for verified disposable temporary artifacts', () => {
  const safe = {
    artifactId: 'tmp-1',
    ownerProjectId: null,
    referencedByActiveProject: false,
    referencedByCheckpoint: false,
    referencedByHistory: false,
    referencedByRecovery: false,
    referencedByBackupOrRestore: false,
    explicitlyDisposable: true,
    temporaryArtifact: true,
  };
  assert.equal(isSafeToReclaim(safe), true);
  assert.equal(isSafeToReclaim({
    ...safe,
    referencedByCheckpoint: true,
  }), false);
  assert.equal(isSafeToReclaim({
    ...safe,
    explicitlyDisposable: false,
  }), false);
});
