/**
 * AC-13-012 — Bounded jobs/artifacts/idempotency with TTL + coordinated purge.
 */
export interface BoundedStoreOptions {
  readonly maxEntries: number;
  readonly ttlMs: number;
  readonly now?: () => number;
}

interface Entry<T> {
  readonly value: T;
  readonly createdAtMs: number;
  deletedAtMs?: number;
}

export class Aud13BoundedMapStore<T> {
  private readonly map = new Map<string, Entry<T>>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;
  private readonly now: () => number;

  constructor(options: BoundedStoreOptions) {
    this.maxEntries = Math.max(1, options.maxEntries);
    this.ttlMs = Math.max(1, options.ttlMs);
    this.now = options.now ?? (() => Date.now());
  }

  public set(key: string, value: T): void {
    this.compact();
    if (this.map.size >= this.maxEntries && !this.map.has(key)) {
      const oldest = this.map.keys().next().value;
      if (oldest) this.map.delete(oldest);
    }
    this.map.set(key, { value, createdAtMs: this.now() });
  }

  public get(key: string): T | undefined {
    this.compact();
    const e = this.map.get(key);
    if (!e) return undefined;
    if (e.deletedAtMs) return undefined;
    return e.value;
  }

  public softDelete(key: string): void {
    const e = this.map.get(key);
    if (!e) return;
    e.deletedAtMs = this.now();
  }

  /** Coordinated purge: remove tombstones and related keys. */
  public purge(key: string): void {
    this.map.delete(key);
  }

  public purgeByPrefix(prefix: string): number {
    let n = 0;
    for (const key of [...this.map.keys()]) {
      if (key.startsWith(prefix)) {
        this.map.delete(key);
        n += 1;
      }
    }
    return n;
  }

  public compact(): void {
    const now = this.now();
    for (const [key, e] of [...this.map.entries()]) {
      const expired = now - e.createdAtMs > this.ttlMs;
      const tombstoneStale = e.deletedAtMs != null && now - e.deletedAtMs > Math.min(this.ttlMs, 60_000);
      if (expired || tombstoneStale) this.map.delete(key);
    }
    while (this.map.size > this.maxEntries) {
      const oldest = this.map.keys().next().value;
      if (!oldest) break;
      this.map.delete(oldest);
    }
  }

  public size(): number {
    this.compact();
    return this.map.size;
  }
}

export function coordinatedRecordingPurge(stores: {
  readonly jobs: Aud13BoundedMapStore<unknown>;
  readonly artifacts: Aud13BoundedMapStore<unknown>;
  readonly idempotency: Aud13BoundedMapStore<unknown>;
  readonly recordingId: string;
}): void {
  const prefix = `${stores.recordingId}::`;
  stores.jobs.purgeByPrefix(prefix);
  stores.artifacts.purgeByPrefix(prefix);
  stores.idempotency.purgeByPrefix(prefix);
  stores.jobs.purge(stores.recordingId);
  stores.artifacts.purge(stores.recordingId);
}
