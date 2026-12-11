/**
 * AC-10-004 — Consent default-deny with explicit versioned affirmative grants.
 * Missing / null / malformed / stale / revoked consent never grants retention or training.
 */

export const CONSENT_POLICY_VERSION = 1 as const;

export type ConsentPurpose =
  | 'transcription'
  | 'audio_retention'
  | 'model_training'
  | 'external_provider';

export interface VersionedConsentGrant {
  readonly granted: true;
  readonly purpose: ConsentPurpose;
  readonly version: number;
  readonly recordedAtIso: string;
}

export interface ConsentDecision {
  readonly allowed: boolean;
  readonly reason:
    | 'EXPLICIT_GRANT'
    | 'DEFAULT_DENY'
    | 'MALFORMED'
    | 'STALE_VERSION'
    | 'REVOKED'
    | 'PURPOSE_MISMATCH';
}

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

/** Affirmative consent is ONLY boolean `true` with matching purpose + current version + ISO timestamp. */
export function evaluateExplicitConsent(input: {
  readonly value: unknown;
  readonly purpose: ConsentPurpose;
  readonly expectedVersion?: number;
  readonly grant?: Partial<VersionedConsentGrant> | null;
  readonly revoked?: boolean;
}): ConsentDecision {
  if (input.revoked === true) {
    return { allowed: false, reason: 'REVOKED' };
  }

  const expectedVersion = input.expectedVersion ?? CONSENT_POLICY_VERSION;

  // Legacy boolean-only path: only exact `true` can pass, and still requires grant metadata when provided.
  if (input.grant == null) {
    if (input.value === true) {
      return { allowed: false, reason: 'MALFORMED' }; // bare true without version/timestamp is insufficient
    }
    if (input.value === false || input.value == null || input.value === undefined) {
      return { allowed: false, reason: 'DEFAULT_DENY' };
    }
    return { allowed: false, reason: 'MALFORMED' };
  }

  const grant = input.grant;
  if (grant.granted !== true) {
    return { allowed: false, reason: 'DEFAULT_DENY' };
  }
  if (grant.purpose !== input.purpose) {
    return { allowed: false, reason: 'PURPOSE_MISMATCH' };
  }
  if (typeof grant.version !== 'number' || !Number.isSafeInteger(grant.version)) {
    return { allowed: false, reason: 'MALFORMED' };
  }
  if (grant.version !== expectedVersion) {
    return { allowed: false, reason: 'STALE_VERSION' };
  }
  if (typeof grant.recordedAtIso !== 'string' || !ISO_RE.test(grant.recordedAtIso)) {
    return { allowed: false, reason: 'MALFORMED' };
  }
  if (input.value !== true && input.value !== undefined) {
    // Explicit false / malformed overrides a grant object.
    if (input.value === false || input.value == null) {
      return { allowed: false, reason: 'DEFAULT_DENY' };
    }
    return { allowed: false, reason: 'MALFORMED' };
  }
  return { allowed: true, reason: 'EXPLICIT_GRANT' };
}

/** Normalize API body consent flags: omitted/null/malformed → false. Never default-true. */
export function resolveConsentFlag(raw: unknown): boolean {
  return raw === true;
}

export function buildVersionedGrant(params: {
  readonly purpose: ConsentPurpose;
  readonly granted: boolean;
  readonly version?: number;
  readonly recordedAtIso?: string;
}): VersionedConsentGrant | null {
  if (params.granted !== true) return null;
  return {
    granted: true,
    purpose: params.purpose,
    version: params.version ?? CONSENT_POLICY_VERSION,
    recordedAtIso: params.recordedAtIso ?? new Date().toISOString(),
  };
}
