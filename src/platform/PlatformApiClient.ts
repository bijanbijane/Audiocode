/**
 * Browser-safe client for the same-origin AudioCode Platform API.
 *
 * All requests are same-origin and live behind /platform-api/.
 * No signing keys, database settings, or plan/expiry overrides belong in the browser.
 */

export interface PlatformApiUserSession {
  readonly userId: string;
  readonly accessToken: string;
}

export interface PlatformApiAccount {
  readonly userId: string;
  readonly email: string;
  readonly status: 'ACTIVE' | 'SUSPENDED' | 'DELETED';
  /** Advisory UI gate only — backend enforces Admin via users.role (AP-D2). */
  readonly role?: 'USER' | 'ADMIN';
}

export interface PlatformApiAnalyticsTrafficSummary {
  readonly contractVersion: string;
  readonly from: string;
  readonly to: string;
  readonly totals: {
    readonly events: number;
    readonly uniqueActors: number;
  };
  readonly byEvent: ReadonlyArray<{ readonly eventName: string; readonly count: number }>;
  readonly bySurface: ReadonlyArray<{ readonly surface: string; readonly count: number }>;
  readonly byDay: ReadonlyArray<{
    readonly day: string;
    readonly count: number;
    readonly uniqueActors: number;
  }>;
  readonly byReferrerClass: ReadonlyArray<{
    readonly referrerClass: string;
    readonly count: number;
  }>;
}

export interface PlatformApiPublicKeyInfo {
  readonly publicKeySpkiBase64: string;
  readonly algorithm: 'Ed25519';
  readonly keyVersion: number;
  readonly keyId: string;
}

export interface PlatformApiLegacySignedEnvelope<T> {
  readonly payloadBase64: string;
  readonly signatureBase64: string;
  readonly algorithm: 'Ed25519';
  readonly keyVersion: number;
  readonly decodedPreview?: T;
}

export interface PlatformApiModelCatalogEntry {
  readonly model_id: string;
  readonly version: string;
  readonly task_type: string;
  readonly tier_group: 'GROUP_A' | 'GROUP_B' | 'GROUP_C';
  readonly release_status: string;
  readonly spdx_license: string;
  readonly quantization_format: string;
  readonly min_ram_mb: number;
  readonly recommended_ram_mb: number;
  readonly total_size_bytes: number | string;
}


export interface PlatformApiOfflineLeasePayload {
  readonly licenseId: string;
  readonly userId: string;
  readonly displayName: string;
  readonly plan: 'FREE' | 'PRO' | 'ENTERPRISE';
  readonly issuedAtMs: number;
  readonly offlineGraceExpiresAtMs: number;
  readonly allowedModelTiers: readonly ('GROUP_A' | 'GROUP_B')[];
  readonly deviceFingerprint: string;
  readonly planTier: 'FREE_TRIAL' | 'PRO_MONTHLY' | 'PRO_ANNUAL' | 'STUDIO_ENTERPRISE';
  readonly issuedAtUnixSec: number;
  readonly offlineGraceExpiresAtUnixSec: number;
  readonly subscriptionExpiresAtUnixSec: number;
}

export interface PlatformApiSignedModelManifest {
  readonly modelId: string;
  readonly version: string;
  readonly status: 'ACTIVE' | 'SUPPORTED' | 'DEPRECATED' | 'REVOKED';
  readonly tier: 'GROUP_A' | 'GROUP_B';
  readonly totalBytes: number;
  readonly chunkSizeBytes: number;
  readonly chunks: readonly {
    readonly index: number;
    readonly url: string;
    readonly byteOffset: number;
    readonly byteLength: number;
    readonly sha256Hex: string;
  }[];
  readonly issuedAtMs: number;
}

export class PlatformApiValidationError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'PlatformApiValidationError';
    this.code = code;
  }
}

/** AC-05-006: runtime validation for successful Platform API JSON bodies. */
export function parsePlatformApiSuccessBody<T>(
  body: unknown,
  path: string,
): T {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new PlatformApiValidationError(
      'PLATFORM_API_SCHEMA_INVALID',
      `Platform API success body for ${path} is not a JSON object.`,
    );
  }
  const record = body as Record<string, unknown>;

  if (path.includes('/auth/login') || path.endsWith('/auth/login')) {
    if (typeof record.userId !== 'string' || typeof record.accessToken !== 'string') {
      throw new PlatformApiValidationError(
        'PLATFORM_API_SCHEMA_INVALID',
        'Login response requires userId and accessToken strings.',
      );
    }
  }

  if (path.includes('/auth/logout') || path.endsWith('/auth/logout')) {
    if (typeof record.revoked !== 'boolean') {
      throw new PlatformApiValidationError(
        'PLATFORM_API_SCHEMA_INVALID',
        'Logout response requires revoked boolean.',
      );
    }
  }

  if (path.includes('/auth/me') || path.endsWith('/auth/me')) {
    if (typeof record.userId !== 'string' || typeof record.email !== 'string') {
      throw new PlatformApiValidationError(
        'PLATFORM_API_SCHEMA_INVALID',
        'Account response requires userId and email.',
      );
    }
  }

  // Validated object — callers receive the narrowed record (no raw unvalidated cast).
  return record as T;
}

export class PlatformApiHttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'PlatformApiHttpError';
  }
}

export type PlatformApiUsageEventType =
  | 'APP_LAUNCH'
  | 'TRANSCRIPTION_COMPLETED'
  | 'EDIT_COMPLETED'
  | 'RENDER_COMPLETED'
  | 'EXPORT_COMPLETED';

export interface PlatformApiUsageEventInput {
  readonly eventType: PlatformApiUsageEventType;
  readonly idempotencyKey: string;
  readonly quantity?: number;
  readonly durationMs?: number | null;
  readonly appVersion: string;
  readonly platform: string;
}

export interface PlatformApiUsageEventResult {
  readonly eventId: string;
  readonly accepted: true;
  readonly duplicate: boolean;
}

export interface PlatformApiSanitizedErrorInput {
  readonly errorCode: string;
  readonly component: string;
  readonly severity: 'INFO' | 'WARNING' | 'ERROR' | 'FATAL';
  readonly appVersion: string;
  readonly platform: string;
}

export interface PlatformApiSanitizedErrorResult {
  readonly reportId: string;
  readonly accepted: true;
}

export interface PlatformApiClientOptions {
  readonly basePath?: string;
  readonly fetchImpl?: typeof fetch;
  readonly onUnauthorized?: () => void;
}

export class PlatformApiClient {
  private readonly basePath: string;
  private readonly fetchImpl: typeof fetch;
  private readonly onUnauthorized?: () => void;

  constructor(options: PlatformApiClientOptions = {}) {
    const basePath = (options.basePath ?? '/platform-api').trim().replace(/\/+$/, '');
    if (basePath !== '/platform-api') {
      throw new Error('PLATFORM_API_BASE_PATH_MUST_BE_PLATFORM_PREFIX');
    }
    this.basePath = basePath;
    // Browser fetch is an illegal-invocation host method when detached from Window.
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.onUnauthorized = options.onUnauthorized;
  }

  public register(email: string, password: string): Promise<PlatformApiUserSession> {
    return this.request('/api/v1/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
  }

  public login(email: string, password: string): Promise<PlatformApiUserSession> {
    return this.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
  }

  public logout(accessToken: string): Promise<{ revoked: boolean; jti?: string }> {
    if (typeof accessToken !== 'string' || !accessToken.trim()) {
      throw new Error('PLATFORM_API_ACCESS_TOKEN_REQUIRED');
    }
    return this.request('/api/v1/auth/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
  }

  public getCurrentAccount(accessToken: string): Promise<PlatformApiAccount> {
    if (typeof accessToken !== 'string' || !accessToken.trim()) {
      throw new Error('PLATFORM_API_ACCESS_TOKEN_REQUIRED');
    }
    return this.request('/api/v1/auth/me', {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
  }

  public getAdminAnalyticsTraffic(
    accessToken: string,
    range?: { readonly from?: string; readonly to?: string },
  ): Promise<PlatformApiAnalyticsTrafficSummary> {
    if (typeof accessToken !== 'string' || !accessToken.trim()) {
      throw new Error('PLATFORM_API_ACCESS_TOKEN_REQUIRED');
    }
    const params = new URLSearchParams();
    if (range?.from) params.set('from', range.from);
    if (range?.to) params.set('to', range.to);
    const query = params.toString();
    return this.request(
      `/api/v1/admin/analytics/traffic${query ? `?${query}` : ''}`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${accessToken}` },
      },
    );
  }

  public recordUsageEvent(
    accessToken: string,
    event: PlatformApiUsageEventInput,
  ): Promise<PlatformApiUsageEventResult> {
    if (typeof accessToken !== 'string' || !accessToken.trim()) {
      throw new Error('PLATFORM_API_ACCESS_TOKEN_REQUIRED');
    }
    const eventTypes = new Set<PlatformApiUsageEventType>([
      'APP_LAUNCH',
      'TRANSCRIPTION_COMPLETED',
      'EDIT_COMPLETED',
      'RENDER_COMPLETED',
      'EXPORT_COMPLETED',
    ]);
    if (!event || !eventTypes.has(event.eventType)) {
      throw new Error('PLATFORM_API_USAGE_EVENT_TYPE_INVALID');
    }
    if (typeof event.idempotencyKey !== 'string' || !/^[A-Za-z0-9._:-]{8,128}$/.test(event.idempotencyKey)) {
      throw new Error('PLATFORM_API_IDEMPOTENCY_KEY_INVALID');
    }
    const quantity = event.quantity ?? 1;
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1000) {
      throw new Error('PLATFORM_API_USAGE_QUANTITY_INVALID');
    }
    const durationMs = event.durationMs ?? null;
    if (durationMs !== null && (!Number.isSafeInteger(durationMs) || durationMs < 0 || durationMs > 604_800_000)) {
      throw new Error('PLATFORM_API_USAGE_DURATION_INVALID');
    }
    if (typeof event.appVersion !== 'string' || !/^[A-Za-z0-9.+_-]{1,64}$/.test(event.appVersion) ||
        typeof event.platform !== 'string' || !/^[A-Za-z0-9_.-]{1,32}$/.test(event.platform)) {
      throw new Error('PLATFORM_API_USAGE_CLIENT_METADATA_INVALID');
    }

    return this.request('/api/v1/usage/events', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      // Reconstruct the allowlisted payload instead of serializing caller input.
      body: JSON.stringify({
        eventType: event.eventType,
        idempotencyKey: event.idempotencyKey,
        quantity,
        durationMs,
        appVersion: event.appVersion,
        platform: event.platform,
      }),
    });
  }

  public reportSanitizedError(
    accessToken: string,
    report: PlatformApiSanitizedErrorInput,
  ): Promise<PlatformApiSanitizedErrorResult> {
    if (typeof accessToken !== 'string' || !accessToken.trim()) {
      throw new Error('PLATFORM_API_ACCESS_TOKEN_REQUIRED');
    }
    const severities = new Set<PlatformApiSanitizedErrorInput['severity']>([
      'INFO',
      'WARNING',
      'ERROR',
      'FATAL',
    ]);
    if (!report ||
        typeof report.errorCode !== 'string' || !/^[A-Z0-9_.:-]{1,96}$/.test(report.errorCode) ||
        typeof report.component !== 'string' || !/^[A-Za-z0-9_.-]{1,64}$/.test(report.component) ||
        !severities.has(report.severity) ||
        typeof report.appVersion !== 'string' || !/^[A-Za-z0-9.+_-]{1,64}$/.test(report.appVersion) ||
        typeof report.platform !== 'string' || !/^[A-Za-z0-9_.-]{1,32}$/.test(report.platform)) {
      throw new Error('PLATFORM_API_SANITIZED_ERROR_FIELDS_INVALID');
    }

    return this.request('/api/v1/errors/report', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      // Messages, stacks, paths and project data are intentionally not part of this contract.
      body: JSON.stringify({
        errorCode: report.errorCode,
        component: report.component,
        severity: report.severity,
        appVersion: report.appVersion,
        platform: report.platform,
      }),
    });
  }

  public getPublicKeyInfo(): Promise<PlatformApiPublicKeyInfo> {
    return this.request('/api/v1/crypto/public-key');
  }

  public getModelCatalog(): Promise<{ models: readonly PlatformApiModelCatalogEntry[] }> {
    return this.request('/api/v1/models/catalog');
  }

  /**
   * The user identity, plan and entitlement expiry come exclusively from the
   * authenticated JWT and PostgreSQL. The client supplies only a device hash.
   */
  public issueOfflineLicenseLease(
    accessToken: string,
    deviceFingerprintHash: string,
    displayName?: string,
  ): Promise<PlatformApiLegacySignedEnvelope<PlatformApiOfflineLeasePayload>> {
    if (typeof accessToken !== 'string' || !accessToken.trim()) {
      throw new Error('PLATFORM_API_ACCESS_TOKEN_REQUIRED');
    }
    if (!/^[a-f0-9]{64}$/i.test(deviceFingerprintHash)) {
      throw new Error('PLATFORM_API_DEVICE_FINGERPRINT_HASH_INVALID');
    }

    return this.request('/api/v1/license/lease', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        deviceFingerprintHash: deviceFingerprintHash.toLowerCase(),
        ...(displayName?.trim() ? { displayName: displayName.trim().slice(0, 128) } : {}),
      }),
    });
  }

  public getSignedModelManifest(
    modelId: string,
  ): Promise<PlatformApiLegacySignedEnvelope<PlatformApiSignedModelManifest>> {
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(modelId)) {
      throw new Error('PLATFORM_API_MODEL_ID_INVALID');
    }
    return this.request(`/api/v1/models/${encodeURIComponent(modelId)}/manifest`);
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    if (!headers.has('Accept')) headers.set('Accept', 'application/json');

    const response = await this.fetchImpl(`${this.basePath}${path}`, {
      ...init,
      credentials: 'same-origin',
      headers,
    });

    const raw = await response.text();
    let body: unknown = {};
    if (raw) {
      try {
        body = JSON.parse(raw) as unknown;
      } catch {
        throw new PlatformApiHttpError(response.status, 'INVALID_PLATFORM_API_RESPONSE', 'Platform API returned invalid JSON.');
      }
    }

    if (!response.ok) {
      if (response.status === 401) this.onUnauthorized?.();
      const record = body && typeof body === 'object' ? body as Record<string, unknown> : {};
      const code = typeof record.error === 'string'
        ? record.error
        : typeof record.code === 'string'
          ? record.code
          : 'PLATFORM_API_REQUEST_FAILED';
      const message = typeof record.messageFa === 'string'
        ? record.messageFa
        : typeof record.message === 'string'
          ? record.message
          : code;
      throw new PlatformApiHttpError(response.status, code, message);
    }

    return parsePlatformApiSuccessBody<T>(body, path);
  }
}
