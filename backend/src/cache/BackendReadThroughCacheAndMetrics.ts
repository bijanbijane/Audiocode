import type { FastifyInstanceLike, FastifyReplyLike } from '../PlatformBackendServices';

interface CacheEntry<T> {
  readonly value: T;
  readonly expiresAtMs: number;
}

/** AC-13-002 — bounded latency histogram (backend-local; mirrors src/ops/Aud13MetricsHistogram). */
const LATENCY_BUCKETS_MS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000] as const;

class BoundedLatencyHistogram {
  private readonly buckets = [...LATENCY_BUCKETS_MS];
  private counts = this.buckets.map(() => 0);
  private plusInf = 0;
  private sumMs = 0;
  private n = 0;
  private resets = 0;
  private readonly byRouteStatus = new Map<string, number>();
  private readonly maxLabelKeys = 64;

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
      const route = labels.route.split('?')[0].replace(/\/[0-9a-f-]{8,}/gi, '/:id').slice(0, 64);
      const status =
        labels.status >= 500 ? '5xx' : labels.status >= 400 ? '4xx' : labels.status >= 300 ? '3xx' : labels.status >= 200 ? '2xx' : 'other';
      const key = `${route}|${status}`;
      if (this.byRouteStatus.size >= this.maxLabelKeys && !this.byRouteStatus.has(key)) return;
      this.byRouteStatus.set(key, (this.byRouteStatus.get(key) ?? 0) + 1);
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

  public get count(): number {
    return this.n;
  }

  public get labelCardinality(): number {
    return this.byRouteStatus.size;
  }

  public renderPrometheus(name = 'paudio_backend_http_request_duration_ms'): string {
    const lines = [`# TYPE ${name} histogram`, `# HELP ${name} Request latency histogram`];
    let cumulative = 0;
    for (let i = 0; i < this.buckets.length; i++) {
      cumulative += this.counts[i];
      lines.push(`${name}_bucket{le="${this.buckets[i]}"} ${cumulative}`);
    }
    cumulative += this.plusInf;
    lines.push(`${name}_bucket{le="+Inf"} ${cumulative}`);
    lines.push(`${name}_sum ${this.sumMs}`);
    lines.push(`${name}_count ${this.n}`);
    return lines.join('\n');
  }
}

/**
 * Section 121: Single-Flight Stampede-Resistant Read-Through Cache & Privacy-Safe Prometheus Metrics Exporter
 */
export class SingleFlightReadThroughCache {
  private readonly cache = new Map<string, CacheEntry<unknown>>();
  private readonly inFlightPromises = new Map<string, Promise<unknown>>();
  private readonly maxEntries: number;
  private invalidationGeneration = 0;

  public hitsCount = 0;
  public missesCount = 0;
  public coalescedRequestsSaved = 0;

  public get currentSize(): number {
    return this.cache.size;
  }

  constructor(maxEntries: number = 10_000) {
    this.maxEntries =
      Number.isFinite(maxEntries) && maxEntries >= 1 ? Math.floor(maxEntries) : 10_000;
  }

  /**
   * Retrieve from cache or execute exactly one concurrent DB query across all parallel callers for the same key (Single-Flight)
   */
  public async getOrComputeSingleFlight<T>(
    key: string,
    ttlMs: number,
    loaderFn: () => Promise<T>,
  ): Promise<T> {
    const now = Date.now();
    const existing = this.cache.get(key) as CacheEntry<T> | undefined;

    if (existing && existing.expiresAtMs > now) {
      this.hitsCount++;
      return existing.value;
    }
    if (existing) {
      this.cache.delete(key);
    }

    const activePromise = this.inFlightPromises.get(key) as Promise<T> | undefined;
    if (activePromise) {
      this.coalescedRequestsSaved++;
      return activePromise;
    }

    this.missesCount++;
    const startGeneration = this.invalidationGeneration;
    const safeTtlMs = Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : 0;
    const loadPromise = (async () => {
      try {
        const freshValue = await loaderFn();
        // Only populate cache if no invalidation occurred while loader was in flight and TTL > 0
        if (this.invalidationGeneration === startGeneration && safeTtlMs > 0) {
          const writeNow = Date.now();
          if (this.cache.size >= this.maxEntries && !this.cache.has(key)) {
            for (const [k, entry] of this.cache.entries()) {
              if (entry.expiresAtMs <= writeNow) {
                this.cache.delete(k);
              }
            }
            while (this.cache.size >= this.maxEntries) {
              const oldestKey = this.cache.keys().next().value;
              if (oldestKey === undefined) break;
              this.cache.delete(oldestKey);
            }
          }
          this.cache.set(key, {
            value: freshValue,
            expiresAtMs: writeNow + safeTtlMs,
          });
        }
        return freshValue;
      } finally {
        this.inFlightPromises.delete(key);
      }
    })();

    this.inFlightPromises.set(key, loadPromise);
    return loadPromise;
  }

  /**
   * Instant cache invalidation when a model version is REVOKED or rollout state changes (Section 40)
   */
  public invalidateByPrefix(keyPrefix: string): number {
    this.invalidationGeneration++;
    let removed = 0;
    for (const k of this.cache.keys()) {
      if (k.startsWith(keyPrefix)) {
        this.cache.delete(k);
        removed++;
      }
    }
    return removed;
  }
}

export class BackendMetricsExporter {
  private totalHttpRequests = 0;
  private totalHttpErrors5xx = 0;
  private sumLatencyMs = 0;
  // AC-13-002 — SLI latency histogram with bounded route/status labels.
  private readonly latencyHistogram = new BoundedLatencyHistogram();

  constructor(private readonly sharedCache: SingleFlightReadThroughCache) {}

  public recordRequestLatency(url: string, statusCode: number, elapsedTimeMs: number): void {
    if (url === '/metrics' || url === '/healthz') return;
    this.totalHttpRequests++;
    if (Number.isFinite(statusCode) && statusCode >= 500) this.totalHttpErrors5xx++;
    if (Number.isFinite(elapsedTimeMs) && elapsedTimeMs >= 0) {
      this.sumLatencyMs += elapsedTimeMs;
      this.latencyHistogram.observe(elapsedTimeMs, { route: url, status: statusCode });
    }
  }

  public resetMetricsForTests(): void {
    this.totalHttpRequests = 0;
    this.totalHttpErrors5xx = 0;
    this.sumLatencyMs = 0;
    this.latencyHistogram.reset();
  }

  public getHistogramCountForTests(): number {
    return this.latencyHistogram.count;
  }

  public getHistogramCardinalityForTests(): number {
    return this.latencyHistogram.labelCardinality;
  }

  public registerHooksAndEndpoint(
    fastify: FastifyInstanceLike & {
      addHook?: (
        name: 'onResponse',
        fn: (
          req: { url: string },
          reply: { statusCode: number; elapsedTime: number },
        ) => Promise<void>,
      ) => void;
    },
  ): void {
    if (fastify.addHook) {
      fastify.addHook('onResponse', async (request, reply) => {
        this.recordRequestLatency(request.url, reply.statusCode, reply.elapsedTime);
      });
    }

    /**
     * Standard Prometheus Exposition Format endpoint (zero user PII or project data)
     */
    fastify.get('/metrics', async (_request, reply: FastifyReplyLike) => {
      const mem = process.memoryUsage();
      const avgLatencyMs =
        this.totalHttpRequests > 0 ? this.sumLatencyMs / this.totalHttpRequests : 0;

      const lines = [
        '# HELP paudio_backend_http_requests_total Total HTTP requests processed',
        '# TYPE paudio_backend_http_requests_total counter',
        `paudio_backend_http_requests_total ${this.totalHttpRequests}`,
        '',
        '# HELP paudio_backend_http_errors_5xx_total Total 5xx server errors',
        '# TYPE paudio_backend_http_errors_5xx_total counter',
        `paudio_backend_http_errors_5xx_total ${this.totalHttpErrors5xx}`,
        '',
        '# HELP paudio_backend_http_avg_latency_ms Average HTTP request latency in milliseconds',
        '# TYPE paudio_backend_http_avg_latency_ms gauge',
        `paudio_backend_http_avg_latency_ms ${avgLatencyMs.toFixed(3)}`,
        '',
        this.latencyHistogram.renderPrometheus(),
        '',
        '# HELP paudio_backend_cache_hits_total Single-flight cache hits',
        '# TYPE paudio_backend_cache_hits_total counter',
        `paudio_backend_cache_hits_total ${this.sharedCache.hitsCount}`,
        '',
        '# HELP paudio_backend_cache_coalesced_saved_total DB queries prevented by single-flight coalescing',
        '# TYPE paudio_backend_cache_coalesced_saved_total counter',
        `paudio_backend_cache_coalesced_saved_total ${this.sharedCache.coalescedRequestsSaved}`,
        '',
        '# HELP paudio_backend_process_rss_bytes Resident set size memory in bytes',
        '# TYPE paudio_backend_process_rss_bytes gauge',
        `paudio_backend_process_rss_bytes ${mem.rss}`,
      ];

      reply.header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
      return reply.send(lines.join('\n') + '\n');
    });
  }
}
