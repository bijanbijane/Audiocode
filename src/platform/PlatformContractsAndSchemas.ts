/**
 * PHASE 10 — PLATFORM CONTROL PLANE & DATA PLANE CONTRACTS
 * Strict integer minor-unit (USD cents) financial ledger & tenant-isolated schemas.
 */

export type PlatformRole = 'OWNER' | 'ADMIN' | 'DEVELOPER' | 'BILLING' | 'VIEWER';
export type PlatformEnvironment = 'DEVELOPMENT' | 'STAGING' | 'PRODUCTION';

export interface PlatformOrganization {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly defaultRegionId: string;
  readonly prohibitedRegions: readonly string[];
  readonly createdAtIso: string;
}

export interface PlatformProject {
  readonly id: string;
  readonly organizationId: string;
  readonly name: string;
  readonly environment: PlatformEnvironment;
  readonly createdAtIso: string;
}

export interface PlatformPlanCatalogEntry {
  readonly planId: string;
  readonly planVersion: string;
  readonly displayName: string;
  readonly includedCreditMinor: number;
  readonly ratePerMinuteMinor: number;
  readonly requestsPerMinute: number;
  readonly concurrencyLimit: number;
}

export interface TenantSubscriptionRecord {
  readonly subscriptionId: string;
  readonly organizationId: string;
  readonly planId: string;
  readonly planVersion: string;
  readonly availableCreditMinor: number;
  readonly status: 'ACTIVE' | 'PAST_DUE' | 'CANCELED';
  readonly currentPeriodStartIso: string;
  readonly currentPeriodEndIso: string;
}

export interface ApiCredentialRecord {
  readonly id: string;
  readonly organizationId: string;
  readonly projectId: string;
  readonly name: string;
  readonly keyPrefix: 'asr_test' | 'asr_live';
  readonly publicIdentifier: string;
  readonly secretHash: string;
  readonly environment: PlatformEnvironment;
  readonly scopes: readonly string[];
  readonly role: PlatformRole;
  readonly createdAtIso: string;
  readonly revokedAtIso?: string | null;
  readonly overlapRevokesAtIso?: string | null;
}

export interface AuthoritativeUsageEvent {
  readonly usageEventId: string;
  readonly organizationId: string;
  readonly projectId: string;
  readonly modelId: string;
  readonly billableDurationMs: number;
  readonly costMinor: number;
  readonly currency: 'USD';
  readonly recordedAtIso: string;
  readonly idempotencyKey?: string;
}

export interface ImmutableBillingLedgerEntry {
  readonly ledgerEntryId: string;
  readonly organizationId: string;
  readonly transactionType: 'CREDIT_GRANT' | 'USAGE_DEBIT' | 'ADJUSTMENT' | 'INVOICE_SETTLEMENT';
  readonly debitAccount: string;
  readonly creditAccount: string;
  readonly amountMinor: number;
  readonly currency: 'USD';
  readonly note: string;
  readonly createdAtIso: string;
}

export interface ImmutableInvoiceRecord {
  readonly invoiceId: string;
  readonly invoiceNumber: string;
  readonly organizationId: string;
  readonly pricingSnapshot: {
    readonly planId: string;
    readonly planVersion: string;
    readonly ratePerMinuteMinor: number;
  };
  readonly totalMinor: number;
  readonly currency: 'USD';
  readonly status: 'ISSUED' | 'PAID' | 'VOID';
  readonly snapshotSha256: string;
  readonly issuedAtIso: string;
}

export interface WebhookEndpointRecord {
  readonly endpointId: string;
  readonly organizationId: string;
  readonly url: string;
  readonly eventSubscriptions: readonly string[];
  readonly active: boolean;
  readonly signingSecretMasked: string;
  readonly signingSecretHash: string;
  readonly createdAtIso: string;
}

export interface WebhookDeliveryRecord {
  readonly deliveryId: string;
  readonly endpointId: string;
  readonly organizationId: string;
  readonly eventType: string;
  readonly status: 'DELIVERED' | 'DEAD_LETTER' | 'RETRY_SCHEDULED' | 'PENDING';
  readonly httpStatus: number | null;
  readonly attemptCount: number;
  readonly signatureHeader: string;
  readonly payloadJson: string;
  readonly createdAtIso: string;
}

export interface PlatformRegionRecord {
  readonly regionId: string;
  readonly displayName: string;
  readonly healthStatus: 'HEALTHY' | 'DEGRADED' | 'OFFLINE';
  readonly residencyZone: string;
  readonly available: boolean;
}

export interface PublicModelCatalogEntry {
  readonly modelId: string;
  readonly displayName: string;
  readonly releaseState: 'STABLE' | 'BETA' | 'EXPERIMENTAL' | 'DEPRECATED';
  readonly supportedModes: readonly string[];
  readonly languages: readonly string[];
  readonly timestampsSupported: boolean;
  readonly diarizationSupported: boolean;
  readonly availabilityInCurrentContainer: 'AVAILABLE_NOW' | 'REQUIRES_EXTERNAL_GPU' | 'NOT_PROVISIONED';
  readonly ratePerMinuteMinor: number;
}

export interface PlatformAuditLogEntry {
  readonly auditId: string;
  readonly organizationId: string;
  readonly actorId: string;
  readonly action: string;
  readonly outcome: 'ALLOWED' | 'DENIED';
  readonly reason: string;
  readonly timestampIso: string;
}

export interface PlatformErrorEnvelope {
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly request_id: string;
    readonly retryable: boolean;
    readonly details: Record<string, unknown>;
  };
}

export type PlatformAuthSuccess = {
  readonly authenticated: true;
  readonly httpStatus: 200;
  readonly tenantId: string;
  readonly principalId: string;
  readonly credentialId: string;
  readonly credential: Omit<ApiCredentialRecord, 'secretHash'>;
  readonly organization: PlatformOrganization;
  readonly project: PlatformProject;
  readonly scopes: readonly string[];
  readonly role: PlatformRole;
};

export type PlatformAuthFailure = {
  readonly authenticated: false;
  readonly httpStatus: 401 | 403;
  readonly errorEnvelope: PlatformErrorEnvelope;
  readonly tenantId?: undefined;
  readonly principalId?: undefined;
  readonly credentialId?: undefined;
  readonly credential?: undefined;
  readonly organization?: undefined;
  readonly project?: undefined;
  readonly scopes?: undefined;
  readonly role?: undefined;
};

export type PlatformAuthResult = PlatformAuthSuccess | PlatformAuthFailure;
