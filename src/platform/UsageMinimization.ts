/**
 * AC-09-009: Billing/License usage counters are allowlisted and minimized.
 * Product analytics remain optional with persistent opt-out.
 */

export const BILLING_USAGE_ALLOWLIST = [
  'APP_LAUNCH',
  'TRANSCRIPTION_COMPLETED',
  'EDIT_COMPLETED',
  'RENDER_COMPLETED',
  'EXPORT_COMPLETED',
] as const;

export type BillingUsageEventType = (typeof BILLING_USAGE_ALLOWLIST)[number];

export const USAGE_OPT_OUT_STORAGE_KEY = 'avapardaz.usage.optOut';

export function isBillingUsageEventType(value: string): value is BillingUsageEventType {
  return (BILLING_USAGE_ALLOWLIST as readonly string[]).includes(value);
}

export function readUsageOptOut(storage: {
  getItem(key: string): string | null;
}): boolean {
  return storage.getItem(USAGE_OPT_OUT_STORAGE_KEY) === '1';
}

export function writeUsageOptOut(
  storage: { setItem(key: string, value: string): void },
  optedOut: boolean,
): void {
  storage.setItem(USAGE_OPT_OUT_STORAGE_KEY, optedOut ? '1' : '0');
}

export function buildMinimalUsagePayload(input: {
  readonly eventType: string;
  readonly idempotencyKey: string;
  readonly quantity?: number;
  readonly durationMs?: number | null;
  readonly appVersion: string;
  readonly platform: string;
  /** Forbidden if present — stripped. */
  readonly projectName?: unknown;
  readonly transcriptText?: unknown;
  readonly filePath?: unknown;
  readonly audioBlob?: unknown;
}): Record<string, unknown> | null {
  if (!isBillingUsageEventType(input.eventType)) return null;
  return {
    eventType: input.eventType,
    idempotencyKey: input.idempotencyKey,
    quantity: input.quantity ?? 1,
    durationMs: input.durationMs ?? null,
    appVersion: input.appVersion,
    platform: input.platform,
  };
}

export function assertUsagePayloadMinimized(payload: Record<string, unknown>): void {
  const forbidden = ['projectName', 'transcriptText', 'filePath', 'audioBlob', 'tokens', 'pcm'];
  for (const key of forbidden) {
    if (key in payload) {
      throw new Error(`USAGE_PAYLOAD_NOT_MINIMIZED:${key}`);
    }
  }
  if (!isBillingUsageEventType(String(payload.eventType))) {
    throw new Error('USAGE_EVENT_TYPE_NOT_ALLOWLISTED');
  }
}
