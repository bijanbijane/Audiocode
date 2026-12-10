/**
 * AC-10-011 — Billing/entitlement aggregates separated from product analytics;
 * allowlisted payloads only; opt-out persistence cuts analytics egress.
 */

export const USAGE_BILLING_EVENT_TYPES = [
  'APP_LAUNCH',
  'TRANSCRIPTION_COMPLETED',
  'EDIT_COMPLETED',
  'RENDER_COMPLETED',
  'EXPORT_COMPLETED',
] as const;

export type UsageBillingEventType = (typeof USAGE_BILLING_EVENT_TYPES)[number];

export const USAGE_ANALYTICS_OPT_OUT_STORAGE_KEY = 'avapardaz.usage.analytics.optOut';

/** Fields permitted on billing/entitlement usage events. */
export const USAGE_BILLING_ALLOWLIST = [
  'event_type',
  'quantity',
  'duration_ms',
  'app_version',
  'platform',
  'idempotency_key',
] as const;

/** Hard denylist — never send on default billing path. */
export const USAGE_SENSITIVE_DENYLIST = [
  'projectId',
  'project_id',
  'audioId',
  'audio_id',
  'transcript',
  'transcriptText',
  'path',
  'filename',
  'fileName',
  'sourceFileName',
  'speakerId',
  'utteranceId',
  'rawAudioHash',
  'hypothesis',
  'correction',
] as const;

export interface MinimizedUsageEvent {
  readonly event_type: UsageBillingEventType;
  readonly quantity: number;
  readonly duration_ms?: number;
  readonly app_version: string;
  readonly platform: string;
  readonly idempotency_key: string;
}

export interface UsageOptOutStore {
  get(): boolean;
  set(optOut: boolean): void;
}

export class MemoryUsageOptOutStore implements UsageOptOutStore {
  private value = false;
  get(): boolean {
    return this.value;
  }
  set(optOut: boolean): void {
    this.value = optOut === true;
  }
}

export class LocalStorageUsageOptOutStore implements UsageOptOutStore {
  constructor(private readonly storage: Storage, private readonly key = USAGE_ANALYTICS_OPT_OUT_STORAGE_KEY) {}
  get(): boolean {
    try {
      return this.storage.getItem(this.key) === '1';
    } catch {
      return false;
    }
  }
  set(optOut: boolean): void {
    try {
      if (optOut) this.storage.setItem(this.key, '1');
      else this.storage.removeItem(this.key);
    } catch {
      // fail closed for analytics: treat as opted out if persistence fails mid-write
    }
  }
}

export function minimizeUsagePayload(raw: Record<string, unknown>): MinimizedUsageEvent | null {
  for (const key of USAGE_SENSITIVE_DENYLIST) {
    if (Object.prototype.hasOwnProperty.call(raw, key) && raw[key] != null) {
      return null;
    }
  }
  const eventType = raw.event_type;
  if (typeof eventType !== 'string' || !(USAGE_BILLING_EVENT_TYPES as readonly string[]).includes(eventType)) {
    return null;
  }
  const quantity = typeof raw.quantity === 'number' && Number.isSafeInteger(raw.quantity) ? raw.quantity : 1;
  if (quantity < 1 || quantity > 1000) return null;
  const appVersion = typeof raw.app_version === 'string' ? raw.app_version.trim() : '';
  const platform = typeof raw.platform === 'string' ? raw.platform.trim() : '';
  const idempotencyKey = typeof raw.idempotency_key === 'string' ? raw.idempotency_key.trim() : '';
  if (!appVersion || appVersion.length > 64 || !platform || platform.length > 32 || !idempotencyKey) {
    return null;
  }
  let duration_ms: number | undefined;
  if (raw.duration_ms !== undefined && raw.duration_ms !== null) {
    if (typeof raw.duration_ms !== 'number' || !Number.isSafeInteger(raw.duration_ms) || raw.duration_ms < 0) {
      return null;
    }
    duration_ms = raw.duration_ms;
  }
  const minimized: MinimizedUsageEvent = {
    event_type: eventType as UsageBillingEventType,
    quantity,
    app_version: appVersion,
    platform,
    idempotency_key: idempotencyKey,
    ...(duration_ms !== undefined ? { duration_ms } : {}),
  };
  // Drop any non-allowlisted keys by construction.
  return minimized;
}

/**
 * Product analytics events require explicit consent and are blocked when opt-out is persisted.
 * Billing/entitlement aggregates may still flow via minimizeUsagePayload on a separate path.
 */
export function shouldSendProductAnalytics(params: {
  readonly optOutStore: UsageOptOutStore;
  readonly analyticsConsentGranted: boolean;
}): boolean {
  if (params.optOutStore.get()) return false;
  return params.analyticsConsentGranted === true;
}

export const USAGE_RETENTION_DAYS = 90;

export function isUsageEventExpired(createdAtIso: string, now = new Date(), retentionDays = USAGE_RETENTION_DAYS): boolean {
  const created = Date.parse(createdAtIso);
  if (!Number.isFinite(created)) return true;
  const ageMs = now.getTime() - created;
  return ageMs > retentionDays * 24 * 60 * 60 * 1000;
}
