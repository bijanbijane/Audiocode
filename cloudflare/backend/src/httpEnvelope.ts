export type Freshness = 'FRESH' | 'STALE' | 'UNAVAILABLE';

export interface RequestMeta {
  readonly requestId: string;
  readonly generatedAt: string;
  readonly sourceAsOf: string;
  readonly freshness: Freshness;
}

export function requestIdFrom(request: Request): string {
  const raw = request.headers.get('X-Request-Id')?.trim() ?? '';
  if (/^[A-Za-z0-9._-]{8,128}$/.test(raw)) return raw;
  return `req_${crypto.randomUUID()}`;
}

export function successEnvelope(
  data: unknown,
  requestId: string,
  options?: { sourceAsOf?: string; freshness?: Freshness },
): Response {
  const generatedAt = new Date().toISOString();
  return Response.json(
    {
      data,
      meta: {
        requestId,
        generatedAt,
        sourceAsOf: options?.sourceAsOf ?? generatedAt,
        freshness: options?.freshness ?? 'FRESH',
      } satisfies RequestMeta,
    },
    { status: 200, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } },
  );
}

export function pageEnvelope(
  data: unknown,
  page: { nextCursor: string | null; hasMore: boolean; limit: number },
  requestId: string,
  options?: { sourceAsOf?: string; freshness?: Freshness },
): Response {
  const generatedAt = new Date().toISOString();
  return Response.json(
    {
      data,
      page,
      meta: {
        requestId,
        generatedAt,
        sourceAsOf: options?.sourceAsOf ?? generatedAt,
        freshness: options?.freshness ?? 'FRESH',
      },
    },
    { status: 200, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } },
  );
}

export function errorEnvelope(
  code: string,
  status: number,
  requestId: string,
  options?: { message?: string; retryable?: boolean; details?: unknown[] },
): Response {
  return Response.json(
    {
      error: {
        code,
        message: options?.message ?? code,
        requestId,
        retryable: options?.retryable ?? false,
        details: options?.details ?? [],
      },
    },
    { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } },
  );
}

export function decodeCursor(raw: string | null): { offset: number } | null {
  if (!raw) return { offset: 0 };
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as { o?: unknown };
    if (typeof parsed.o !== 'number' || !Number.isSafeInteger(parsed.o) || parsed.o < 0) return null;
    return { offset: parsed.o };
  } catch {
    return null;
  }
}

export function encodeCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ o: offset }), 'utf8').toString('base64url');
}

export function parseLimit(raw: string | null, fallback = 50, max = 100): number {
  if (raw === null || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < 1) return fallback;
  return Math.min(n, max);
}
