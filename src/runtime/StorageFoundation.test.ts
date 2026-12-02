import assert from 'node:assert/strict';
import test from 'node:test';

import {
  detectStorageCapabilities,
  inspectStorageCapabilities,
  normalizeStorageError,
  selectStorageProvider,
  StorageFoundationError,
} from './StorageFoundation';
import { projectLibraryStore } from '../projects/projectLibraryStore';

test('Storage foundation detects all required APIs as available', () => {
  const storage = {
    estimate: async () => ({ usage: 10, quota: 100 }),
    persisted: async () => true,
    persist: async () => true,
    getDirectory: async () => ({}),
  };
  const capabilities = detectStorageCapabilities({
    indexedDB: {},
    navigator: { storage },
    Worker: function Worker() {},
    showOpenFilePicker: () => {},
    showSaveFilePicker: () => {},
  });

  assert.equal(capabilities.indexedDb, 'SUPPORTED_UNVERIFIED');
  assert.equal(capabilities.opfs, 'SUPPORTED_UNVERIFIED');
  assert.equal(capabilities.storageEstimate.status, 'SUPPORTED_UNVERIFIED');
  assert.equal(capabilities.persistentStorageRequest, 'SUPPORTED_UNVERIFIED');
  assert.equal(capabilities.worker, 'SUPPORTED_UNVERIFIED');
  assert.equal(capabilities.fileSystemAccess, 'SUPPORTED_UNVERIFIED');
});

test('Storage foundation handles missing APIs and partial capability availability', () => {
  const missing = detectStorageCapabilities({});
  assert.equal(missing.indexedDb, 'UNSUPPORTED');
  assert.equal(missing.opfs, 'UNSUPPORTED');
  assert.equal(missing.storageEstimate.supported, false);
  assert.equal(missing.persistentStorageRequest, 'UNSUPPORTED');

  const indexedOnly = detectStorageCapabilities({ indexedDB: {} });
  assert.equal(indexedOnly.indexedDb, 'SUPPORTED_UNVERIFIED');
  assert.equal(indexedOnly.opfs, 'UNSUPPORTED');
});

test('Provider selection is deterministic and never silently selects memory for authoritative data', () => {
  const indexedOnly = detectStorageCapabilities({ indexedDB: {} });
  const project = selectStorageProvider('PROJECT_METADATA', indexedOnly);
  assert.equal(project.provider, 'INDEXEDDB');
  assert.equal(project.status, 'DEGRADED');

  const missing = detectStorageCapabilities({});
  const source = selectStorageProvider('SOURCE_AUDIO', missing);
  assert.equal(source.provider, 'MEMORY');
  assert.equal(source.status, 'UNAVAILABLE');

  const opfsOnly = detectStorageCapabilities({
    navigator: { storage: { getDirectory: async () => ({}) } },
  });
  const pcm = selectStorageProvider('PCM_BLOCK_CACHE', opfsOnly);
  assert.equal(pcm.provider, 'OPFS');
  assert.equal(pcm.status, 'DEGRADED');
});

test('Storage errors normalize quota, permission, abort, corruption, and unknown failures', () => {
  const quota = normalizeStorageError(new Error('QuotaExceededError'));
  assert.equal(quota.code, 'QUOTA_EXCEEDED');

  const permission = normalizeStorageError(
    Object.assign(new Error('Denied'), { name: 'SecurityError' }),
  );
  assert.equal(permission.code, 'PERMISSION_DENIED');

  const abort = normalizeStorageError(
    Object.assign(new Error('Aborted'), { name: 'AbortError' }),
  );
  assert.equal(abort.code, 'TRANSACTION_ABORTED');

  const corrupt = normalizeStorageError(new Error('Malformed or corrupt stored JSON'));
  assert.equal(corrupt.code, 'CORRUPT_OR_INVALID');

  const unknown = normalizeStorageError(new Error('Unexpected'));
  assert.equal(unknown.code, 'UNKNOWN');

  const existing = new StorageFoundationError(
    'INITIALIZATION_FAILED',
    'Initialization failed.',
  );
  assert.equal(normalizeStorageError(existing), existing);
});

test('Non-browser and unknown environments return unsupported or unverified states', () => {
  const capabilities = detectStorageCapabilities({
    indexedDB: undefined,
    navigator: undefined,
  });
  assert.equal(capabilities.indexedDb, 'UNSUPPORTED');
  assert.equal(capabilities.opfs, 'UNSUPPORTED');
  assert.equal(capabilities.storageEstimate.status, 'UNSUPPORTED');
});

test('Inspection handles synchronous throws, rejected promises, and permission denial', async () => {
  const denied = Object.assign(new Error('Denied'), { name: 'NotAllowedError' });
  const capabilities = await inspectStorageCapabilities({
    indexedDB: {
      open: () => {
        throw denied;
      },
    },
    navigator: {
      storage: {
        getDirectory: async () => {
          throw denied;
        },
        estimate: async () => {
          throw denied;
        },
        persisted: async () => {
          throw denied;
        },
      },
    },
  });

  assert.equal(capabilities.indexedDb, 'PERMISSION_DENIED');
  assert.equal(capabilities.opfs, 'PERMISSION_DENIED');
  assert.equal(capabilities.storageEstimate.status, 'PERMISSION_DENIED');
  assert.equal(capabilities.persistentStorageRequest, 'PERMISSION_DENIED');
});

test('Inspection distinguishes temporarily unavailable APIs from permission denial', async () => {
  const capabilities = await inspectStorageCapabilities({
    indexedDB: {
      open: () => {
        throw new Error('Temporarily unavailable');
      },
    },
    navigator: {
      storage: {
        getDirectory: async () => {
          throw new Error('Temporarily unavailable');
        },
        estimate: async () => {
          throw new Error('Temporarily unavailable');
        },
      },
    },
  });

  assert.equal(capabilities.indexedDb, 'TEMPORARILY_UNAVAILABLE');
  assert.equal(capabilities.opfs, 'TEMPORARILY_UNAVAILABLE');
  assert.equal(capabilities.storageEstimate.status, 'TEMPORARILY_UNAVAILABLE');
});

test('Project library rejects authoritative writes when IndexedDB is unavailable', async () => {
  const selection = projectLibraryStore.getProjectMetadataProviderSelection();
  assert.equal(selection.provider, 'MEMORY');
  assert.equal(selection.status, 'UNAVAILABLE');

  await assert.rejects(
    projectLibraryStore.createProjectFromImportedAudio({
      name: 'Foundation probe',
      file: new File([new Uint8Array([1, 2, 3])], 'probe.wav', { type: 'audio/wav' }),
      detectedContainer: 'wav',
      durationSec: 1,
      sampleRate: 48000,
      tracks: [],
      tokens: [],
      recommendations: [],
      waveformPreviewPeaks: null,
    }),
    (error: unknown) =>
      error instanceof Error &&
      'code' in error &&
      (error as { code?: unknown }).code === 'STORAGE_UNAVAILABLE',
  );
});
