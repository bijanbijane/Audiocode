import type { SmartEditPreviewResult } from '../workflow/SmartAudioEditContracts';

export type PreviewRevisionState = 'PENDING' | 'CURRENT' | 'STALE' | 'FAILED';

export interface CachedPreviewEntry {
  readonly key: string;
  readonly projectId: string;
  readonly sourceAudioHash: string;
  readonly snapshotDigest: string;
  readonly state: PreviewRevisionState;
  readonly result: SmartEditPreviewResult | null;
}

export class PreviewRevisionCache {
  private readonly entries = new Map<string, CachedPreviewEntry>();

  constructor(private readonly maxEntries = 64) {}

  public makeKey(params: {
    readonly projectId: string;
    readonly sourceAudioHash: string;
    readonly snapshotDigest: string;
    readonly timelineRevision: number;
    readonly acousticQualityRevision: number;
    readonly configDigest: string;
  }): string {
    return [
      params.projectId,
      params.sourceAudioHash,
      params.snapshotDigest,
      params.timelineRevision,
      params.acousticQualityRevision,
      params.configDigest,
    ].join(':');
  }

  public get(key: string): CachedPreviewEntry | null {
    const entry = this.entries.get(key);
    if (!entry) return null;
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry;
  }

  public set(params: CachedPreviewEntry): void {
    this.entries.delete(params.key);
    this.entries.set(params.key, params);
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  public invalidateSnapshot(snapshotDigest: string): number {
    let removed = 0;
    for (const [key, entry] of this.entries) {
      if (entry.snapshotDigest === snapshotDigest) {
        this.entries.delete(key);
        removed++;
      }
    }
    return removed;
  }

  public invalidateSource(sourceAudioHash: string): number {
    let removed = 0;
    for (const [key, entry] of this.entries) {
      if (entry.sourceAudioHash === sourceAudioHash) {
        this.entries.delete(key);
        removed++;
      }
    }
    return removed;
  }

  public clear(): void {
    this.entries.clear();
  }

  public size(): number {
    return this.entries.size;
  }
}
