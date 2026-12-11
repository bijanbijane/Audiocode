/**
 * AC-11-007 — Minimal Frontend Worker observability with redaction.
 * Never log Authorization, cookies, tokens, audio, or transcripts.
 */

const SENSITIVE_QUERY_KEYS = new Set([
  'token',
  'access_token',
  'refresh_token',
  'authorization',
  'password',
  'secret',
  'key',
  'api_key',
  'apikey',
]);

export function createRequestCorrelationId(request: Request): string {
  const incoming = request.headers.get('x-request-id')?.trim();
  if (incoming && /^[a-zA-Z0-9._-]{8,128}$/.test(incoming)) return incoming;
  return `fe_${crypto.randomUUID()}`;
}

export function redactUrlForLogs(rawUrl: string): string {
  try {
    const url = new URL(rawUrl);
    for (const key of [...url.searchParams.keys()]) {
      if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase())) {
        url.searchParams.set(key, 'REDACTED');
      }
    }
    return `${url.pathname}${url.search}`;
  } catch {
    return '[UNPARSEABLE_URL]';
  }
}

export function shouldLogFrontendEvent(status: number): boolean {
  return status >= 400 || status === 0;
}

export function buildFrontendLogLine(params: {
  readonly correlationId: string;
  readonly method: string;
  readonly url: string;
  readonly status: number;
  readonly durationMs: number;
}): string {
  return JSON.stringify({
    level: params.status >= 500 ? 'error' : params.status >= 400 ? 'warn' : 'info',
    service: 'audiocode-frontend',
    correlationId: params.correlationId,
    method: params.method,
    path: redactUrlForLogs(params.url),
    status: params.status,
    durationMs: params.durationMs,
  });
}

export function assertNoSensitiveLogPayload(line: string): void {
  // Allow key=REDACTED forms; reject live secrets / auth headers / audio content.
  if (
    /authorization\s*[:=]|bearer\s+[a-z0-9._-]{8,}|password=(?!REDACTED\b)[^&\s"]+|access_token=(?!REDACTED\b)[^&\s"]+|audio\/(?:mpeg|wav|webm)|"transcript"\s*:/i.test(
      line,
    )
  ) {
    throw new Error('FRONTEND_LOG_SENSITIVE_LEAK');
  }
}
