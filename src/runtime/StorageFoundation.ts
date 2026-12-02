export type StorageCapabilityStatus =
  | 'SUPPORTED_OPERATIONAL'
  | 'SUPPORTED_UNVERIFIED'
  | 'SUPPORTED_DEGRADED'
  | 'UNSUPPORTED'
  | 'PERMISSION_DENIED'
  | 'TEMPORARILY_UNAVAILABLE'
  | 'UNKNOWN';

export type StorageProviderId = 'INDEXEDDB' | 'OPFS' | 'MEMORY';

export interface StorageEstimateSnapshot {
  readonly supported: boolean;
  readonly status: StorageCapabilityStatus;
  readonly usageBytes: number | null;
  readonly quotaBytes: number | null;
  readonly remainingBytes: number | null;
}

export interface StorageCapabilities {
  readonly indexedDb: StorageCapabilityStatus;
  readonly opfs: StorageCapabilityStatus;
  readonly storageEstimate: StorageEstimateSnapshot;
  readonly persistentStorageRequest: StorageCapabilityStatus;
  readonly worker: StorageCapabilityStatus;
  readonly fileSystemAccess: StorageCapabilityStatus;
}

export type StorageProviderPurpose = 'PROJECT_METADATA' | 'SOURCE_AUDIO' | 'PCM_BLOCK_CACHE' | 'RECOVERY_DATA';

export interface StorageProviderSelection {
  readonly provider: StorageProviderId;
  readonly status: 'SELECTED' | 'DEGRADED' | 'UNAVAILABLE';
  readonly capability: StorageCapabilityStatus;
  readonly reason: string;
}

export type StorageFoundationErrorCode =
  | 'STORAGE_UNAVAILABLE'
  | 'QUOTA_EXCEEDED'
  | 'STORAGE_ACCESS_DENIED'
  | 'STORAGE_READ_FAILED'
  | 'STORAGE_WRITE_FAILED'
  | 'STORAGE_DELETE_FAILED'
  | 'STORAGE_TRANSACTION_ABORTED'
  | 'STORAGE_CORRUPTION'
  | 'STORAGE_INTEGRITY_MISMATCH'
  | 'STORAGE_PROVIDER_UNSUPPORTED'
  | 'STORAGE_PROVIDER_DEGRADED'
  | 'STORAGE_PERMISSION_REVOKED'
  | 'STORAGE_INITIALIZATION_FAILED'
  | 'STORAGE_LOCK_CONFLICT'
  | 'STORAGE_CONCURRENCY_CONFLICT'
  | 'STORAGE_TIMEOUT'
  | 'PERMISSION_DENIED'
  | 'TRANSACTION_ABORTED'
  | 'CORRUPT_OR_INVALID'
  | 'UNSUPPORTED'
  | 'PERMISSION_DENIED'
  | 'IO_FAILURE'
  | 'CORRUPT_OR_INVALID'
  | 'INITIALIZATION_FAILED'
  | 'UNKNOWN';

export class StorageFoundationError extends Error {
  readonly code: StorageFoundationErrorCode;
  readonly original: unknown;

  constructor(code: StorageFoundationErrorCode, message: string, original?: unknown) {
    super(message);
    this.name = 'StorageFoundationError';
    this.code = code;
    this.original = original;
  }
}

export interface StorageFoundationEnvironment {
  readonly indexedDB?: unknown;
  readonly navigator?: {
    readonly storage?: {
      readonly estimate?: () => Promise<{ usage?: number; quota?: number }>;
      readonly persisted?: () => Promise<boolean>;
      readonly persist?: () => Promise<boolean>;
      readonly getDirectory?: () => Promise<unknown>;
    };
  };
  readonly Worker?: unknown;
  readonly showOpenFilePicker?: unknown;
  readonly showSaveFilePicker?: unknown;
}

function getEnvironment(overrides?: StorageFoundationEnvironment): StorageFoundationEnvironment {
  if (overrides) return overrides;
  const browserGlobal = globalThis as StorageFoundationEnvironment & {
    navigator?: StorageFoundationEnvironment['navigator'];
  };
  return browserGlobal;
}

function permissionStatus(error: unknown): boolean {
  const name =
    error && typeof error === 'object' && 'name' in error
      ? String((error as { name?: unknown }).name)
      : '';
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String((error as { code?: unknown }).code)
      : '';
  return name === 'NotAllowedError' ||
    name === 'SecurityError' ||
    code === 'STORAGE_PERMISSION_DENIED';
}

export function normalizeStorageError(error: unknown): StorageFoundationError {
  if (error instanceof StorageFoundationError) return error;
  const name =
    error && typeof error === 'object' && 'name' in error
      ? String((error as { name?: unknown }).name)
      : '';
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : 'Storage operation failed.';

  if (name === 'QuotaExceededError' || /quota/i.test(message)) {
    return new StorageFoundationError('QUOTA_EXCEEDED', 'Browser storage quota exceeded.', error);
  }
  if (permissionStatus(error)) {
    return new StorageFoundationError('PERMISSION_DENIED', 'Storage permission was denied.', error);
  }
  if (name === 'AbortError' || name === 'TransactionInactiveError' || /abort/i.test(message)) {
    return new StorageFoundationError('TRANSACTION_ABORTED', 'Storage transaction was aborted.', error);
  }
  if (/corrupt|invalid|malformed/i.test(message)) {
    return new StorageFoundationError('CORRUPT_OR_INVALID', 'Stored data is corrupt or invalid.', error);
  }
  if (name === 'NotFoundError' || name === 'InvalidStateError') {
    return new StorageFoundationError('IO_FAILURE', 'Storage operation failed due to an unavailable resource.', error);
  }
  return new StorageFoundationError('UNKNOWN', 'Unexpected storage failure.', error);
}

export function detectStorageCapabilities(
  overrides?: StorageFoundationEnvironment,
): StorageCapabilities {
  const env = getEnvironment(overrides);
  const indexedDb = env.indexedDB ? 'SUPPORTED_UNVERIFIED' : 'UNSUPPORTED';

  const storage = env.navigator?.storage;
  const opfs = storage && typeof storage.getDirectory === 'function'
    ? 'SUPPORTED_UNVERIFIED'
    : 'UNSUPPORTED';

  let storageEstimate: StorageEstimateSnapshot;
  if (!storage || typeof storage.estimate !== 'function') {
    storageEstimate = {
      supported: false,
      status: 'UNSUPPORTED',
      usageBytes: null,
      quotaBytes: null,
      remainingBytes: null,
    };
  } else {
    storageEstimate = {
      supported: true,
      status: 'SUPPORTED_UNVERIFIED',
      usageBytes: null,
      quotaBytes: null,
      remainingBytes: null,
    };
  }

  const persistentStorageRequest =
    storage &&
    typeof storage.persist === 'function' &&
    typeof storage.persisted === 'function'
      ? 'SUPPORTED_UNVERIFIED'
      : 'UNSUPPORTED';

  const worker = typeof env.Worker === 'function'
    ? 'SUPPORTED_UNVERIFIED'
    : 'UNSUPPORTED';

  const fileSystemAccess =
    typeof env.showOpenFilePicker === 'function' &&
    typeof env.showSaveFilePicker === 'function'
      ? 'SUPPORTED_UNVERIFIED'
      : 'UNSUPPORTED';

  return {
    indexedDb,
    opfs,
    storageEstimate,
    persistentStorageRequest,
    worker,
    fileSystemAccess,
  };
}

export async function inspectStorageCapabilities(
  overrides?: StorageFoundationEnvironment,
): Promise<StorageCapabilities> {
  const detected = detectStorageCapabilities(overrides);
  const env = getEnvironment(overrides);
  let indexedDbStatus: StorageCapabilityStatus = detected.indexedDb;

  if (env.indexedDB && typeof (env.indexedDB as { open?: unknown }).open === 'function') {
    try {
      await new Promise<void>((resolve, reject) => {
        const open = (env.indexedDB as { open: (name: string, version?: number) => IDBOpenDBRequest }).open;
        const req = open.call(env.indexedDB, '__avapardaz_capability_probe__', 1);
        req.onsuccess = async () => {
          req.result.close();
          try {
            await indexedDBDeleteDatabase(req.result.name, env.indexedDB);
            resolve();
          } catch (error) {
            reject(error);
          }
        };
        req.onerror = () => reject(req.error ?? new Error('IndexedDB probe failed.'));
        req.onblocked = () => reject(new Error('IndexedDB probe was blocked.'));
      });
      indexedDbStatus = 'SUPPORTED_OPERATIONAL';
    } catch (error) {
      indexedDbStatus = permissionStatus(error)
        ? 'PERMISSION_DENIED'
        : 'TEMPORARILY_UNAVAILABLE';
    }
  }

  const storage = env.navigator?.storage;
  let opfsStatus: StorageCapabilityStatus = detected.opfs;
  if (storage && typeof storage.getDirectory === 'function') {
    try {
      await storage.getDirectory();
      opfsStatus = 'SUPPORTED_OPERATIONAL';
    } catch (error) {
      opfsStatus = permissionStatus(error)
        ? 'PERMISSION_DENIED'
        : 'TEMPORARILY_UNAVAILABLE';
    }
  }

  let storageEstimate = detected.storageEstimate;
  if (storage && typeof storage.estimate === 'function') {
    try {
      const estimate = await storage.estimate();
      const usageBytes =
        typeof estimate.usage === 'number' && Number.isFinite(estimate.usage)
          ? Math.max(0, Math.trunc(estimate.usage))
          : null;
      const quotaBytes =
        typeof estimate.quota === 'number' && Number.isFinite(estimate.quota)
          ? Math.max(0, Math.trunc(estimate.quota))
          : null;
      storageEstimate = {
        supported: true,
        status: 'SUPPORTED_OPERATIONAL',
        usageBytes,
        quotaBytes,
        remainingBytes:
          usageBytes !== null && quotaBytes !== null
            ? Math.max(0, quotaBytes - usageBytes)
            : null,
      };
    } catch (error) {
      storageEstimate = {
        supported: false,
        status: permissionStatus(error)
          ? 'PERMISSION_DENIED'
          : 'TEMPORARILY_UNAVAILABLE',
        usageBytes: null,
        quotaBytes: null,
        remainingBytes: null,
      };
    }
  }

  let persistentStatus: StorageCapabilityStatus = detected.persistentStorageRequest;
  if (storage && typeof storage.persisted === 'function') {
    try {
      await storage.persisted();
      persistentStatus = 'SUPPORTED_UNVERIFIED';
    } catch (error) {
      persistentStatus = permissionStatus(error)
        ? 'PERMISSION_DENIED'
        : 'TEMPORARILY_UNAVAILABLE';
    }
  }

  return {
    ...detected,
    indexedDb: indexedDbStatus,
    opfs: opfsStatus,
    storageEstimate,
    persistentStorageRequest: persistentStatus,
  };
}

export function selectStorageProvider(
  purpose: StorageProviderPurpose,
  capabilities: StorageCapabilities,
): StorageProviderSelection {
  if (purpose === 'PROJECT_METADATA' || purpose === 'SOURCE_AUDIO') {
    if (
      capabilities.indexedDb === 'SUPPORTED_OPERATIONAL' ||
      capabilities.indexedDb === 'SUPPORTED_UNVERIFIED'
    ) {
      return {
        provider: 'INDEXEDDB',
        status: capabilities.indexedDb === 'SUPPORTED_OPERATIONAL' ? 'SELECTED' : 'DEGRADED',
        capability: capabilities.indexedDb,
        reason: 'IndexedDB is the existing transactional provider for project records and source blobs.',
      };
    }
    return {
      provider: 'MEMORY',
      status: 'UNAVAILABLE',
      capability: capabilities.indexedDb,
      reason: 'No safe durable provider is available for authoritative project writes.',
    };
  }

  if (
    capabilities.opfs === 'SUPPORTED_OPERATIONAL' ||
    capabilities.opfs === 'SUPPORTED_UNVERIFIED'
  ) {
    return {
      provider: 'OPFS',
      status: capabilities.opfs === 'SUPPORTED_OPERATIONAL' ? 'SELECTED' : 'DEGRADED',
      capability: capabilities.opfs,
      reason: 'OPFS is the existing file-oriented provider for PCM blocks and recovery assets.',
    };
  }

  return {
    provider: 'MEMORY',
    status: 'UNAVAILABLE',
    capability: capabilities.opfs,
    reason: 'OPFS is unavailable; this provider cannot make PCM or recovery writes durable.',
  };
}

async function indexedDBDeleteDatabase(name: string, databaseApi?: unknown): Promise<void> {
  const api = (databaseApi ?? (
    typeof indexedDB !== 'undefined' ? indexedDB : undefined
  )) as { deleteDatabase?: (name: string) => IDBOpenDBRequest } | undefined;
  if (!api || typeof api.deleteDatabase !== 'function') return;
  const deleteDatabase = api.deleteDatabase.bind(api);
  await new Promise<void>((resolve, reject) => {
    const req = deleteDatabase(name);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error ?? new Error('IndexedDB probe cleanup failed.'));
    req.onblocked = () => reject(new Error('IndexedDB probe cleanup was blocked.'));
  });
}
