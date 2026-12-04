export interface LongSessionSnapshot {
  readonly uptimeMs: number;
  readonly capturedAtMs: number;
  readonly jsHeapUsedMb: number | null;
  readonly jsHeapLimitMb: number | null;
}

export class LongSessionMonitor {
  private readonly startedAtMs = Date.now();

  public getSnapshot(): LongSessionSnapshot {
    const perfMem = (performance as unknown as {
      memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number };
    })?.memory;

    return {
      uptimeMs: Math.max(0, Date.now() - this.startedAtMs),
      capturedAtMs: Date.now(),
      jsHeapUsedMb: perfMem ? Number((perfMem.usedJSHeapSize / (1024 * 1024)).toFixed(1)) : null,
      jsHeapLimitMb: perfMem ? Number((perfMem.jsHeapSizeLimit / (1024 * 1024)).toFixed(1)) : null,
    };
  }
}
