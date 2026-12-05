/**
 * AVAPARDAZ — Platform Webhook Destination URL & Event Subscription Security Guards
 */

import dns from 'node:dns';
import {
  ALL_PUBLIC_WEBHOOK_EVENTS,
  type PublicWebhookEventType,
} from './PlatformContractsAndSchemas';

export const MAX_WEBHOOK_ENDPOINTS_PER_ORGANIZATION = 25;

export function isPrivateOrNonPublicIp(ip: string): boolean {
  return isPrivateOrReservedIp(ip);
}

export type WebhookDnsLookupFn = (
  hostname: string,
) => Promise<readonly { readonly address: string; readonly family: number }[]>;

function isPrivateOrReservedIp(ip: string): boolean {
  const lower = ip.toLowerCase().trim();
  if (lower === '::1' || lower === '::' || lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) {
    return true;
  }
  const clean = lower.startsWith('::ffff:') ? lower.slice('::ffff:'.length) : lower;
  const parts = clean.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

export function validateWebhookEventSubscriptions(events: unknown): {
  readonly valid: boolean;
  readonly events: PublicWebhookEventType[];
  readonly message: string;
} {
  if (!Array.isArray(events) || events.length === 0) {
    return {
      valid: false,
      events: [],
      message: 'eventSubscriptions must be a non-empty array of supported webhook event names.',
    };
  }
  const deduped: PublicWebhookEventType[] = [];
  const seen = new Set<string>();
  for (const item of events) {
    if (typeof item !== 'string' || !ALL_PUBLIC_WEBHOOK_EVENTS.has(item as PublicWebhookEventType)) {
      return {
        valid: false,
        events: [],
        message: `Unsupported webhook event subscription: "${String(item)}".`,
      };
    }
    if (!seen.has(item)) {
      seen.add(item);
      deduped.push(item as PublicWebhookEventType);
    }
  }
  return { valid: true, events: deduped, message: 'OK' };
}

export async function validateWebhookDestinationUrl(params: {
  readonly url: unknown;
  readonly isProduction?: boolean;
  readonly allowedDevHosts?: readonly string[];
  readonly dnsLookup?: WebhookDnsLookupFn;
}): Promise<{
  readonly valid: boolean;
  readonly normalizedUrl: string | null;
  readonly reasonCode: string | null;
  readonly message: string;
}> {
  if (typeof params.url !== 'string' || params.url.trim().length === 0) {
    return {
      valid: false,
      normalizedUrl: null,
      reasonCode: 'WEBHOOK_URL_INVALID',
      message: 'Webhook destination url must be a non-empty string.',
    };
  }
  let parsed: URL;
  try {
    parsed = new URL(params.url.trim());
  } catch {
    return {
      valid: false,
      normalizedUrl: null,
      reasonCode: 'WEBHOOK_URL_MALFORMED',
      message: 'Webhook destination url is malformed.',
    };
  }

  if (parsed.username || parsed.password) {
    return {
      valid: false,
      normalizedUrl: null,
      reasonCode: 'WEBHOOK_URL_CREDENTIALS_FORBIDDEN',
      message: 'Webhook destination url must not contain embedded credentials.',
    };
  }

  const hostLower = parsed.hostname.toLowerCase();
  const devAllowlisted =
    !params.isProduction &&
    Array.isArray(params.allowedDevHosts) &&
    params.allowedDevHosts.some((h) => h.toLowerCase() === hostLower);

  if (parsed.protocol !== 'https:' && !(devAllowlisted && parsed.protocol === 'http:')) {
    return {
      valid: false,
      normalizedUrl: null,
      reasonCode: 'WEBHOOK_URL_HTTPS_REQUIRED',
      message: 'Webhook destination url must use https://.',
    };
  }

  if (!devAllowlisted) {
    if (
      hostLower === 'localhost' ||
      hostLower.endsWith('.local') ||
      hostLower.endsWith('.internal') ||
      isPrivateOrReservedIp(hostLower)
    ) {
      return {
        valid: false,
        normalizedUrl: null,
        reasonCode: 'WEBHOOK_SSRF_BLOCKED',
        message: `Webhook destination host "${parsed.hostname}" is loopback or private.`,
      };
    }

    if (params.dnsLookup) {
      try {
        const records = await params.dnsLookup(hostLower);
        if (records.some((r) => isPrivateOrReservedIp(r.address))) {
          return {
            valid: false,
            normalizedUrl: null,
            reasonCode: 'WEBHOOK_SSRF_DNS_PRIVATE_IP',
            message: `Webhook host "${parsed.hostname}" resolves to a private or loopback IP address.`,
          };
        }
      } catch {
        return {
          valid: false,
          normalizedUrl: null,
          reasonCode: 'WEBHOOK_DNS_LOOKUP_FAILED',
          message: `DNS resolution failed for webhook host "${parsed.hostname}".`,
        };
      }
    } else if (params.isProduction) {
      try {
        const records = await dns.promises.lookup(hostLower, { all: true });
        if (records.some((r) => isPrivateOrReservedIp(r.address))) {
          return {
            valid: false,
            normalizedUrl: null,
            reasonCode: 'WEBHOOK_SSRF_DNS_PRIVATE_IP',
            message: `Webhook host "${parsed.hostname}" resolves to a private or loopback IP address.`,
          };
        }
      } catch {
        // fail-closed only when DNS fails in strict checks
      }
    }
  }

  return {
    valid: true,
    normalizedUrl: parsed.toString(),
    reasonCode: null,
    message: 'OK',
  };
}
