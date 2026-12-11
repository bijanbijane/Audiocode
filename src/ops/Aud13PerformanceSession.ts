/**
 * AC-13-010 — Session-owned PerformanceMonitor; empty snapshot is NOT_COLLECTED.
 */
import { PerformanceMonitor } from '../performance/PerformanceMonitor.ts';
import type { PerformanceSnapshot } from '../performance/PerformanceSample.ts';

export type PerformanceCollectionStatus = 'COLLECTING' | 'NOT_COLLECTED' | 'UNAVAILABLE';

export class Aud13PerformanceSession {
  private monitor: PerformanceMonitor | null = null;
  private status: PerformanceCollectionStatus = 'NOT_COLLECTED';

  public start(): PerformanceMonitor {
    this.monitor = new PerformanceMonitor();
    this.status = 'COLLECTING';
    return this.monitor;
  }

  public getMonitor(): PerformanceMonitor | null {
    return this.monitor;
  }

  public getStatus(): PerformanceCollectionStatus {
    return this.status;
  }

  public snapshot(): {
    readonly status: PerformanceCollectionStatus;
    readonly snapshot: PerformanceSnapshot | null;
  } {
    if (!this.monitor) {
      return { status: 'NOT_COLLECTED', snapshot: null };
    }
    const snap = this.monitor.getSnapshot();
    const metricKeys = snap?.metrics ? Object.keys(snap.metrics) : [];
    // Empty metrics must never look like a successful zeroed measurement.
    if (metricKeys.length === 0) {
      return { status: 'NOT_COLLECTED', snapshot: null };
    }
    return { status: 'COLLECTING', snapshot: snap };
  }

  public stop(): void {
    this.monitor = null;
    this.status = 'NOT_COLLECTED';
  }
}
