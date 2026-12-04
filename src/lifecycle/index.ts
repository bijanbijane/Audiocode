import { IncrementalSha256 } from '../utils/StreamingSha256';

export const AVAPARDAZ_VERSION_CONTRACT = {
  appVersion: '2.4.0',
  projectSchemaVersion: 2,
  backupFormatVersion: 'avp-backup-v1',
} as const;

export interface PersistedProjectEnvelope {
  readonly schemaVersion: number;
  readonly projectSchemaVersion: number;
  readonly appVersion: string;
  readonly projectId: string;
  readonly projectName: string;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
  readonly sourceAudioRef: {
    readonly sourceAudioId: string;
    readonly sourceAudioHash: string;
    readonly fileName: string;
    readonly sampleRate: number;
  } | null;
  readonly transcriptVersions: readonly Record<string, unknown>[];
  readonly edlSnapshot: unknown;
}

export interface ShellOfflineVerificationReport {
  readonly offlineStartupReady: boolean;
  readonly serviceWorkerRegistered: boolean;
  readonly wasmAssetsCached: boolean;
  readonly localModelInstalled: boolean;
  readonly verifiedAssets: readonly string[];
  readonly missingAssets: readonly string[];
  readonly note: string;
}

export interface StorageBreakdownReport {
  readonly storageApiAvailable: boolean;
  readonly estimatedUsageBytes: number | null;
  readonly estimatedQuotaBytes: number | null;
  readonly measuredInstalledModelBytes: number;
  readonly measuredProjectMetadataBytes: number;
  readonly measuredTempRenderBytes: number;
  readonly measuredPartialModelBytes: number;
  readonly measuredRecoverableCheckpointCount: number;
}

export class AppUpdateAndShellManager {
  public static async verifyActualOfflineReadiness(params: {
    readonly serviceWorkerRegistered: boolean;
    readonly criticalAssets: readonly string[];
    readonly hasCachedAsset: (assetPath: string) => Promise<boolean>;
    readonly wasmAssetsCached: boolean;
    readonly localModelInstalled: boolean;
  }): Promise<ShellOfflineVerificationReport> {
    const verifiedAssets: string[] = [];
    const missingAssets: string[] = [];

    for (const asset of params.criticalAssets) {
      const ok = await params.hasCachedAsset(asset).catch(() => false);
      if (ok) {
        verifiedAssets.push(asset);
      } else {
        missingAssets.push(asset);
      }
    }

    const offlineStartupReady =
      params.serviceWorkerRegistered &&
      params.wasmAssetsCached &&
      params.localModelInstalled &&
      missingAssets.length === 0;

    return {
      offlineStartupReady,
      serviceWorkerRegistered: params.serviceWorkerRegistered,
      wasmAssetsCached: params.wasmAssetsCached,
      localModelInstalled: params.localModelInstalled,
      verifiedAssets,
      missingAssets,
      note: offlineStartupReady
        ? 'Service Worker, shell assets, WASM assets, and local ONNX weights verified for offline execution.'
        : 'One or more offline prerequisites (SW cache or installed ONNX weights) are missing.',
    };
  }
}

export class StorageAndDiagnosticsManager {
  public static async inspectStorage(params: {
    readonly installedModelBytes: number;
    readonly projectMetadataBytes: number;
    readonly tempRenderBytes: number;
    readonly partialModelBytes: number;
    readonly recoverableCheckpointCount: number;
  }): Promise<StorageBreakdownReport> {
    let storageApiAvailable = false;
    let estimatedUsageBytes: number | null = null;
    let estimatedQuotaBytes: number | null = null;

    if (
      typeof navigator !== 'undefined' &&
      navigator.storage &&
      typeof navigator.storage.estimate === 'function'
    ) {
      storageApiAvailable = true;
      try {
        const estimate = await navigator.storage.estimate();
        estimatedUsageBytes = typeof estimate.usage === 'number' ? estimate.usage : null;
        estimatedQuotaBytes = typeof estimate.quota === 'number' ? estimate.quota : null;
      } catch {
        // ignore estimation errors
      }
    }

    return {
      storageApiAvailable,
      estimatedUsageBytes,
      estimatedQuotaBytes,
      measuredInstalledModelBytes: params.installedModelBytes,
      measuredProjectMetadataBytes: params.projectMetadataBytes,
      measuredTempRenderBytes: params.tempRenderBytes,
      measuredPartialModelBytes: params.partialModelBytes,
      measuredRecoverableCheckpointCount: params.recoverableCheckpointCount,
    };
  }
}

interface BackupPackageDocument {
  readonly formatVersion: string;
  readonly mode: 'METADATA_ONLY' | 'COMPLETE_PACKAGE';
  readonly project: PersistedProjectEnvelope;
  readonly payloadSha256Hex: string;
  readonly embeddedAssetsBase64?: Record<string, string>;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export class ProjectBackupAndRestore {
  public static async createBackup(params: {
    readonly project: PersistedProjectEnvelope;
    readonly mode: 'METADATA_ONLY' | 'COMPLETE_PACKAGE';
    readonly selectedAudioAssets?: Record<string, Uint8Array>;
  }): Promise<{
    readonly ok: boolean;
    readonly packageJson?: string;
    readonly fileName?: string;
    readonly error?: string;
  }> {
    try {
      const embeddedAssetsBase64: Record<string, string> | undefined =
        params.mode === 'COMPLETE_PACKAGE' && params.selectedAudioAssets
          ? Object.fromEntries(
              Object.entries(params.selectedAudioAssets).map(([name, bytes]) => [
                name,
                bytesToBase64(bytes),
              ]),
            )
          : undefined;

      const projectJson = JSON.stringify(params.project);
      const payloadSha256Hex = new IncrementalSha256()
        .update(new TextEncoder().encode(projectJson))
        .digestHex();

      const pkg: BackupPackageDocument = {
        formatVersion: AVAPARDAZ_VERSION_CONTRACT.backupFormatVersion,
        mode: params.mode,
        project: params.project,
        payloadSha256Hex,
        embeddedAssetsBase64,
      };

      const safeName = (params.project.projectName || 'avapardaz-project')
        .replace(/[^a-zA-Z0-9._-]+/g, '-')
        .slice(0, 48);

      return {
        ok: true,
        packageJson: JSON.stringify(pkg, null, 2),
        fileName: `${safeName}-${params.mode.toLowerCase()}.avp.json`,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  public static async restoreBackup(params: {
    readonly backupJson: string;
    readonly existingProjectIds: readonly string[];
    readonly allowOverwriteExisting: boolean;
  }): Promise<{
    readonly ok: boolean;
    readonly restoredProject?: PersistedProjectEnvelope;
    readonly embeddedAssets?: Record<string, Uint8Array>;
    readonly error?: string;
  }> {
    try {
      const parsed = JSON.parse(params.backupJson) as Partial<BackupPackageDocument>;
      if (
        !parsed ||
        parsed.formatVersion !== AVAPARDAZ_VERSION_CONTRACT.backupFormatVersion ||
        !parsed.project ||
        typeof parsed.payloadSha256Hex !== 'string'
      ) {
        return { ok: false, error: 'Invalid or unsupported AVAPARDAZ backup format.' };
      }

      const recomputedSha = new IncrementalSha256()
        .update(new TextEncoder().encode(JSON.stringify(parsed.project)))
        .digestHex();
      if (recomputedSha !== parsed.payloadSha256Hex.toLowerCase()) {
        return { ok: false, error: 'Backup payload SHA-256 verification failed.' };
      }

      if (
        !params.allowOverwriteExisting &&
        params.existingProjectIds.includes(parsed.project.projectId)
      ) {
        return {
          ok: false,
          error: `Project ${parsed.project.projectId} already exists; overwrite disabled.`,
        };
      }

      const embeddedAssets: Record<string, Uint8Array> | undefined =
        parsed.embeddedAssetsBase64
          ? Object.fromEntries(
              Object.entries(parsed.embeddedAssetsBase64).map(([k, v]) => [k, base64ToBytes(v)]),
            )
          : undefined;

      return {
        ok: true,
        restoredProject: parsed.project,
        embeddedAssets,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}

export * from './LocalModelLifecycleManager';
export * from './BrowserPersianModelInstaller';
export * from './ModelRepositoryContracts';
export * from './ModelLifecycleStateMachine';
export * from './CanonicalModelProvenance';
