/**
 * Client-side product analytics beacon (A1).
 * Respects UsageMinimization opt-out. Never sends transcripts/audio/project content.
 */

import { readUsageOptOut } from '../platform/UsageMinimization';

export type BeaconEventName =
  | 'page_view'
  | 'cta_click'
  | 'auth_register'
  | 'auth_login'
  | 'studio_open'
  | 'billing_view'
  | 'admin_analytics_view';

export type BeaconSurface =
  | 'landing'
  | 'studio'
  | 'auth'
  | 'billing'
  | 'admin'
  | 'system'
  | 'unknown';

export type BeaconEvent = {
  readonly eventName: BeaconEventName;
  readonly surface?: BeaconSurface;
  readonly pathClass?: string;
  readonly props?: Record<string, string | number | boolean | null>;
  readonly idempotencyKey?: string;
  readonly sessionId?: string;
};

const FORBIDDEN_PROP_KEYS = new Set([
  'transcript',
  'audio',
  'audioUrl',
  'projectContent',
  'rawText',
  'password',
  'token',
  'authorization',
]);

function sanitizeProps(
  props: Record<string, string | number | boolean | null> | undefined,
): Record<string, string | number | boolean | null> {
  if (!props) return {};
  const out: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(props)) {
    if (FORBIDDEN_PROP_KEYS.has(k)) continue;
    out[k] = typeof v === 'string' ? v.slice(0, 256) : v;
  }
  return out;
}

export type AnalyticsBeaconOptions = {
  readonly basePath?: string;
  readonly fetchImpl?: typeof fetch;
  readonly storage?: { getItem(key: string): string | null };
  readonly accessToken?: string | null;
};

/**
 * Fire-and-forget analytics ingest. Failures never throw to product UI.
 * Returns false when opted out or when the network call fails.
 */
export async function sendAnalyticsEvents(
  events: readonly BeaconEvent[],
  options: AnalyticsBeaconOptions = {},
): Promise<boolean> {
  const storage =
    options.storage ??
    (typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null);
  if (storage && readUsageOptOut(storage)) return false;
  if (!events.length) return false;

  const basePath = (options.basePath ?? '/platform-api').replace(/\/+$/, '');
  const fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (options.accessToken) {
    headers.Authorization = `Bearer ${options.accessToken}`;
  }

  try {
    const response = await fetchImpl(`${basePath}/api/v1/analytics/events`, {
      method: 'POST',
      credentials: 'same-origin',
      headers,
      body: JSON.stringify({
        events: events.map((event) => ({
          eventName: event.eventName,
          surface: event.surface ?? 'unknown',
          pathClass: event.pathClass,
          props: sanitizeProps(event.props),
          idempotencyKey: event.idempotencyKey,
          sessionId: event.sessionId,
          occurredAt: new Date().toISOString(),
        })),
      }),
    });
    return response.ok;
  } catch {
    return false;
  }
}
