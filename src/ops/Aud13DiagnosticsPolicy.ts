/**
 * AC-13-001 / AC-13-007 — Local-first diagnostics with optional managed opt-in.
 * Default: zero egress. Opt-in requires versioned consent + allowlisted fields only.
 */
export const DIAGNOSTICS_CONSENT_VERSION = 'aud13-diagnostics-consent-v1';

export const DIAGNOSTICS_ALLOWLIST_FIELDS = [
  'severity',
  'subsystem',
  'code',
  'message',
  'operationId',
  'correlationId',
  'timestampIso',
  'appVersion',
  'deliveryStatus',
] as const;

export type DiagnosticsMode = 'LOCAL_ONLY' | 'MANAGED_OPT_IN';

export interface DiagnosticsConsentRecord {
  readonly version: string;
  readonly optedIn: boolean;
  readonly decidedAtIso: string;
  readonly accountId?: string;
}

export type DiagnosticsDeliveryStatus = 'IDLE' | 'QUEUED' | 'DELIVERED' | 'FAILED' | 'BLOCKED_OPT_OUT';

export function resolveDiagnosticsMode(consent: DiagnosticsConsentRecord | null): DiagnosticsMode {
  if (
    consent &&
    consent.optedIn === true &&
    consent.version === DIAGNOSTICS_CONSENT_VERSION
  ) {
    return 'MANAGED_OPT_IN';
  }
  return 'LOCAL_ONLY';
}

export function sanitizeForRemoteEgress(payload: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of DIAGNOSTICS_ALLOWLIST_FIELDS) {
    if (key in payload) out[key] = payload[key];
  }
  const forbidden = ['audio', 'transcript', 'token', 'authorization', 'path', 'pcm', 'wav'];
  for (const k of Object.keys(out)) {
    const v = out[k];
    if (typeof v === 'string' && forbidden.some((f) => k.toLowerCase().includes(f))) {
      delete out[k];
    }
  }
  return out;
}

export function assertNoSensitiveDiagnosticsPayload(payload: Record<string, unknown>): void {
  const blob = JSON.stringify(payload).toLowerCase();
  if (
    /\"authorization\"|bearer\s+[a-z0-9._-]{8,}|\"transcript\"\s*:|audio\/(?:mpeg|wav|webm)|\\\\[a-z]:\\\\/i.test(
      blob,
    )
  ) {
    throw new Error('DIAGNOSTICS_SENSITIVE_PAYLOAD');
  }
}

export class Aud13ManagedDiagnosticsBridge {
  private consent: DiagnosticsConsentRecord | null = null;
  private deliveryStatus: DiagnosticsDeliveryStatus = 'IDLE';
  private readonly sent: Array<Record<string, unknown>> = [];
  private failNext = false;

  public setConsent(consent: DiagnosticsConsentRecord | null): void {
    this.consent = consent;
    if (resolveDiagnosticsMode(consent) === 'LOCAL_ONLY') {
      this.deliveryStatus = 'BLOCKED_OPT_OUT';
    }
  }

  public getConsent(): DiagnosticsConsentRecord | null {
    return this.consent;
  }

  public getMode(): DiagnosticsMode {
    return resolveDiagnosticsMode(this.consent);
  }

  public getDeliveryStatus(): DiagnosticsDeliveryStatus {
    return this.deliveryStatus;
  }

  public getEgressCount(): number {
    return this.sent.length;
  }

  public forceNextDeliveryFailure(): void {
    this.failNext = true;
  }

  public exportSanitizedBundle(events: readonly Record<string, unknown>[]): {
    readonly mode: DiagnosticsMode;
    readonly events: readonly Record<string, unknown>[];
    readonly degradedStorage: boolean;
  } {
    return {
      mode: resolveDiagnosticsMode(this.consent),
      events: events.map((e) => sanitizeForRemoteEgress(e)),
      degradedStorage: false,
    };
  }

  public tryDeliver(event: Record<string, unknown>): DiagnosticsDeliveryStatus {
    if (resolveDiagnosticsMode(this.consent) !== 'MANAGED_OPT_IN') {
      this.deliveryStatus = 'BLOCKED_OPT_OUT';
      return this.deliveryStatus;
    }
    const sanitized = sanitizeForRemoteEgress(event);
    assertNoSensitiveDiagnosticsPayload(sanitized);
    if (this.failNext) {
      this.failNext = false;
      this.deliveryStatus = 'FAILED';
      return this.deliveryStatus;
    }
    this.sent.push(sanitized);
    this.deliveryStatus = 'DELIVERED';
    return this.deliveryStatus;
  }
}
