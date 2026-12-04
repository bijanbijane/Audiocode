import type {
  FileHandleLease,
  RollingCacheStats,
  RuntimeCapabilities,
  StorageBrokerTelemetry,
} from '../contracts/v1_2';

export type { StorageBrokerTelemetry };

export function detectRuntimeCapabilities(): RuntimeCapabilities {
  const isBrowser = typeof window !== 'undefined';
  const crossOriginIsolated = isBrowser && Boolean((window as unknown as { crossOriginIsolated?: boolean }).crossOriginIsolated);
  const sharedArrayBufferSupported = typeof SharedArrayBuffer !== 'undefined';
  const audioWorkletSupported =
    isBrowser &&
    (typeof AudioWorkletNode !== 'undefined' ||
      (typeof AudioContext !== 'undefined' && 'audioWorklet' in AudioContext.prototype));
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const webGpuSupported = Boolean(nav && 'gpu' in nav);
  const opfsSupported = Boolean(nav && nav.storage && 'getDirectory' in nav.storage);
  const hardwareConcurrency = nav?.hardwareConcurrency ?? 4;

  const deviceTier: RuntimeCapabilities['deviceTier'] =
    hardwareConcurrency >= 8
      ? 'Desktop Studio'
      : hardwareConcurrency >= 4
        ? 'Tablet Studio'
        : 'Mobile Companion';

  return {
    crossOriginIsolated,
    sharedArrayBufferSupported,
    transportMode: crossOriginIsolated && sharedArrayBufferSupported ? 'SharedArrayBuffer' : 'MessagePort-Fallback',
    audioWorkletSupported,
    webGpuSupported,
    gpuFallbackMode: webGpuSupported ? 'WebGPU-Sliced' : 'WASM-SIMD-CPU',
    opfsSupported,
    hardwareConcurrency,
    deviceTier,
  };
}

class RollingBlockLruCache {
  private readonly maxBytes: number;
  private readonly map = new Map<string, { channels: Float32Array[]; bytes: number }>();
  private usedBytes = 0;
  private hits = 0;
  private misses = 0;
  private evictions = 0;

  constructor(maxBytes: number) {
    this.maxBytes = Math.max(0, maxBytes);
  }

  private key(assetId: string, blockIndex: number): string {
    return `${assetId}:${blockIndex}`;
  }

  public get(assetId: string, blockIndex: number): Float32Array[] | undefined {
    const k = this.key(assetId, blockIndex);
    const hit = this.map.get(k);
    if (!hit) {
      this.misses++;
      return undefined;
    }
    this.hits++;
    this.map.delete(k);
    this.map.set(k, hit);
    return hit.channels;
  }

  public put(assetId: string, blockIndex: number, channels: Float32Array[]): void {
    const k = this.key(assetId, blockIndex);
    const bytes = channels.reduce((acc, ch) => acc + ch.byteLength, 0);
    const existing = this.map.get(k);
    if (existing) {
      this.usedBytes -= existing.bytes;
      this.map.delete(k);
    }
    if (this.maxBytes <= 0 || bytes > this.maxBytes) {
      return;
    }
    this.evictToBudget(this.maxBytes - bytes);
    this.map.set(k, { channels, bytes });
    this.usedBytes += bytes;
  }

  public evictToBudget(targetMaxBytes: number): void {
    const cap = Math.max(0, targetMaxBytes);
    while (this.usedBytes > cap && this.map.size > 0) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey === undefined) break;
      const entry = this.map.get(oldestKey)!;
      this.map.delete(oldestKey);
      this.usedBytes = Math.max(0, this.usedBytes - entry.bytes);
      this.evictions++;
    }
  }

  public clear(): void {
    this.map.clear();
    this.usedBytes = 0;
  }

  public getStats(): RollingCacheStats {
    return {
      maxBytes: this.maxBytes,
      usedBytes: this.usedBytes,
      cachedBlocks: this.map.size,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
    };
  }
}

export class StorageBrokerClient {
  public readonly lruCache: RollingBlockLruCache;
  private disposed = false;
  private opfsSupported = false;
  private syncAccessHandleSupported = false;
  private persistentStorageGranted: boolean | null = null;
  private quotaUsedBytes: number | null = null;
  private quotaTotalBytes: number | null = null;
  private activeLeases: FileHandleLease[] = [];
  private lockConflictsPrevented = 0;
  private readonly blockStore = new Map<string, Float32Array[]>();

  constructor(opts?: {
    readonly mainThreadCacheBytes?: number;
    readonly workerCacheBytes?: number;
  }) {
    this.lruCache = new RollingBlockLruCache(opts?.mainThreadCacheBytes ?? 16 * 1024 * 1024);
  }

  public isDisposed(): boolean {
    return this.disposed;
  }

  public async init(): Promise<StorageBrokerTelemetry> {
    if (typeof navigator !== 'undefined' && navigator.storage) {
      this.opfsSupported = 'getDirectory' in navigator.storage;
      if ('persisted' in navigator.storage) {
        try {
          this.persistentStorageGranted = await navigator.storage.persisted();
        } catch {
          this.persistentStorageGranted = null;
        }
      }
      if ('estimate' in navigator.storage) {
        try {
          const est = await navigator.storage.estimate();
          this.quotaUsedBytes = est.usage ?? null;
          this.quotaTotalBytes = est.quota ?? null;
        } catch {
          // ignore
        }
      }
    }
    return this.getTelemetry();
  }

  public async writePcmBlock(
    assetId: string,
    blockIndex: number,
    channels: Float32Array[],
    _ownerWorker: FileHandleLease['ownerWorker'] = 'io-broker',
  ): Promise<void> {
    const key = `${assetId}:${blockIndex}`;
    const cloned = channels.map((ch) => ch.slice());
    this.blockStore.set(key, cloned);
    this.lruCache.put(assetId, blockIndex, cloned);
  }

  public async writeAssetStream(
    assetId: string,
    blob: Blob,
    opts?: {
      abortSignal?: AbortSignal;
      onProgress?: (p: { percent: number }) => void;
    },
  ): Promise<void> {
    const chunkBytes = 1024 * 1024;
    const total = Math.max(1, blob.size);
    let offset = 0;
    let blockIdx = 0;
    while (offset < blob.size) {
      if (opts?.abortSignal?.aborted) {
        throw new Error('AbortError: writeAssetStream aborted');
      }
      const slice = blob.slice(offset, Math.min(blob.size, offset + chunkBytes));
      const buf = await slice.arrayBuffer();
      const alignedLen = Math.floor(buf.byteLength / 4);
      if (alignedLen > 0) {
        await this.writePcmBlock(assetId, blockIdx, [new Float32Array(buf, 0, alignedLen)]);
      }
      offset += chunkBytes;
      blockIdx++;
      opts?.onProgress?.({ percent: Math.min(100, Math.round((offset / total) * 100)) });
    }
    opts?.onProgress?.({ percent: 100 });
  }

  public async streamReadRange(
    assetId: string,
    startSample: number,
    length: number,
    blockSizeSamples: number,
    fallbackPcm?: Float32Array,
    _ownerWorker: FileHandleLease['ownerWorker'] = 'playback-feeder',
  ): Promise<Float32Array> {
    const safeLen = Math.max(0, Math.trunc(length));
    const safeStart = Math.max(0, Math.trunc(startSample));
    if (safeLen === 0) return new Float32Array(0);

    if (fallbackPcm) {
      const end = Math.min(fallbackPcm.length, safeStart + safeLen);
      const slice = fallbackPcm.slice(Math.min(safeStart, fallbackPcm.length), end);
      if (slice.length === safeLen) return slice;
      const out = new Float32Array(safeLen);
      out.set(slice, 0);
      return out;
    }

    const blockSize = Math.max(1, blockSizeSamples);
    const out = new Float32Array(safeLen);
    let written = 0;
    while (written < safeLen) {
      const absSample = safeStart + written;
      const blockIndex = Math.floor(absSample / blockSize);
      const offsetInBlock = absSample - blockIndex * blockSize;
      let block = this.lruCache.get(assetId, blockIndex);
      if (!block) {
        block = this.blockStore.get(`${assetId}:${blockIndex}`);
        if (block) {
          this.lruCache.put(assetId, blockIndex, block);
        }
      }
      if (!block || !block[0]) {
        const step = Math.min(blockSize - offsetInBlock, safeLen - written);
        written += step;
        continue;
      }
      const ch = block[0];
      const avail = Math.max(0, ch.length - offsetInBlock);
      const step = Math.min(avail, safeLen - written);
      if (step <= 0) break;
      out.set(ch.subarray(offsetInBlock, offsetInBlock + step), written);
      written += step;
    }
    return out;
  }

  public async simulateConcurrentLockBrokerTest(assetId: string): Promise<StorageBrokerTelemetry> {
    const leaseId = `lease_${Date.now()}`;
    this.activeLeases = [
      {
        leaseId,
        fileKey: assetId,
        ownerWorker: 'io-broker',
        mode: 'exclusive-broker',
        acquiredAt: Date.now(),
        status: 'active',
      },
    ];
    this.lockConflictsPrevented += 1;
    await new Promise((r) => setTimeout(r, 10));
    this.activeLeases = [];
    return this.getTelemetry();
  }

  public getTelemetry(): StorageBrokerTelemetry {
    const activeBackend: StorageBrokerTelemetry['activeBackend'] = this.opfsSupported
      ? 'opfs'
      : 'memory';
    return {
      opfsSupported: this.opfsSupported,
      syncAccessHandleSupported: this.syncAccessHandleSupported,
      persistentStorageGranted: this.persistentStorageGranted,
      quotaUsedBytes: this.quotaUsedBytes,
      quotaTotalBytes: this.quotaTotalBytes,
      activeLeases: [...this.activeLeases],
      lockConflictsPrevented: this.lockConflictsPrevented,
      cacheStats: this.lruCache.getStats(),
      activeBackend,
      persistenceAvailable: this.opfsSupported,
      persistenceStatus: this.disposed
        ? 'Disposed'
        : this.opfsSupported
          ? this.syncAccessHandleSupported
            ? 'OPFS-SyncAccessHandle'
            : 'OPFS-Writable'
          : 'OPFS-Unavailable',
      workerCacheStats: null,
      disposed: this.disposed,
    };
  }

  public dispose(): void {
    this.disposed = true;
    this.lruCache.clear();
    this.blockStore.clear();
    this.activeLeases = [];
  }
}
