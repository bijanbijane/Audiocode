/**
 * Analytics event contract (A1).
 * Privacy: no audio, transcripts, project content, or raw PII payloads.
 */

export const ANALYTICS_SCHEMA_VERSION = 1;

export const ALLOWED_EVENT_NAMES = [
  "page_view",
  "cta_click",
  "auth_register",
  "auth_login",
  "studio_open",
  "billing_view",
  "admin_analytics_view",
] as const;

export type AnalyticsEventName = (typeof ALLOWED_EVENT_NAMES)[number];

export const ALLOWED_SURFACES = [
  "landing",
  "studio",
  "auth",
  "billing",
  "admin",
  "system",
  "unknown",
] as const;

export type AnalyticsSurface = (typeof ALLOWED_SURFACES)[number];

export const ALLOWED_REFERRER_CLASSES = [
  "direct",
  "internal",
  "search",
  "social",
  "email",
  "paid",
  "unknown",
] as const;

export type ReferrerClass = (typeof ALLOWED_REFERRER_CLASSES)[number];

export type AnalyticsIngestEvent = {
  eventName: AnalyticsEventName;
  eventVersion?: number;
  occurredAt?: string;
  sessionId?: string;
  surface?: AnalyticsSurface;
  referrerClass?: ReferrerClass;
  pathClass?: string;
  props?: Record<string, string | number | boolean | null>;
  idempotencyKey?: string;
};

export type AnalyticsIngestBody = {
  events: AnalyticsIngestEvent[];
};

const EVENT_NAME_SET = new Set<string>(ALLOWED_EVENT_NAMES);
const SURFACE_SET = new Set<string>(ALLOWED_SURFACES);
const REFERRER_SET = new Set<string>(ALLOWED_REFERRER_CLASSES);

/** Strip keys that could carry private project/audio content. */
const FORBIDDEN_PROP_KEYS = new Set([
  "transcript",
  "audio",
  "audioUrl",
  "projectContent",
  "rawText",
  "password",
  "token",
  "authorization",
]);

export function isAllowedEventName(name: unknown): name is AnalyticsEventName {
  return typeof name === "string" && EVENT_NAME_SET.has(name);
}

export function normalizeSurface(raw: unknown): AnalyticsSurface {
  return typeof raw === "string" && SURFACE_SET.has(raw)
    ? (raw as AnalyticsSurface)
    : "unknown";
}

export function normalizeReferrerClass(raw: unknown): ReferrerClass {
  return typeof raw === "string" && REFERRER_SET.has(raw)
    ? (raw as ReferrerClass)
    : "unknown";
}

export function sanitizeProps(
  props: unknown
): Record<string, string | number | boolean | null> {
  if (!props || typeof props !== "object" || Array.isArray(props)) return {};
  const out: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(props as Record<string, unknown>)) {
    if (FORBIDDEN_PROP_KEYS.has(k)) continue;
    if (k.length > 64) continue;
    if (
      v === null ||
      typeof v === "string" ||
      typeof v === "number" ||
      typeof v === "boolean"
    ) {
      if (typeof v === "string" && v.length > 256) {
        out[k] = v.slice(0, 256);
      } else {
        out[k] = v as string | number | boolean | null;
      }
    }
  }
  return out;
}

export function classifyReferrer(refererHeader: string | null): ReferrerClass {
  if (!refererHeader) return "direct";
  try {
    const host = new URL(refererHeader).hostname.toLowerCase();
    if (
      host.includes("google.") ||
      host.includes("bing.") ||
      host.includes("duckduckgo.")
    ) {
      return "search";
    }
    if (
      host.includes("twitter.") ||
      host.includes("x.com") ||
      host.includes("linkedin.") ||
      host.includes("facebook.")
    ) {
      return "social";
    }
    if (host.includes("audiocode") || host.endsWith("localhost")) {
      return "internal";
    }
  } catch {
    return "unknown";
  }
  return "unknown";
}
