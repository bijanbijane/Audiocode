/**
 * AC-13-004 — Shared correlation/trace contract across Browser/API/job without PII/audio.
 */
export const CORRELATION_HEADER = 'x-audiocode-correlation-id';
export const TRACE_HEADER = 'x-audiocode-trace-id';
export const PARENT_HEADER = 'x-audiocode-parent-operation-id';

export interface CorrelationContext {
  readonly correlationId: string;
  readonly traceId: string;
  readonly operationId: string;
  readonly parentOperationId?: string;
}

function newId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
  return `${prefix}_${rand.slice(0, 24)}`;
}

export function createCorrelationContext(parent?: CorrelationContext): CorrelationContext {
  const traceId = parent?.traceId ?? newId('tr');
  const correlationId = parent?.correlationId ?? newId('corr');
  return {
    correlationId,
    traceId,
    operationId: newId('op'),
    parentOperationId: parent?.operationId,
  };
}

export function correlationHeaders(ctx: CorrelationContext): Record<string, string> {
  const headers: Record<string, string> = {
    [CORRELATION_HEADER]: ctx.correlationId,
    [TRACE_HEADER]: ctx.traceId,
    'x-audiocode-operation-id': ctx.operationId,
  };
  if (ctx.parentOperationId) headers[PARENT_HEADER] = ctx.parentOperationId;
  return headers;
}

export function parseCorrelationHeaders(headers: Record<string, string | undefined>): CorrelationContext {
  const correlationId = headers[CORRELATION_HEADER] || headers['X-Audiocode-Correlation-Id'] || newId('corr');
  const traceId = headers[TRACE_HEADER] || headers['X-Audiocode-Trace-Id'] || newId('tr');
  const operationId = headers['x-audiocode-operation-id'] || newId('op');
  const parentOperationId = headers[PARENT_HEADER] || headers['X-Audiocode-Parent-Operation-Id'];
  return { correlationId, traceId, operationId, parentOperationId };
}

export function assertCorrelationSafePayload(payload: Record<string, unknown>): void {
  const blob = JSON.stringify(payload).toLowerCase();
  if (/\"transcript\"\s*:|audio\/(?:mpeg|wav)|bearer\s+[a-z0-9._-]{8,}/i.test(blob)) {
    throw new Error('CORRELATION_PAYLOAD_SENSITIVE');
  }
}

export interface StructuredTraceEvent {
  readonly correlationId: string;
  readonly traceId: string;
  readonly operationId: string;
  readonly parentOperationId?: string;
  readonly name: string;
  readonly status: 'ok' | 'error';
  readonly atIso: string;
}

export function buildTraceEvent(
  ctx: CorrelationContext,
  name: string,
  status: 'ok' | 'error' = 'ok',
): StructuredTraceEvent {
  return {
    correlationId: ctx.correlationId,
    traceId: ctx.traceId,
    operationId: ctx.operationId,
    parentOperationId: ctx.parentOperationId,
    name,
    status,
    atIso: new Date().toISOString(),
  };
}
