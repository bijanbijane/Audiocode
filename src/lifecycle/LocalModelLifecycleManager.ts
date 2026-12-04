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

    const safeId = validateModelPathSegment(manifest.modelId, 'modelId');
    const safeVer = validateModelPathSegment(manifest.modelVersion, 'modelVersion');
    const safeFile = validateModelPathSegment(manifest.fileName, 'fileName');
    const storageDir = validateModelPathSegment(`${safeId}_${safeVer}`, 'storageDirectory');
    const stagingDir = validateModelPathSegment(`tmp_${storageDir}_${Date.now()}`, 'stagingDir');

    const activeModel = this.activeModel;
    if (
      activeModel &&
      activeModel.modelId === safeId &&
      activeModel.version === safeVer &&
      activeModel.architecture === manifest.architecture &&
      activeModel.fileName === safeFile &&
      activeModel.fileSizeBytes === manifest.expectedByteLength &&
      activeModel.verifiedSha256Hex.toLowerCase() === expectedSha
    ) {
      const verification = await this.verifyInstalledActiveModelOffline();
      if (verification.ok) {
        this.partialDownload = null;
        onProgress?.(100);
        return verification;
      }
    }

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
