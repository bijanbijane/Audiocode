import fs from 'node:fs';
import path from 'node:path';

export type IdempotencyState = 'IN_PROGRESS' | 'COMPLETED' | 'FAILED';

export interface IdempotencyRecord {
  readonly scopedKey: string;
  readonly optionsHash: string;
  readonly payloadHash: string | null;
  readonly state: IdempotencyState;
  readonly httpStatus: number | null;
  readonly responseBody: unknown | null;
  readonly expiresAtMs: number;
  readonly updatedAtMs: number;
}

/**
 * AC-06-007: atomic reserve-before-decode idempotency with durable file journal (Local).
 * Hosted Map-backed Data Plane is hard-disabled (AC-06-006 Path B).
 */
export class DataPlaneIdempotencyStore {
  private readonly memory = new Map<string, IdempotencyRecord>();

  constructor(private readonly durableDir?: string) {
    if (durableDir) {
      fs.mkdirSync(durableDir, { recursive: true });
      this.rehydrate();
    }
  }

  private fileFor(key: string): string {
    const safe = key.replace(/[^A-Za-z0-9._:-]/g, '_').slice(0, 180);
    return path.join(this.durableDir!, `${safe}.json`);
  }

  private rehydrate(): void {
    if (!this.durableDir || !fs.existsSync(this.durableDir)) return;
    for (const name of fs.readdirSync(this.durableDir)) {
      if (!name.endsWith('.json')) continue;
      try {
        const raw = JSON.parse(fs.readFileSync(path.join(this.durableDir, name), 'utf8')) as IdempotencyRecord;
        if (raw?.scopedKey && raw.expiresAtMs > Date.now()) {
          this.memory.set(raw.scopedKey, raw);
        }
      } catch {
        /* ignore corrupt */
      }
    }
  }

  private persist(record: IdempotencyRecord): void {
    this.memory.set(record.scopedKey, record);
    if (!this.durableDir) return;
    const tmp = `${this.fileFor(record.scopedKey)}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(record) + '\n', 'utf8');
    fs.renameSync(tmp, this.fileFor(record.scopedKey));
  }

  public get(scopedKey: string): IdempotencyRecord | null {
    const existing = this.memory.get(scopedKey);
    if (!existing) return null;
    if (existing.expiresAtMs <= Date.now()) {
      this.memory.delete(scopedKey);
      return null;
    }
    return existing;
  }

  /**
   * Atomically reserve a key BEFORE decode/inference.
   * Returns existing COMPLETED for replay, CONFLICT for payload/options mismatch,
   * BUSY for another IN_PROGRESS holder, or RESERVED for the caller.
   */
  public reserveBeforeDecode(params: {
    readonly scopedKey: string;
    readonly optionsHash: string;
    readonly ttlMs?: number;
    readonly nowMs?: number;
  }):
    | { readonly outcome: 'RESERVED'; readonly record: IdempotencyRecord }
    | { readonly outcome: 'REPLAY'; readonly record: IdempotencyRecord }
    | { readonly outcome: 'CONFLICT' }
    | { readonly outcome: 'BUSY'; readonly record: IdempotencyRecord } {
    const now = params.nowMs ?? Date.now();
    const existing = this.get(params.scopedKey);
    if (existing) {
      if (existing.optionsHash !== params.optionsHash) {
        return { outcome: 'CONFLICT' };
      }
      if (existing.state === 'COMPLETED' && existing.httpStatus !== null) {
        return { outcome: 'REPLAY', record: existing };
      }
      if (existing.state === 'IN_PROGRESS') {
        return { outcome: 'BUSY', record: existing };
      }
    }
    const record: IdempotencyRecord = {
      scopedKey: params.scopedKey,
      optionsHash: params.optionsHash,
      payloadHash: null,
      state: 'IN_PROGRESS',
      httpStatus: null,
      responseBody: null,
      expiresAtMs: now + (params.ttlMs ?? 24 * 60 * 60 * 1000),
      updatedAtMs: now,
    };
    this.persist(record);
    return { outcome: 'RESERVED', record };
  }

  public complete(
    scopedKey: string,
    params: {
      readonly payloadHash: string;
      readonly httpStatus: number;
      readonly responseBody: unknown;
      readonly nowMs?: number;
    },
  ): IdempotencyRecord | null {
    const existing = this.get(scopedKey);
    if (!existing) return null;
    if (existing.payloadHash && existing.payloadHash !== params.payloadHash) {
      return null;
    }
    const record: IdempotencyRecord = {
      ...existing,
      payloadHash: params.payloadHash,
      state: 'COMPLETED',
      httpStatus: params.httpStatus,
      responseBody: params.responseBody,
      updatedAtMs: params.nowMs ?? Date.now(),
    };
    this.persist(record);
    return record;
  }

  public fail(scopedKey: string, nowMs = Date.now()): void {
    const existing = this.get(scopedKey);
    if (!existing) return;
    this.persist({
      ...existing,
      state: 'FAILED',
      updatedAtMs: nowMs,
    });
  }

  /** Test helper: simulate process restart by clearing memory and rehydrating durable dir. */
  public simulateRestart(): void {
    this.memory.clear();
    this.rehydrate();
  }
}
