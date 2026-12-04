import type {
  ChunkedModelManifest,
  ModelArtifactChunk,
  RangeFetchStream,
} from '../platform/ChunkedModelDelivery';
import { IncrementalSha256 } from '../utils/StreamingSha256';
import {
  formatModelChunkFileName,
  MODEL_ARTIFACT_MANIFEST_FILE,
  MODEL_REPOSITORY_ROOT_DIR,
  ModelArchitecture,
  ModelRepositoryError,
  StoredModelArtifactManifest,
  validateModelPathSegment,
  validateStoredModelArtifactManifest,
} from './ModelRepositoryContracts';

export const MODEL_CHUNK_SIZE_BYTES = 1024 * 1024; // 1 MiB bounded streaming slices
export const MAX_SAFE_MODEL_FILE_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB safety limit

export type LocalModelState =
  | 'MODEL_NOT_INSTALLED'
  | 'MODEL_AVAILABLE'
  | 'MODEL_READY'
  | 'INTEGRITY_FAILURE'
  | 'MODEL_UNAVAILABLE'
  | 'MODEL_REMOVED';

export interface InstalledModelDescriptor {
  readonly modelId: string;
  readonly version: string;
  readonly architecture: ModelArchitecture;
  readonly fileName: string;
  readonly fileSizeBytes: number;
  readonly storageDirectory: string;
  readonly verifiedSha256Hex: string;
  readonly installedAtMs?: number;
  readonly sourceOrigin?: string;
  readonly license?: string;
}

export interface PartialDownloadState {
  readonly modelId: string;
  readonly version: string;
  readonly receivedBytes: number;
  readonly expectedBytes: number;
}

export interface LocalModelLifecycleSnapshot {
  readonly initialized: boolean;
  readonly state: LocalModelState;
  readonly storageBackend: 'OPFS' | 'MEMORY' | 'UNAVAILABLE';
  readonly runtimeReady: boolean;
  readonly activeModel: InstalledModelDescriptor | null;
  readonly previousVerifiedModel: InstalledModelDescriptor | null;
  readonly partialDownload: PartialDownloadState | null;
  readonly lastError: string | null;
}

export interface ModelStreamInstallRequest {
  readonly manifest: {
    readonly modelId: string;
    readonly modelVersion: string;
    readonly architecture: ModelArchitecture;
    readonly fileName: string;
    readonly expectedByteLength: number;
    readonly expectedSha256Hex: string;
  };
  readonly stream: RangeFetchStream;
  readonly chunkSizeBytes?: number;
  readonly sourceOrigin?: string;
  readonly license?: string;
  readonly abortSignal?: AbortSignal;
  readonly onProgress?: (percent: number) => void;
}

export interface ModelLifecycleOperationResult {
  readonly ok: boolean;
  readonly state: LocalModelState;
  readonly snapshot: LocalModelLifecycleSnapshot;
  readonly error?: string;
}

const REGISTRY_META_FILE = 'avapardaz-model-registry.json';
const SHA256_RE = /^[a-f0-9]{64}$/i;

interface StoredRegistryIndex {
  readonly activeDirectory: string | null;
  readonly previousDirectory: string | null;
  readonly activeMeta?: InstalledModelDescriptor | null;
  readonly previousMeta?: InstalledModelDescriptor | null;
}

export function deriveModelIdentityFromFileName(fileName: string): {
  readonly modelId: string;
  readonly modelVersion: string;
  readonly safeFileName: string;
} {
  const base = fileName.replace(/^.*[/\\]/, '').trim() || 'local-model.onnx';
  const safeFileName = base.replace(/[^a-zA-Z0-9._-]/g, '_');
  const stem = safeFileName.replace(/\.onnx$/i, '') || 'local-model';
  const versionMatch = stem.match(/(?:^|[-_])v?(\d+\.\d+(?:\.\d+)?)/i);
  const modelVersion = versionMatch ? versionMatch[1] : '1.0.0';
  const modelId = stem
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'local-persian-asr';
  return { modelId, modelVersion, safeFileName };
}

export class OpfsModelChunkStorage {
  private readonly memoryRegistryFallback = new Map<string, Map<string, Uint8Array>>();
  private registryFallbackJson: string | null = null;

  public async isOpfsAvailable(): Promise<boolean> {
    try {
      return (
        typeof navigator !== 'undefined' &&
        Boolean(navigator.storage && typeof navigator.storage.getDirectory === 'function')
      );
    } catch {
      return false;
    }
  }

  private async getRootDir(): Promise<FileSystemDirectoryHandle | null> {
    try {
      if (
        typeof navigator !== 'undefined' &&
        navigator.storage &&
        typeof navigator.storage.getDirectory === 'function'
      ) {
        return await navigator.storage.getDirectory();
      }
    } catch {
      return null;
    }
    return null;
  }

  private async getModelsRoot(create: boolean): Promise<FileSystemDirectoryHandle | null> {
    const root = await this.getRootDir();
    if (!root) return null;
    try {
      return await root.getDirectoryHandle(MODEL_REPOSITORY_ROOT_DIR, { create });
    } catch {
      return null;
    }
  }

  public async writeChunk(
    storageDirectory: string,
    fileName: string,
    bytes: Uint8Array,
  ): Promise<void> {
    const safeDir = validateModelPathSegment(storageDirectory, 'storageDirectory');
    const safeFile = validateModelPathSegment(fileName, 'fileName');
    const modelsRoot = await this.getModelsRoot(true);
    if (modelsRoot) {
      const dirHandle = await modelsRoot.getDirectoryHandle(safeDir, { create: true });
      const fileHandle = await dirHandle.getFileHandle(safeFile, { create: true });
      const writable = await fileHandle.createWritable();
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      await writable.write(copy);
      await writable.close();
      return;
    }
    let dirMap = this.memoryRegistryFallback.get(safeDir);
    if (!dirMap) {
      dirMap = new Map();
      this.memoryRegistryFallback.set(safeDir, dirMap);
    }
    dirMap.set(safeFile, bytes.slice());
  }

  public async writeTextFile(
    storageDirectory: string,
    fileName: string,
    content: string,
  ): Promise<void> {
    const encoded = new TextEncoder().encode(content);
    await this.writeChunk(storageDirectory, fileName, encoded);
  }

  public async readChunk(storageDirectory: string, fileName: string): Promise<Uint8Array | null> {
    const safeDir = validateModelPathSegment(storageDirectory, 'storageDirectory');
    const safeFile = validateModelPathSegment(fileName, 'fileName');
    const modelsRoot = await this.getModelsRoot(false);
    if (modelsRoot) {
      try {
        const dirHandle = await modelsRoot.getDirectoryHandle(safeDir, { create: false });
        const fileHandle = await dirHandle.getFileHandle(safeFile, { create: false });
        const file = await fileHandle.getFile();
        return new Uint8Array(await file.arrayBuffer());
      } catch {
        return null;
      }
    }
    return this.memoryRegistryFallback.get(safeDir)?.get(safeFile) ?? null;
  }

  public async readTextFile(storageDirectory: string, fileName: string): Promise<string | null> {
    const bytes = await this.readChunk(storageDirectory, fileName);
    if (!bytes) return null;
    return new TextDecoder().decode(bytes);
  }

  public async readRegistryIndex(): Promise<StoredRegistryIndex | null> {
    const modelsRoot = await this.getModelsRoot(false);
    if (modelsRoot) {
      try {
        const handle = await modelsRoot.getFileHandle(REGISTRY_META_FILE, { create: false });
        const file = await handle.getFile();
        const raw = await file.text();
        return JSON.parse(raw) as StoredRegistryIndex;
      } catch {
        return null;
      }
    }
    if (!this.registryFallbackJson) return null;
    try {
      return JSON.parse(this.registryFallbackJson) as StoredRegistryIndex;
    } catch {
      return null;
    }
  }

  public async writeRegistryIndex(index: StoredRegistryIndex): Promise<void> {
    const json = JSON.stringify(index);
    const modelsRoot = await this.getModelsRoot(true);
    if (modelsRoot) {
      const handle = await modelsRoot.getFileHandle(REGISTRY_META_FILE, { create: true });
      const writable = await handle.createWritable();
      await writable.write(json);
      await writable.close();
      return;
    }
    this.registryFallbackJson = json;
  }

  public async removeDirectory(storageDirectory: string): Promise<void> {
    const safeDir = validateModelPathSegment(storageDirectory, 'storageDirectory');
    const modelsRoot = await this.getModelsRoot(false);
    if (modelsRoot) {
      try {
        await modelsRoot.removeEntry(safeDir, { recursive: true });
      } catch {
        // best effort
      }
    }
    this.memoryRegistryFallback.delete(safeDir);
  }

  public async listDirectories(): Promise<string[]> {
    const modelsRoot = await this.getModelsRoot(false);
    if (modelsRoot && typeof (modelsRoot as unknown as { keys?: () => AsyncIterable<string> }).keys === 'function') {
      const dirs: string[] = [];
      for await (const name of (modelsRoot as unknown as { keys: () => AsyncIterable<string> }).keys()) {
        if (name !== REGISTRY_META_FILE) {
          dirs.push(name);
        }
      }
      return dirs;
    }
    return Array.from(this.memoryRegistryFallback.keys());
  }
}

export class LocalModelLifecycleManager {
  private readonly storage: OpfsModelChunkStorage;
  private initialized = false;
  private state: LocalModelState = 'MODEL_NOT_INSTALLED';
  private storageBackend: 'OPFS' | 'MEMORY' | 'UNAVAILABLE' = 'OPFS';
  private runtimeReady = false;
  private activeModel: InstalledModelDescriptor | null = null;
  private previousVerifiedModel: InstalledModelDescriptor | null = null;
  private activeStoredManifest: StoredModelArtifactManifest | null = null;
  private partialDownload: PartialDownloadState | null = null;
  private lastError: string | null = null;

  constructor(storage: OpfsModelChunkStorage = new OpfsModelChunkStorage()) {
    this.storage = storage;
  }

  public getSnapshot(): LocalModelLifecycleSnapshot {
    return {
      initialized: this.initialized,
      state: this.state,
      storageBackend: this.storageBackend,
      runtimeReady: this.runtimeReady,
      activeModel: this.activeModel ? { ...this.activeModel } : null,
      previousVerifiedModel: this.previousVerifiedModel ? { ...this.previousVerifiedModel } : null,
      partialDownload: this.partialDownload ? { ...this.partialDownload } : null,
      lastError: this.lastError,
    };
  }

  public setRuntimeReady(ready: boolean): void {
    this.runtimeReady = ready;
    if (this.activeModel && this.state !== 'INTEGRITY_FAILURE') {
      this.state = ready ? 'MODEL_READY' : 'MODEL_AVAILABLE';
    }
  }

  public async initialize(): Promise<LocalModelLifecycleSnapshot> {
    const opfsAvailable = await this.storage.isOpfsAvailable();
    this.storageBackend = opfsAvailable ? 'OPFS' : 'MEMORY';
    this.lastError = null;

    const index = await this.storage.readRegistryIndex();
    if (!index || !index.activeDirectory) {
      this.activeModel = null;
      this.activeStoredManifest = null;
      this.previousVerifiedModel = index?.previousMeta ?? null;
      this.state = 'MODEL_NOT_INSTALLED';
      this.initialized = true;
      return this.getSnapshot();
    }

    const rawManifest = await this.storage.readTextFile(
      index.activeDirectory,
      MODEL_ARTIFACT_MANIFEST_FILE,
    );
    if (!rawManifest) {
      this.activeModel = index.activeMeta ?? null;
      this.state = this.activeModel ? 'INTEGRITY_FAILURE' : 'MODEL_NOT_INSTALLED';
      this.lastError = 'OPFS model manifest missing for active model.';
      this.initialized = true;
      return this.getSnapshot();
    }

    try {
      const parsed = validateStoredModelArtifactManifest(
        JSON.parse(rawManifest),
        index.activeDirectory,
      );
      this.activeStoredManifest = parsed;
      this.activeModel = {
        modelId: parsed.modelId,
        version: parsed.version,
        architecture: parsed.architecture,
        fileName: parsed.fileName,
        fileSizeBytes: parsed.totalBytes,
        storageDirectory: parsed.storageDirectory,
        verifiedSha256Hex: parsed.sha256Hex,
        installedAtMs: parsed.installedAtMs,
        sourceOrigin: index.activeMeta?.sourceOrigin,
        license: index.activeMeta?.license,
      };
      this.previousVerifiedModel = index.previousMeta ?? null;
      this.state = this.runtimeReady ? 'MODEL_READY' : 'MODEL_AVAILABLE';
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      this.state = 'INTEGRITY_FAILURE';
    }

    this.initialized = true;
    return this.getSnapshot();
  }

  public async installOrUpdateFromStream(
    req: ModelStreamInstallRequest,
  ): Promise<ModelLifecycleOperationResult> {
    const { manifest, stream, abortSignal, onProgress } = req;
    const chunkSize = Math.max(64 * 1024, req.chunkSizeBytes ?? MODEL_CHUNK_SIZE_BYTES);
    const expectedSha = manifest.expectedSha256Hex.trim().toLowerCase();

    if (!SHA256_RE.test(expectedSha)) {
      this.lastError = 'Invalid expectedSha256Hex for model installation.';
      this.state = 'INTEGRITY_FAILURE';
      return { ok: false, state: this.state, snapshot: this.getSnapshot(), error: this.lastError };
    }
    if (!Number.isSafeInteger(manifest.expectedByteLength) || manifest.expectedByteLength <= 0) {
      this.lastError = 'Invalid model expectedByteLength.';
      return { ok: false, state: this.state, snapshot: this.getSnapshot(), error: this.lastError };
    }
    if (manifest.expectedByteLength > MAX_SAFE_MODEL_FILE_BYTES) {
      this.lastError = 'Model exceeds MAX_SAFE_MODEL_FILE_BYTES (2 GiB).';
      return { ok: false, state: this.state, snapshot: this.getSnapshot(), error: this.lastError };
    }

<<<<<<< HEAD
    try {
      await this.storage.initialize();
      this.initialized = true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const code =
        err instanceof ModelRepositoryError ? err.code : 'MODEL_STORAGE_UNAVAILABLE';
      return restoreOrSetFailureState('MODEL_UNAVAILABLE', code, msg);
    }

    // Idempotent reinstall: if the exact verified artifact is already active,
    // return without opening a staging generation or fetching any model chunks.
    let alreadyActiveDescriptor = this.activeModel ? { ...this.activeModel } : null;
    if (!alreadyActiveDescriptor && this.storage.readActiveRegistryPointer) {
      const activePointer = await this.storage.readActiveRegistryPointer();
      if (activePointer) {
        alreadyActiveDescriptor = descriptorFromPointer(activePointer);
      }
    }
    if (
      alreadyActiveDescriptor &&
      alreadyActiveDescriptor.modelId === manifest.modelId &&
      alreadyActiveDescriptor.version === manifest.modelVersion &&
      alreadyActiveDescriptor.architecture === manifest.architecture &&
      alreadyActiveDescriptor.fileName === manifest.fileName &&
      alreadyActiveDescriptor.fileSizeBytes === manifest.expectedByteLength &&
      alreadyActiveDescriptor.verifiedSha256Hex.toLowerCase() === manifest.expectedSha256Hex.toLowerCase()
    ) {
      const verification = await this.verifyArtifactIncrementally(alreadyActiveDescriptor);
      if (verification.ok) {
        this.activeModel = alreadyActiveDescriptor;
        this.partialDownload = null;
        this.downloadProgressPct = 100;
        this.lastError = null;
        this.lastErrorCode = null;
        this.state = this.runtimeReady ? 'MODEL_READY' : 'MODEL_AVAILABLE';
        return { ok: true, snapshot: this.getSnapshot() };
      }
    }

    const nowMs = params.nowMs ?? Date.now();
    const requestedChunkSize = params.chunkSizeBytes ?? MODEL_CHUNK_SIZE_BYTES;
    const chunkSize = Math.min(
      MAX_MODEL_CHUNK_BYTES,
      Math.max(1024, Math.trunc(requestedChunkSize)),
    );

    // Pre-write quota check with required safety margin (expectedByteLength + max(16 MiB, 5%))
    const requiredQuotaBytes = computeRequiredModelQuotaBytes(manifest.expectedByteLength);
    const availableQuota = await this.storage.getAvailableQuotaBytes?.();
    if (typeof availableQuota === 'number' && availableQuota < requiredQuotaBytes) {
      return restoreOrSetFailureState(
        'MODEL_UNAVAILABLE',
        'MODEL_STORAGE_QUOTA_EXCEEDED',
        `MODEL_STORAGE_QUOTA_EXCEEDED: Insufficient storage quota (${availableQuota} B available, ${requiredQuotaBytes} B required including safety margin).`,
      );
    }

    const generationId = `g${nowMs.toString(36)}-${(++this.generationSeq).toString(36)}`;
    const artifactDir = buildModelArtifactDirectory(
      manifest.modelId,
      manifest.modelVersion,
      generationId,
    );

    let stagingCreated = false;
    let promoted = false;
    let previousPointerUpdated = false;
    const existingPersistedPreviousPtr: PersistedModelRegistryPointer | null =
      previousPriorModel
        ? pointerFromDescriptor(previousPriorModel, previousPriorModel.installedAtMs)
        : null;

    this.state = 'DOWNLOAD_PENDING';
    this.lastError = null;
    this.lastErrorCode = null;
    this.partialDownload = {
      modelId: manifest.modelId,
      version: manifest.modelVersion,
      expectedByteLength: manifest.expectedByteLength,
      expectedSha256Hex: manifest.expectedSha256Hex,
      receivedBytes: 0,
      supportsRangeResume: params.stream.supportsRangeResume,
      updatedAtMs: nowMs,
    };

    try {
      await this.storage.beginTemporaryArtifact({
        key: artifactDir,
        expectedByteLength: manifest.expectedByteLength,
        chunkSizeBytes: chunkSize,
      });
      stagingCreated = true;

      this.state = 'DOWNLOAD_IN_PROGRESS';
      let offset = 0;
      let chunkIndex = 0;
      const recordedChunks: StoredModelChunkEntry[] = [];

      while (offset < manifest.expectedByteLength) {
        if (params.abortSignal?.aborted) {
          await this.safeDeleteTemporary(artifactDir);
          return restoreOrSetFailureState(
            'DOWNLOAD_INTERRUPTED',
            'MODEL_INSTALL_ABORTED',
            'Model installation cancelled before completion.',
          );
        }
        if (params.shouldPause?.()) {
          await this.safeDeleteTemporary(artifactDir);
          return restoreOrSetFailureState(
            'DOWNLOAD_PAUSED',
            'MODEL_INSTALL_PAUSED',
            'Model installation paused before completion.',
          );
        }

        const end = Math.min(manifest.expectedByteLength, offset + chunkSize);
        const expectedChunkLen = end - offset;
        const chunk = await params.stream.fetchRange(offset, end);

        if (!(chunk instanceof Uint8Array) || chunk.byteLength !== expectedChunkLen) {
          await this.safeDeleteTemporary(artifactDir);
          return restoreOrSetFailureState(
            'DOWNLOAD_INTERRUPTED',
            'MODEL_CHUNK_LENGTH_MISMATCH',
            `Stream returned ${chunk?.byteLength ?? 0} B for range [${offset}, ${end}) (expected ${expectedChunkLen} B).`,
          );
        }

        const chunkHash = new IncrementalSha256().update(chunk).digestHex();
        await this.storage.writeTemporaryChunk(artifactDir, offset, chunk);

        recordedChunks.push({
          index: chunkIndex,
          byteLength: chunk.byteLength,
          sha256Hex: chunkHash,
        });

        offset += chunk.byteLength;
        chunkIndex += 1;

        const pct = Math.min(99, Math.round((offset / manifest.expectedByteLength) * 100));
        this.downloadProgressPct = pct;
        this.partialDownload = {
          ...this.partialDownload,
          receivedBytes: offset,
          updatedAtMs: Date.now(),
        };
        params.onProgress?.(pct, offset, manifest.expectedByteLength);
      }

      if (params.abortSignal?.aborted) {
        await this.safeDeleteTemporary(artifactDir);
        return restoreOrSetFailureState(
          'DOWNLOAD_INTERRUPTED',
          'MODEL_INSTALL_ABORTED',
          'Model installation cancelled before verification.',
        );
      }

      // Mandatory incremental re-read & SHA-256 verification from persisted temporary chunks
      // (ZERO full-file allocation in RAM).
      this.state = 'CHECKSUM_VERIFICATION';
      const persistedSize = await this.storage.getTemporaryArtifactSize(artifactDir);
      if (persistedSize !== manifest.expectedByteLength) {
        await this.safeDeleteTemporary(artifactDir);
        return restoreOrSetFailureState(
          'INTEGRITY_FAILURE',
          'MODEL_INTEGRITY_FAILURE',
          `Persisted byte count (${persistedSize}) != expected (${manifest.expectedByteLength}).`,
        );
      }

      const fullHasher = new IncrementalSha256();
      let verifiedBytes = 0;

      for (const expectedChunk of recordedChunks) {
        const persistedChunk = await this.storage.readTemporaryChunk(
          artifactDir,
          expectedChunk.index,
        );
        if (!persistedChunk || persistedChunk.byteLength !== expectedChunk.byteLength) {
          await this.safeDeleteTemporary(artifactDir);
          return restoreOrSetFailureState(
            'INTEGRITY_FAILURE',
            'MODEL_INTEGRITY_FAILURE',
            `Persisted chunk #${expectedChunk.index} is missing or size-mismatched during verification.`,
          );
        }

        const rereadChunkHash = new IncrementalSha256().update(persistedChunk).digestHex();
        if (rereadChunkHash !== expectedChunk.sha256Hex) {
          await this.safeDeleteTemporary(artifactDir);
          return restoreOrSetFailureState(
            'INTEGRITY_FAILURE',
            'MODEL_INTEGRITY_FAILURE',
            `Persisted chunk #${expectedChunk.index} failed SHA-256 readback verification.`,
          );
        }

        fullHasher.update(persistedChunk);
        verifiedBytes += persistedChunk.byteLength;
      }

      if (verifiedBytes !== manifest.expectedByteLength) {
        await this.safeDeleteTemporary(artifactDir);
        return restoreOrSetFailureState(
          'INTEGRITY_FAILURE',
          'MODEL_INTEGRITY_FAILURE',
          `Verified byte count (${verifiedBytes}) != expected (${manifest.expectedByteLength}).`,
        );
      }

      const actualFullHash = fullHasher.digestHex();
      if (actualFullHash !== manifest.expectedSha256Hex) {
        await this.safeDeleteTemporary(artifactDir);
        return restoreOrSetFailureState(
          'INTEGRITY_FAILURE',
          'MODEL_INTEGRITY_FAILURE',
          `SHA-256 checksum mismatch: expected ${manifest.expectedSha256Hex}, actual ${actualFullHash}. Working model (if any) left untouched.`,
        );
      }

      const committedAtMs = Date.now();
      const storedManifest = validateStoredModelArtifactManifest(
        {
          schemaVersion: 1,
          modelId: manifest.modelId,
          version: manifest.modelVersion,
          generationId,
          architecture: manifest.architecture,
          storageBackend: 'OPFS',
          storageDirectory: artifactDir,
          fileName: manifest.fileName,
          totalBytes: manifest.expectedByteLength,
          chunkSizeBytes: chunkSize,
          chunkCount: recordedChunks.length,
          sha256Hex: actualFullHash,
          chunks: recordedChunks,
          committedAtMs,
        },
        artifactDir,
      );

      // Commit artifact manifest inside the isolated generation directory
      await this.storage.promoteTemporaryArtifact(artifactDir, artifactDir, storedManifest);
      promoted = true;

      const nextActiveDescriptor: InstalledModelDescriptor = {
        modelId: manifest.modelId,
        version: manifest.modelVersion,
        generationId,
        storageDirectory: artifactDir,
        architecture: manifest.architecture,
        supportedRuntime: 'onnxruntime-web/wasm',
        supportedExecutionProviders: ['wasm', 'webgpu'],
        fileName: manifest.fileName,
        fileSizeBytes: manifest.expectedByteLength,
        verifiedSha256Hex: actualFullHash,
        license: params.license || 'Unspecified — verify upstream license before commercial use',
        sourceOrigin: params.sourceOrigin || 'local-user-import',
        compatibilityMinAppVersion: '1.0.0',
        installedAtMs: nowMs,
      };

      const nextActivePointer = pointerFromDescriptor(nextActiveDescriptor, committedAtMs);
      const nextPreviousPointer: PersistedModelRegistryPointer | null = previousActiveModel
        ? pointerFromDescriptor(previousActiveModel, previousActiveModel.installedAtMs)
        : null;

      // Persist previous-model.json first (if replacing an active model), then atomically commit active-model.json.
      if (nextPreviousPointer && this.storage.writePreviousRegistryPointer) {
        await this.storage.writePreviousRegistryPointer(nextPreviousPointer);
        previousPointerUpdated = true;
      }

      if (this.storage.writeActiveRegistryPointer) {
        await this.storage.writeActiveRegistryPointer(nextActivePointer);
      }

      // Commit succeeded — update in-memory state.
      this.previousVerifiedModel = previousActiveModel;
      this.activeModel = nextActiveDescriptor;
      this.runtimeReady = false;
      this.partialDownload = null;
      this.downloadProgressPct = 100;
      this.lastError = null;
      this.lastErrorCode = null;
      // Verified durable artifact enters MODEL_AVAILABLE; MODEL_READY requires runtime readiness.
      this.state = 'MODEL_AVAILABLE';

      // Best-effort cleanup of superseded grandparent artifact (never touching new active or new previous)
      if (
        previousPriorModel &&
        previousPriorModel.storageDirectory !== nextActiveDescriptor.storageDirectory &&
        previousPriorModel.storageDirectory !== previousActiveModel?.storageDirectory
      ) {
        await this.safeDeleteInstalled(previousPriorModel.storageDirectory);
      }

      return { ok: true, snapshot: this.getSnapshot() };
    } catch (err) {
      // Roll back previous-model.json if active-model.json failed to commit
      if (previousPointerUpdated && this.storage.writePreviousRegistryPointer) {
        try {
          await this.storage.writePreviousRegistryPointer(existingPersistedPreviousPtr);
        } catch {
          // ignore rollback cleanup error
        }
      }

      if (promoted) {
        await this.safeDeleteInstalled(artifactDir);
      } else if (stagingCreated) {
        await this.safeDeleteTemporary(artifactDir);
      }

      if (isQuotaExceededError(err)) {
        return restoreOrSetFailureState(
          'MODEL_UNAVAILABLE',
          'MODEL_STORAGE_QUOTA_EXCEEDED',
          err instanceof Error ? err.message : 'MODEL_STORAGE_QUOTA_EXCEEDED',
        );
      }

      const code =
        err instanceof ModelRepositoryError ? err.code : 'MODEL_INSTALL_FAILED';
      const failureState: ModelLifecycleState =
        code === 'MODEL_STORAGE_UNAVAILABLE'
          ? 'MODEL_UNAVAILABLE'
          : code === 'MODEL_INTEGRITY_FAILURE' || code === 'MODEL_MANIFEST_INVALID'
            ? 'INTEGRITY_FAILURE'
            : 'DOWNLOAD_INTERRUPTED';
      return restoreOrSetFailureState(
        failureState,
        code,
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  /**
   * Incrementally verifies every persisted chunk and the complete SHA-256 digest of the active
   * model without loading the full model into memory.
   */
  public async verifyInstalledActiveModelOffline(): Promise<{
    readonly ok: boolean;
    readonly state: ModelLifecycleState;
    readonly error?: string;
    readonly errorCode?: string;
  }> {
    if (!this.activeModel) {
      this.runtimeReady = false;
      this.state = 'MODEL_NOT_INSTALLED';
      return {
        ok: false,
        state: this.state,
        error: 'No installed local model found.',
        errorCode: 'MODEL_NOT_INSTALLED',
      };
    }

    const result = await this.verifyArtifactIncrementally(this.activeModel);
    if (!result.ok) {
      this.runtimeReady = false;
      this.state = result.storageUnavailable ? 'MODEL_UNAVAILABLE' : 'INTEGRITY_FAILURE';
      this.lastError = result.error;
      this.lastErrorCode = result.errorCode;
      return {
        ok: false,
        state: this.state,
        error: result.error,
        errorCode: result.errorCode,
      };
    }

    this.state = this.runtimeReady ? 'MODEL_READY' : 'MODEL_AVAILABLE';
    this.lastError = null;
    this.lastErrorCode = null;
    return { ok: true, state: this.state };
  }

  /**
   * Rolls back to the previous verified model ONLY after full incremental manifest and chunk
   * SHA-256 verification succeeds.
   */
  public async rollbackToPreviousVerifiedModel(): Promise<{
    readonly ok: boolean;
    readonly errorCode?: string;
    readonly snapshot: LocalModelLifecycleSnapshot;
  }> {
    if (!this.previousVerifiedModel) {
      this.lastErrorCode = 'MODEL_ROLLBACK_UNAVAILABLE';
      this.lastError = 'No previous verified model is available for rollback.';
      return {
        ok: false,
        errorCode: this.lastErrorCode,
        snapshot: this.getSnapshot(),
      };
    }

    const candidate = { ...this.previousVerifiedModel };
    const verification = await this.verifyArtifactIncrementally(candidate);
    if (!verification.ok) {
      this.lastErrorCode = verification.errorCode;
      this.lastError = `Rollback aborted: ${verification.error}`;
      return {
        ok: false,
        errorCode: verification.errorCode,
        snapshot: this.getSnapshot(),
      };
    }

    const supersededActive = this.activeModel ? { ...this.activeModel } : null;
    const nextActivePtr = pointerFromDescriptor(candidate, Date.now());

    try {
      if (this.storage.writeActiveRegistryPointer) {
        await this.storage.writeActiveRegistryPointer(nextActivePtr);
      }
      if (this.storage.writePreviousRegistryPointer) {
        await this.storage.writePreviousRegistryPointer(null);
      }
    } catch (err) {
      this.lastErrorCode =
        err instanceof ModelRepositoryError ? err.code : 'MODEL_WRITE_FAILED';
      this.lastError = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        errorCode: this.lastErrorCode,
        snapshot: this.getSnapshot(),
      };
    }

    this.activeModel = candidate;
    this.previousVerifiedModel = null;
    this.runtimeReady = false;
    this.state = 'MODEL_AVAILABLE';
    this.lastError = null;
    this.lastErrorCode = null;

    if (
      supersededActive &&
      supersededActive.storageDirectory !== candidate.storageDirectory
    ) {
      await this.safeDeleteInstalled(supersededActive.storageDirectory);
    }

    return { ok: true, snapshot: this.getSnapshot() };
  }

  /**
   * Removes the active installed model idempotently without ever touching user projects,
   * audio assets, or exported files.
   */
  public async removeActiveModel(): Promise<{
    readonly ok: boolean;
    readonly userProjectsPreserved: true;
    readonly snapshot: LocalModelLifecycleSnapshot;
  }> {
    try {
      await this.storage.initialize();
    } catch (err) {
      this.lastErrorCode =
        err instanceof ModelRepositoryError ? err.code : 'MODEL_STORAGE_UNAVAILABLE';
      this.lastError = err instanceof Error ? err.message : String(err);
      this.state = 'MODEL_UNAVAILABLE';
      return { ok: false, userProjectsPreserved: true, snapshot: this.getSnapshot() };
    }

    const toDelete = this.activeModel?.storageDirectory ?? null;

    if (this.storage.writeActiveRegistryPointer) {
      await this.storage.writeActiveRegistryPointer(null);
    }

    if (
      toDelete &&
      toDelete !== this.previousVerifiedModel?.storageDirectory
    ) {
      await this.safeDeleteInstalled(toDelete);
    }

    this.activeModel = null;
    this.runtimeReady = false;
    this.state = 'MODEL_REMOVED';
    this.downloadProgressPct = null;
    this.lastError = null;
    this.lastErrorCode = null;
    return { ok: true, userProjectsPreserved: true, snapshot: this.getSnapshot() };
  }

  /**
   * Removes only incomplete/temporary staging directories and unreferenced orphaned model
   * directories. Never deletes active or previous verified model artifacts, and never touches
   * user projects or audio assets. Strictly idempotent.
   */
  public async cleanupInvalidPartialDownloads(): Promise<number> {
    await this.storage.initialize();
    const protectedDirs = new Set<string>();
    if (this.activeModel?.storageDirectory) {
      protectedDirs.add(this.activeModel.storageDirectory);
    }
    if (this.previousVerifiedModel?.storageDirectory) {
      protectedDirs.add(this.previousVerifiedModel.storageDirectory);
    }
    try {
      const activePtr = await this.storage.readActiveRegistryPointer?.();
      if (activePtr?.storageDirectory) protectedDirs.add(activePtr.storageDirectory);
    } catch {
      // ignore corrupted pointer during cleanup
    }
    try {
      const prevPtr = await this.storage.readPreviousRegistryPointer?.();
      if (prevPtr?.storageDirectory) protectedDirs.add(prevPtr.storageDirectory);
    } catch {
      // ignore corrupted pointer during cleanup
    }

    const listing = await this.storage.listArtifacts();
    let cleaned = 0;

    for (const tempDir of listing.temporary) {
      if (protectedDirs.has(tempDir)) continue;
      await this.storage.deleteTemporaryArtifact(tempDir);
      cleaned++;
    }

    for (const installedDir of listing.installed) {
      if (protectedDirs.has(installedDir)) continue;
      await this.storage.deleteInstalledArtifact(installedDir);
      cleaned++;
    }

    this.partialDownload = null;
    return cleaned;
  }

  private manifestMatchesDescriptor(
    manifest: StoredModelArtifactManifest,
    descriptor: InstalledModelDescriptor,
  ): boolean {
    return (
      manifest.modelId === descriptor.modelId &&
      manifest.version === descriptor.version &&
      manifest.generationId === descriptor.generationId &&
      manifest.storageDirectory === descriptor.storageDirectory &&
      manifest.totalBytes === descriptor.fileSizeBytes &&
      manifest.sha256Hex === descriptor.verifiedSha256Hex.toLowerCase()
    );
  }

  private async verifyArtifactIncrementally(
    descriptor: InstalledModelDescriptor,
  ): Promise<
    | { readonly ok: true; readonly manifest: StoredModelArtifactManifest }
    | {
        readonly ok: false;
        readonly storageUnavailable: boolean;
        readonly errorCode: string;
        readonly error: string;
      }
  > {
    try {
      await this.storage.initialize();
    } catch (err) {
      return {
        ok: false,
        storageUnavailable: true,
        errorCode:
          err instanceof ModelRepositoryError ? err.code : 'MODEL_STORAGE_UNAVAILABLE',
        error: err instanceof Error ? err.message : String(err),
      };
    }

    let manifest: StoredModelArtifactManifest | null;
    try {
      manifest = await this.storage.getInstalledManifest(descriptor.storageDirectory);
    } catch (err) {
      return {
        ok: false,
        storageUnavailable: false,
        errorCode:
          err instanceof ModelRepositoryError ? err.code : 'MODEL_MANIFEST_INVALID',
        error: err instanceof Error ? err.message : String(err),
      };
    }

    if (!manifest) {
      return {
        ok: false,
        storageUnavailable: false,
        errorCode: 'MODEL_INTEGRITY_FAILURE',
        error: `Installed model manifest missing for "${descriptor.storageDirectory}".`,
      };
    }

    if (!this.manifestMatchesDescriptor(manifest, descriptor)) {
      return {
        ok: false,
        storageUnavailable: false,
        errorCode: 'MODEL_MANIFEST_INVALID',
        error: `Installed model manifest identity mismatch for "${descriptor.storageDirectory}".`,
      };
    }
=======
    const safeId = validateModelPathSegment(manifest.modelId, 'modelId');
    const safeVer = validateModelPathSegment(manifest.modelVersion, 'modelVersion');
    const safeFile = validateModelPathSegment(manifest.fileName, 'fileName');
    const storageDir = validateModelPathSegment(`${safeId}_${safeVer}`, 'storageDirectory');
    const stagingDir = validateModelPathSegment(`tmp_${storageDir}_${Date.now()}`, 'stagingDir');
>>>>>>> d2a184be07ed18170ae2cddade95244decd2d9fb

    const fullHasher = new IncrementalSha256();
    const chunksMeta: { index: number; byteLength: number; sha256Hex: string }[] = [];
    let offset = 0;
    let index = 0;

    try {
      while (offset < manifest.expectedByteLength) {
        if (abortSignal?.aborted) {
          throw new Error('MODEL_INSTALL_ABORTED');
        }
        const end = Math.min(manifest.expectedByteLength, offset + chunkSize);
        const chunkBytes = await stream.fetchRange(offset, end, abortSignal);
        if (chunkBytes.byteLength !== end - offset) {
          throw new ModelRepositoryError(
            'MODEL_INTEGRITY_FAILURE',
            `Chunk #${index} byte length mismatch (${chunkBytes.byteLength} !== ${end - offset}).`,
          );
        }
        const chunkSha = new IncrementalSha256().update(chunkBytes).digestHex();
        fullHasher.update(chunkBytes);
        await this.storage.writeChunk(storageDir, formatModelChunkFileName(index), chunkBytes);
        chunksMeta.push({
          index,
          byteLength: chunkBytes.byteLength,
          sha256Hex: chunkSha,
        });
        offset = end;
        index++;
        this.partialDownload = {
          modelId: safeId,
          version: safeVer,
          receivedBytes: offset,
          expectedBytes: manifest.expectedByteLength,
        };
        onProgress?.(Math.min(99, Math.round((offset / manifest.expectedByteLength) * 100)));
      }

      const actualFullSha = fullHasher.digestHex();
      if (actualFullSha !== expectedSha) {
        await this.storage.removeDirectory(storageDir);
        throw new ModelRepositoryError(
          'MODEL_INTEGRITY_FAILURE',
          `Model SHA-256 mismatch: expected ${expectedSha}, actual ${actualFullSha}.`,
        );
      }

      const storedManifest: StoredModelArtifactManifest = {
        modelId: safeId,
        version: safeVer,
        architecture: manifest.architecture,
        fileName: safeFile,
        totalBytes: manifest.expectedByteLength,
        sha256Hex: actualFullSha,
        chunkCount: chunksMeta.length,
        storageDirectory: storageDir,
        installedAtMs: Date.now(),
        chunks: chunksMeta,
      };
      await this.storage.writeTextFile(
        storageDir,
        MODEL_ARTIFACT_MANIFEST_FILE,
        JSON.stringify(storedManifest),
      );

      if (
        this.activeModel &&
        this.activeModel.storageDirectory !== storageDir &&
        this.state !== 'INTEGRITY_FAILURE'
      ) {
        this.previousVerifiedModel = { ...this.activeModel };
      }

      const nextActive: InstalledModelDescriptor = {
        modelId: safeId,
        version: safeVer,
        architecture: manifest.architecture,
        fileName: safeFile,
        fileSizeBytes: manifest.expectedByteLength,
        storageDirectory: storageDir,
        verifiedSha256Hex: actualFullSha,
        installedAtMs: storedManifest.installedAtMs,
        sourceOrigin: req.sourceOrigin,
        license: req.license,
      };

      this.activeModel = nextActive;
      this.activeStoredManifest = storedManifest;
      this.partialDownload = null;
      this.runtimeReady = false;
      this.lastError = null;
      this.state = 'MODEL_AVAILABLE';
      this.initialized = true;

      await this.storage.writeRegistryIndex({
        activeDirectory: storageDir,
        previousDirectory: this.previousVerifiedModel?.storageDirectory ?? null,
        activeMeta: nextActive,
        previousMeta: this.previousVerifiedModel,
      });

      void stagingDir;
      onProgress?.(100);
      return { ok: true, state: this.state, snapshot: this.getSnapshot() };
    } catch (err) {
      await this.storage.removeDirectory(stagingDir).catch(() => {});
      this.partialDownload = null;
      const msg = err instanceof Error ? err.message : String(err);
      this.lastError = msg;
      this.state = msg.includes('INTEGRITY') || msg.includes('SHA-256') ? 'INTEGRITY_FAILURE' : this.state;
      return { ok: false, state: this.state, snapshot: this.getSnapshot(), error: msg };
    }
  }

  public async verifyInstalledActiveModelOffline(): Promise<ModelLifecycleOperationResult> {
    if (!this.activeModel) {
      return {
        ok: false,
        state: 'MODEL_NOT_INSTALLED',
        snapshot: this.getSnapshot(),
        error: 'No active local model installed.',
      };
    }

    try {
      const dir = this.activeModel.storageDirectory;
      const rawManifest = await this.storage.readTextFile(dir, MODEL_ARTIFACT_MANIFEST_FILE);
      if (!rawManifest) {
        throw new ModelRepositoryError('MODEL_MANIFEST_INVALID', 'Missing OPFS manifest.json.');
      }
      const parsed = validateStoredModelArtifactManifest(JSON.parse(rawManifest), dir);
      const fullHasher = new IncrementalSha256();
      let totalRead = 0;

      for (const chunkSpec of parsed.chunks) {
        const chunkBytes = await this.storage.readChunk(
          dir,
          formatModelChunkFileName(chunkSpec.index),
        );
        if (!chunkBytes || chunkBytes.byteLength !== chunkSpec.byteLength) {
          throw new ModelRepositoryError(
            'MODEL_INTEGRITY_FAILURE',
            `Chunk #${chunkSpec.index} missing or truncated in OPFS.`,
          );
        }
        const chunkSha = new IncrementalSha256().update(chunkBytes).digestHex();
        if (chunkSha !== chunkSpec.sha256Hex) {
          throw new ModelRepositoryError(
            'MODEL_INTEGRITY_FAILURE',
            `Chunk #${chunkSpec.index} SHA-256 mismatch.`,
          );
        }
        fullHasher.update(chunkBytes);
        totalRead += chunkBytes.byteLength;
      }

      if (totalRead !== parsed.totalBytes) {
        throw new ModelRepositoryError('MODEL_INTEGRITY_FAILURE', 'Total byte count mismatch.');
      }
      const actualSha = fullHasher.digestHex();
      if (actualSha !== this.activeModel.verifiedSha256Hex.toLowerCase()) {
        throw new ModelRepositoryError('MODEL_INTEGRITY_FAILURE', 'Complete model SHA-256 mismatch.');
      }

      this.activeStoredManifest = parsed;
      this.lastError = null;
      this.state = this.runtimeReady ? 'MODEL_READY' : 'MODEL_AVAILABLE';
      return { ok: true, state: this.state, snapshot: this.getSnapshot() };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.lastError = msg;
      this.state = 'INTEGRITY_FAILURE';
      this.runtimeReady = false;
      return { ok: false, state: this.state, snapshot: this.getSnapshot(), error: msg };
    }
  }

  public async rollbackToPreviousVerifiedModel(): Promise<ModelLifecycleOperationResult> {
    if (!this.previousVerifiedModel) {
      return {
        ok: false,
        state: this.state,
        snapshot: this.getSnapshot(),
        error: 'No previous verified model available for rollback.',
      };
    }

    const prev = this.previousVerifiedModel;
    this.previousVerifiedModel = null;
    this.activeModel = prev;
    this.runtimeReady = false;
    await this.storage.writeRegistryIndex({
      activeDirectory: prev.storageDirectory,
      previousDirectory: null,
      activeMeta: prev,
      previousMeta: null,
    });
    return this.verifyInstalledActiveModelOffline();
  }

  public async removeActiveModel(): Promise<ModelLifecycleOperationResult> {
    if (this.activeModel) {
      await this.storage.removeDirectory(this.activeModel.storageDirectory);
    }
    this.activeModel = null;
    this.activeStoredManifest = null;
    this.runtimeReady = false;
    this.lastError = null;
    this.state = 'MODEL_REMOVED';
    await this.storage.writeRegistryIndex({
      activeDirectory: null,
      previousDirectory: this.previousVerifiedModel?.storageDirectory ?? null,
      activeMeta: null,
      previousMeta: this.previousVerifiedModel,
    });
    return { ok: true, state: this.state, snapshot: this.getSnapshot() };
  }

  public async cleanupInvalidPartialDownloads(): Promise<number> {
    const dirs = await this.storage.listDirectories();
    const keepDirs = new Set<string>();
    if (this.activeModel) keepDirs.add(this.activeModel.storageDirectory);
    if (this.previousVerifiedModel) keepDirs.add(this.previousVerifiedModel.storageDirectory);

    let removed = 0;
    for (const dir of dirs) {
      if (keepDirs.has(dir)) continue;
      if (dir.startsWith('tmp_') || dir.includes('partial')) {
        await this.storage.removeDirectory(dir);
        removed++;
        continue;
      }
      const rawManifest = await this.storage.readTextFile(dir, MODEL_ARTIFACT_MANIFEST_FILE);
      if (!rawManifest) {
        await this.storage.removeDirectory(dir);
        removed++;
      }
    }
    this.partialDownload = null;
    return removed;
  }

  public async getActiveRuntimeManifest(): Promise<ChunkedModelManifest | null> {
    if (!this.activeModel) return null;
    let stored = this.activeStoredManifest;
    if (!stored) {
      const raw = await this.storage.readTextFile(
        this.activeModel.storageDirectory,
        MODEL_ARTIFACT_MANIFEST_FILE,
      );
      if (!raw) return null;
      stored = validateStoredModelArtifactManifest(
        JSON.parse(raw),
        this.activeModel.storageDirectory,
      );
      this.activeStoredManifest = stored;
    }

    const chunks: ModelArtifactChunk[] = stored.chunks.map((c) => ({
      index: c.index,
      byteLength: c.byteLength,
      sha256Hex: c.sha256Hex,
      url: `opfs://${MODEL_REPOSITORY_ROOT_DIR}/${stored.storageDirectory}/${formatModelChunkFileName(c.index)}`,
    }));

    return {
      modelId: stored.modelId,
      version: stored.version,
      architecture: stored.architecture,
      storageDirectory: stored.storageDirectory,
      totalBytes: stored.totalBytes,
      sha256Hex: stored.sha256Hex,
      chunks,
    };
  }
}
