/**
 * AC-13-002 — Latency histogram with bounded labels (no high-cardinality explosion).
 */
export const DEFAULT_LATENCY_BUCKETS_MS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000] as const;

export interface HistogramSnapshot {
  readonly name: string;
  readonly buckets: Readonly<Record<string, number>>;
  readonly count: number;
  readonly sumMs: number;
  readonly resets: number;
}

function normalizeRoute(route: string): string {
  const cleaned = route.split('?')[0].replace(/\/[0-9a-f-]{8,}/gi, '/:id');
  return cleaned.slice(0, 64);
}

function normalizeStatus(status: number): string {
  if (status >= 500) return '5xx';
  if (status >= 400) return '4xx';
  if (status >= 300) return '3xx';
  if (status >= 200) return '2xx';
  return 'other';
}

export class Aud13LatencyHistogram {
  private readonly buckets: number[];
  private counts: number[];
  private plusInf = 0;
  private sumMs = 0;
  private n = 0;
  private resets = 0;
  private readonly byRouteStatus = new Map<string, { count: number; sumMs: number }>();
  private readonly maxLabelKeys: number;

  constructor(buckets: readonly number[] = DEFAULT_LATENCY_BUCKETS_MS, maxLabelKeys = 64) {
    this.buckets = [...buckets].sort((a, b) => a - b);
    this.counts = this.buckets.map(() => 0);
    this.maxLabelKeys = maxLabelKeys;
  }

  public observe(latencyMs: number, labels?: { readonly route?: string; readonly status?: number }): void {
    const ms = Math.max(0, latencyMs);
    this.n += 1;
    this.sumMs += ms;
    let placed = false;
    for (let i = 0; i < this.buckets.length; i++) {
      if (ms <= this.buckets[i]) {
        this.counts[i] += 1;
        placed = true;
        break;
      }
    }
    if (!placed) this.plusInf += 1;

    if (labels?.route != null && labels.status != null) {
      const key = `${normalizeRoute(labels.route)}|${normalizeStatus(labels.status)}`;
      if (this.byRouteStatus.size >= this.maxLabelKeys && !this.byRouteStatus.has(key)) {
        // Drop new unbounded labels fail-closed (do not explode cardinality).
        return;
      }
      const prev = this.byRouteStatus.get(key) ?? { count: 0, sumMs: 0 };
      this.byRouteStatus.set(key, { count: prev.count + 1, sumMs: prev.sumMs + ms });
    }
  }

  public reset(): void {
    this.counts = this.buckets.map(() => 0);
    this.plusInf = 0;
    this.sumMs = 0;
    this.n = 0;
    this.byRouteStatus.clear();
    this.resets += 1;
  }

  public snapshot(name = 'http_request_duration_ms'): HistogramSnapshot {
    const buckets: Record<string, number> = {};
    for (let i = 0; i < this.buckets.length; i++) {
      buckets[`le_${this.buckets[i]}`] = this.counts[i];
    }
    buckets.le_inf = this.plusInf;
    return {
      name,
      buckets,
      count: this.n,
      sumMs: this.sumMs,
      resets: this.resets,
    };
  }

  public labelCardinality(): number {
    return this.byRouteStatus.size;
  }

  public renderPrometheus(): string {
    const snap = this.snapshot();
    const lines = [`# TYPE ${snap.name} histogram`, `# HELP ${snap.name} Request latency histogram`];
    let cumulative = 0;
    for (const b of this.buckets) {
      cumulative += snap.buckets[`le_${b}`] ?? 0;
      lines.push(`${snap.name}_bucket{le="${b}"} ${cumulative}`);
    }
    cumulative += snap.buckets.le_inf ?? 0;
    lines.push(`${snap.name}_bucket{le="+Inf"} ${cumulative}`);
    lines.push(`${snap.name}_sum ${snap.sumMs}`);
    lines.push(`${snap.name}_count ${snap.count}`);
    return lines.join('\n');
  }
}
