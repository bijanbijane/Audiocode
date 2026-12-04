import crypto from 'node:crypto';
import type {
  ApiCredentialRecord,
  AuthoritativeUsageEvent,
  ImmutableBillingLedgerEntry,
  ImmutableInvoiceRecord,
  PlatformAuditLogEntry,
  PlatformAuthFailure,
  PlatformAuthResult,
  PlatformEnvironment,
  PlatformErrorEnvelope,
  PlatformOrganization,
  PlatformPlanCatalogEntry,
  PlatformProject,
  PlatformRegionRecord,
  PlatformRole,
  PublicModelCatalogEntry,
  TenantSubscriptionRecord,
  WebhookDeliveryRecord,
  WebhookEndpointRecord,
} from './PlatformContractsAndSchemas';

export const DEFAULT_SANDBOX_ORG_ID = 'org_avapardaz_sandbox';
export const DEFAULT_SANDBOX_PROJECT_ID = 'prj_avapardaz_dev_01';

export const PHASE10_PUBLIC_MODEL_CATALOG: readonly PublicModelCatalogEntry[] = [
  {
    modelId: 'asr-fa-en-v1',
    displayName: 'SHAHAB Persian-English Dual ASR v1 (Local CPU)',
    releaseState: 'STABLE',
    supportedModes: ['batch', 'streaming'],
    languages: ['fa', 'en', 'fa-en'],
    timestampsSupported: true,
    diarizationSupported: true,
    availabilityInCurrentContainer: 'AVAILABLE_NOW',
    ratePerMinuteMinor: 2,
  },
  {
    modelId: 'persian-zipformer-transducer',
    displayName: 'SHAHAB Persian Zipformer Transducer INT8',
    releaseState: 'BETA',
    supportedModes: ['batch'],
    languages: ['fa'],
    timestampsSupported: true,
    diarizationSupported: false,
    availabilityInCurrentContainer: 'AVAILABLE_NOW',
    ratePerMinuteMinor: 1,
  },
  {
    modelId: 'qwen3-asr-1.7b-fa',
    displayName: 'Qwen3 ASR 1.7B Persian Fine-Tune',
    releaseState: 'EXPERIMENTAL',
    supportedModes: ['batch'],
    languages: ['fa', 'en'],
    timestampsSupported: true,
    diarizationSupported: false,
    availabilityInCurrentContainer: 'REQUIRES_EXTERNAL_GPU',
    ratePerMinuteMinor: 4,
  },
];

const PLAN_CATALOG: readonly PlatformPlanCatalogEntry[] = [
  {
    planId: 'plan_sandbox_dev',
    planVersion: '2026.1',
    displayName: 'Developer Sandbox',
    includedCreditMinor: 5000,
    ratePerMinuteMinor: 2,
    requestsPerMinute: 120,
    concurrencyLimit: 4,
  },
  {
    planId: 'plan_studio_pro',
    planVersion: '2026.1',
    displayName: 'Studio Pro Local + Cloud',
    includedCreditMinor: 25000,
    ratePerMinuteMinor: 1,
    requestsPerMinute: 600,
    concurrencyLimit: 16,
  },
];

const REGION_CATALOG: readonly PlatformRegionRecord[] = [
  {
    regionId: 'ir-thr-01',
    displayName: 'Tehran Local / Residency G0',
    healthStatus: 'HEALTHY',
    residencyZone: 'IR-DOMESTIC',
    available: true,
  },
  {
    regionId: 'eu-central-01',
    displayName: 'EU Central Frankfurt',
    healthStatus: 'OFFLINE',
    residencyZone: 'EU-GDPR',
    available: false,
  },
];

export function buildPlatformErrorEnvelope(params: {
  readonly code: string;
  readonly message: string;
  readonly retryable?: boolean;
  readonly details?: Record<string, unknown>;
  readonly requestId?: string;
}): PlatformErrorEnvelope {
  return {
    error: {
      code: params.code,
      message: params.message,
      request_id: params.requestId ?? `req_${crypto.randomBytes(6).toString('hex')}`,
      retryable: params.retryable ?? false,
      details: params.details ?? {},
    },
  };
}

function hashSecretHmac(plaintext: string): string {
  const pepper = process.env.API_KEY_PEPPER?.trim() || 'avapardaz-dev-local-pepper';
  return crypto.createHmac('sha256', pepper).update(plaintext).digest('hex');
}

export class PlatformControlPlaneService {
  private readonly organizations = new Map<string, PlatformOrganization>();
  private readonly projects = new Map<string, PlatformProject>();
  private readonly subscriptions = new Map<string, TenantSubscriptionRecord>();
  private readonly credentials = new Map<string, ApiCredentialRecord>();
  private readonly secretToCredentialId = new Map<string, string>();
  private readonly usageEvents: AuthoritativeUsageEvent[] = [];
  private readonly ledgerEntries: ImmutableBillingLedgerEntry[] = [];
  private readonly invoices: ImmutableInvoiceRecord[] = [];
  private readonly webhookEndpoints: WebhookEndpointRecord[] = [];
  private readonly webhookDeliveries: WebhookDeliveryRecord[] = [];
  private readonly auditLogs: PlatformAuditLogEntry[] = [];

  constructor() {
    const nowIso = new Date().toISOString();
    this.organizations.set(DEFAULT_SANDBOX_ORG_ID, {
      id: DEFAULT_SANDBOX_ORG_ID,
      name: 'Avapardaz Local Studio Workspace',
      slug: 'avapardaz-sandbox',
      defaultRegionId: 'ir-thr-01',
      prohibitedRegions: ['eu-central-01'],
      createdAtIso: nowIso,
    });

    this.projects.set(DEFAULT_SANDBOX_PROJECT_ID, {
      id: DEFAULT_SANDBOX_PROJECT_ID,
      organizationId: DEFAULT_SANDBOX_ORG_ID,
      name: 'Studio Default Project',
      environment: 'DEVELOPMENT',
      createdAtIso: nowIso,
    });

    this.subscriptions.set(DEFAULT_SANDBOX_ORG_ID, {
      subscriptionId: 'sub_sandbox_01',
      organizationId: DEFAULT_SANDBOX_ORG_ID,
      planId: PLAN_CATALOG[0].planId,
      planVersion: PLAN_CATALOG[0].planVersion,
      availableCreditMinor: 5000,
      status: 'ACTIVE',
      currentPeriodStartIso: nowIso,
      currentPeriodEndIso: new Date(Date.now() + 30 * 86400_000).toISOString(),
    });

    this.ledgerEntries.push({
      ledgerEntryId: 'led_grant_01',
      organizationId: DEFAULT_SANDBOX_ORG_ID,
      transactionType: 'CREDIT_GRANT',
      debitAccount: 'platform_treasury',
      creditAccount: 'tenant_prepaid_credit',
      amountMinor: 5000,
      currency: 'USD',
      note: 'Initial Developer Sandbox prepaid credit grant',
      createdAtIso: nowIso,
    });
  }

  private appendAudit(
    organizationId: string,
    actorId: string,
    action: string,
    outcome: 'ALLOWED' | 'DENIED',
    reason: string,
  ): void {
    this.auditLogs.unshift({
      auditId: `aud_${crypto.randomBytes(5).toString('hex')}`,
      organizationId,
      actorId,
      action,
      outcome,
      reason,
      timestampIso: new Date().toISOString(),
    });
    if (this.auditLogs.length > 200) {
      this.auditLogs.length = 200;
    }
  }

  public issueBootstrapAdminKey(): {
    readonly credential: Omit<ApiCredentialRecord, 'secretHash'>;
    readonly plaintextSecretOnce: string;
  } {
    return this.issueApiKey({
      organizationId: DEFAULT_SANDBOX_ORG_ID,
      projectId: DEFAULT_SANDBOX_PROJECT_ID,
      name: 'Platform Bootstrap Admin Key',
      scopes: [
        'platform:admin',
        'audio:transcribe',
        'audio:stream',
        'transcripts:read',
        'models:read',
        'usage:read',
      ],
      role: 'OWNER',
      environment: 'DEVELOPMENT',
    });
  }

  public issueApiKey(params: {
    readonly organizationId: string;
    readonly projectId: string;
    readonly name: string;
    readonly scopes: readonly string[];
    readonly role?: PlatformRole;
    readonly environment?: PlatformEnvironment;
  }): {
    readonly credential: Omit<ApiCredentialRecord, 'secretHash'>;
    readonly plaintextSecretOnce: string;
  } {
    const project = this.projects.get(params.projectId);
    if (!project || project.organizationId !== params.organizationId) {
      throw new Error('PROJECT_NOT_FOUND');
    }
    const id = `cred_${crypto.randomBytes(6).toString('hex')}`;
    const env = params.environment ?? project.environment;
    const keyPrefix: 'asr_test' | 'asr_live' = env === 'PRODUCTION' ? 'asr_live' : 'asr_test';
    const rawSecret = crypto.randomBytes(18).toString('base64url');
    const plaintextSecretOnce = `${keyPrefix}_${id}_${rawSecret}`;
    const secretHash = hashSecretHmac(plaintextSecretOnce);

    const record: ApiCredentialRecord = {
      id,
      organizationId: params.organizationId,
      projectId: params.projectId,
      name: params.name.trim() || 'API Key',
      keyPrefix,
      publicIdentifier: `${keyPrefix}_${id}`,
      secretHash,
      environment: env,
      scopes: [...params.scopes],
      role: params.role ?? 'DEVELOPER',
      createdAtIso: new Date().toISOString(),
      revokedAtIso: null,
      overlapRevokesAtIso: null,
    };

    this.credentials.set(id, record);
    this.secretToCredentialId.set(secretHash, id);
    this.appendAudit(params.organizationId, id, 'API_KEY_ISSUED', 'ALLOWED', record.name);

    const { secretHash: _hidden, ...publicCred } = record;
    return { credential: publicCred, plaintextSecretOnce };
  }

  public rotateApiKey(params: {
    readonly organizationId: string;
    readonly credentialId: string;
    readonly overlapHours?: number;
  }): {
    readonly credential: Omit<ApiCredentialRecord, 'secretHash'>;
    readonly plaintextSecretOnce: string;
  } {
    const existing = this.credentials.get(params.credentialId);
    if (!existing || existing.organizationId !== params.organizationId) {
      throw new Error('CREDENTIAL_NOT_FOUND');
    }
    const overlapHours = Math.max(1, Math.min(168, params.overlapHours ?? 24));
    const overlapRevokesAtIso = new Date(Date.now() + overlapHours * 3600_000).toISOString();
    this.credentials.set(existing.id, {
      ...existing,
      overlapRevokesAtIso,
    });
    return this.issueApiKey({
      organizationId: existing.organizationId,
      projectId: existing.projectId,
      name: `${existing.name} (Rotated)`,
      scopes: existing.scopes,
      role: existing.role,
      environment: existing.environment,
    });
  }

  public revokeApiKey(params: {
    readonly organizationId: string;
    readonly credentialId: string;
  }): Omit<ApiCredentialRecord, 'secretHash'> {
    const existing = this.credentials.get(params.credentialId);
    if (!existing || existing.organizationId !== params.organizationId) {
      throw new Error('CREDENTIAL_NOT_FOUND');
    }
    const revoked: ApiCredentialRecord = {
      ...existing,
      revokedAtIso: new Date().toISOString(),
    };
    this.credentials.set(existing.id, revoked);
    this.appendAudit(params.organizationId, existing.id, 'API_KEY_REVOKED', 'ALLOWED', existing.name);
    const { secretHash: _hidden, ...publicCred } = revoked;
    return publicCred;
  }

  public authenticate(bearerHeader: string): PlatformAuthResult {
    return this.authenticateApiKeyRequest({ bearerToken: bearerHeader });
  }

  public authenticateApiKeyRequest(params: {
    readonly bearerToken: string;
    readonly requiredScope?: string;
    readonly requiredRoles?: readonly PlatformRole[];
  }): PlatformAuthResult {
    const rawHeader = (params.bearerToken ?? '').trim();
    const token = rawHeader.startsWith('Bearer ')
      ? rawHeader.slice('Bearer '.length).trim()
      : rawHeader;

    const fail401 = (code: string, message: string): PlatformAuthFailure => ({
      authenticated: false,
      httpStatus: 401,
      errorEnvelope: buildPlatformErrorEnvelope({ code, message }),
    });

    const fail403 = (code: string, message: string): PlatformAuthFailure => ({
      authenticated: false,
      httpStatus: 403,
      errorEnvelope: buildPlatformErrorEnvelope({ code, message }),
    });

    if (!token) {
      return fail401('AUTHENTICATION_REQUIRED', 'Missing Bearer API key.');
    }

    const secretHash = hashSecretHmac(token);
    const credId = this.secretToCredentialId.get(secretHash);
    const cred = credId ? this.credentials.get(credId) : undefined;
    if (!cred) {
      return fail401('INVALID_API_KEY', 'API key is unrecognized.');
    }
    if (cred.revokedAtIso) {
      return fail401('REVOKED_API_KEY', 'API key has been revoked.');
    }
    if (cred.overlapRevokesAtIso && Date.now() > Date.parse(cred.overlapRevokesAtIso)) {
      return fail401('EXPIRED_ROTATED_KEY', 'Rotated key overlap window has expired.');
    }

    const org = this.organizations.get(cred.organizationId);
    const project = this.projects.get(cred.projectId);
    if (!org || !project) {
      return fail403('TENANT_NOT_ACTIVE', 'Organization or project not active.');
    }

    if (
      params.requiredScope &&
      !cred.scopes.includes(params.requiredScope) &&
      !cred.scopes.includes('platform:admin')
    ) {
      this.appendAudit(org.id, cred.id, params.requiredScope, 'DENIED', 'Missing required scope');
      return fail403('INSUFFICIENT_SCOPE', `Required scope '${params.requiredScope}' not granted.`);
    }

    if (params.requiredRoles && params.requiredRoles.length > 0 && !params.requiredRoles.includes(cred.role)) {
      this.appendAudit(org.id, cred.id, 'ROLE_CHECK', 'DENIED', 'Insufficient role');
      return fail403('INSUFFICIENT_ROLE', `Role '${cred.role}' cannot perform this operation.`);
    }

    const { secretHash: _hiddenCredSecret, ...publicCred } = cred;
    return {
      authenticated: true,
      httpStatus: 200,
      tenantId: org.id,
      principalId: cred.publicIdentifier,
      credentialId: cred.id,
      credential: publicCred,
      organization: org,
      project,
      scopes: cred.scopes,
      role: cred.role,
    };
  }

  public createProject(params: {
    readonly organizationId: string;
    readonly name: string;
    readonly environment?: PlatformEnvironment;
  }): PlatformProject {
    const project: PlatformProject = {
      id: `prj_${crypto.randomBytes(6).toString('hex')}`,
      organizationId: params.organizationId,
      name: params.name.trim() || 'Untitled Project',
      environment: params.environment ?? 'DEVELOPMENT',
      createdAtIso: new Date().toISOString(),
    };
    this.projects.set(project.id, project);
    this.appendAudit(params.organizationId, project.id, 'PROJECT_CREATED', 'ALLOWED', project.name);
    return project;
  }

  public recordUsageEvent(params: {
    readonly organizationId: string;
    readonly projectId: string;
    readonly modelId: string;
    readonly billableDurationMs: number;
    readonly costMinor: number;
    readonly idempotencyKey?: string;
  }): AuthoritativeUsageEvent {
    const nowIso = new Date().toISOString();
    const event: AuthoritativeUsageEvent = {
      usageEventId: `usg_${crypto.randomBytes(6).toString('hex')}`,
      organizationId: params.organizationId,
      projectId: params.projectId,
      modelId: params.modelId,
      billableDurationMs: Math.max(0, Math.round(params.billableDurationMs)),
      costMinor: Math.max(0, Math.round(params.costMinor)),
      currency: 'USD',
      recordedAtIso: nowIso,
      idempotencyKey: params.idempotencyKey,
    };
    this.usageEvents.unshift(event);

    const sub = this.subscriptions.get(params.organizationId);
    if (sub && event.costMinor > 0) {
      this.subscriptions.set(params.organizationId, {
        ...sub,
        availableCreditMinor: Math.max(0, sub.availableCreditMinor - event.costMinor),
      });
      this.ledgerEntries.unshift({
        ledgerEntryId: `led_${crypto.randomBytes(6).toString('hex')}`,
        organizationId: params.organizationId,
        transactionType: 'USAGE_DEBIT',
        debitAccount: 'tenant_prepaid_credit',
        creditAccount: 'recognized_asr_revenue',
        amountMinor: event.costMinor,
        currency: 'USD',
        note: `ASR usage ${event.modelId} (${event.billableDurationMs}ms)`,
        createdAtIso: nowIso,
      });
    }
    return event;
  }

  public issueInvoice(organizationId: string): ImmutableInvoiceRecord {
    const sub = this.subscriptions.get(organizationId);
    const plan = PLAN_CATALOG.find((p) => p.planId === sub?.planId) ?? PLAN_CATALOG[0];
    const orgUsage = this.usageEvents.filter((u) => u.organizationId === organizationId);
    const totalMinor = orgUsage.reduce((acc, u) => acc + u.costMinor, 0);
    const issuedAtIso = new Date().toISOString();
    const invoiceNumber = `INV-${Date.now().toString().slice(-6)}`;
    const snapshot = {
      planId: plan.planId,
      planVersion: plan.planVersion,
      ratePerMinuteMinor: plan.ratePerMinuteMinor,
    };
    const snapshotSha256 = crypto
      .createHash('sha256')
      .update(JSON.stringify({ organizationId, invoiceNumber, snapshot, totalMinor, issuedAtIso }))
      .digest('hex');

    const invoice: ImmutableInvoiceRecord = {
      invoiceId: `inv_${crypto.randomBytes(6).toString('hex')}`,
      invoiceNumber,
      organizationId,
      pricingSnapshot: snapshot,
      totalMinor,
      currency: 'USD',
      status: 'ISSUED',
      snapshotSha256,
      issuedAtIso,
    };
    this.invoices.unshift(invoice);
    this.appendAudit(organizationId, 'billing', 'INVOICE_ISSUED', 'ALLOWED', invoiceNumber);
    return invoice;
  }

  public registerWebhook(params: {
    readonly organizationId: string;
    readonly url: string;
    readonly eventSubscriptions: readonly string[];
  }): { readonly endpoint: WebhookEndpointRecord; readonly signingSecretOnce: string } {
    const parsedUrl = new URL(params.url);
    if (parsedUrl.protocol !== 'https:' && parsedUrl.hostname !== 'localhost' && parsedUrl.hostname !== '127.0.0.1') {
      throw new Error('WEBHOOK_URL_HTTPS_REQUIRED');
    }
    const signingSecretOnce = `whsec_${crypto.randomBytes(20).toString('hex')}`;
    const signingSecretHash = hashSecretHmac(signingSecretOnce);
    const endpoint: WebhookEndpointRecord = {
      endpointId: `whep_${crypto.randomBytes(6).toString('hex')}`,
      organizationId: params.organizationId,
      url: parsedUrl.toString(),
      eventSubscriptions: [...params.eventSubscriptions],
      active: true,
      signingSecretMasked: `${signingSecretOnce.slice(0, 10)}...${signingSecretOnce.slice(-4)}`,
      signingSecretHash,
      createdAtIso: new Date().toISOString(),
    };
    this.webhookEndpoints.unshift(endpoint);
    return { endpoint, signingSecretOnce };
  }

  public dispatchTestWebhook(params: {
    readonly organizationId: string;
    readonly simulateFailure: boolean;
  }): WebhookDeliveryRecord {
    const endpoint =
      this.webhookEndpoints.find((e) => e.organizationId === params.organizationId) ??
      this.registerWebhook({
        organizationId: params.organizationId,
        url: 'https://example.com/webhooks/avapardaz',
        eventSubscriptions: ['transcription.completed'],
      }).endpoint;

    const payloadJson = JSON.stringify({
      eventType: 'transcription.completed',
      organizationId: params.organizationId,
      timestamp: new Date().toISOString(),
    });
    const ts = Math.floor(Date.now() / 1000);
    const sig = crypto.createHmac('sha256', endpoint.signingSecretHash).update(`${ts}.${payloadJson}`).digest('hex');

    const record: WebhookDeliveryRecord = {
      deliveryId: `whdel_${crypto.randomBytes(6).toString('hex')}`,
      endpointId: endpoint.endpointId,
      organizationId: params.organizationId,
      eventType: 'transcription.completed',
      status: params.simulateFailure ? 'DEAD_LETTER' : 'DELIVERED',
      httpStatus: params.simulateFailure ? 503 : 200,
      attemptCount: params.simulateFailure ? 6 : 1,
      signatureHeader: `t=${ts},v1=${sig}`,
      payloadJson,
      createdAtIso: new Date().toISOString(),
    };
    this.webhookDeliveries.unshift(record);
    return record;
  }

  public replayWebhook(params: {
    readonly organizationId: string;
    readonly deliveryId: string;
  }): WebhookDeliveryRecord | null {
    const idx = this.webhookDeliveries.findIndex(
      (d) => d.deliveryId === params.deliveryId && d.organizationId === params.organizationId,
    );
    if (idx < 0) return null;
    const updated: WebhookDeliveryRecord = {
      ...this.webhookDeliveries[idx],
      status: 'RETRY_SCHEDULED',
      attemptCount: this.webhookDeliveries[idx].attemptCount + 1,
    };
    this.webhookDeliveries[idx] = updated;
    return updated;
  }

  public checkRegionResidency(params: {
    readonly organizationId: string;
    readonly regionId: string;
  }): {
    readonly allowed: boolean;
    readonly region?: PlatformRegionRecord;
    readonly errorEnvelope?: PlatformErrorEnvelope;
  } {
    const org = this.organizations.get(params.organizationId);
    const region = REGION_CATALOG.find((r) => r.regionId === params.regionId);
    if (!region || !region.available || org?.prohibitedRegions.includes(params.regionId)) {
      this.appendAudit(params.organizationId, 'residency', 'REGION_CHECK', 'DENIED', params.regionId);
      return {
        allowed: false,
        errorEnvelope: buildPlatformErrorEnvelope({
          code: 'REGION_UNAVAILABLE',
          message: `Region '${params.regionId}' is prohibited or unavailable under data residency policy.`,
        }),
      };
    }
    this.appendAudit(params.organizationId, 'residency', 'REGION_CHECK', 'ALLOWED', params.regionId);
    return { allowed: true, region };
  }

  public getOverview(
    organizationId: string,
    models: readonly PublicModelCatalogEntry[] = PHASE10_PUBLIC_MODEL_CATALOG,
  ) {
    const org = this.organizations.get(organizationId) ?? null;
    const subscription = this.subscriptions.get(organizationId) ?? null;
    const plan = PLAN_CATALOG.find((p) => p.planId === subscription?.planId) ?? PLAN_CATALOG[0];
    const projects = [...this.projects.values()].filter((p) => p.organizationId === organizationId);
    const credentials = [...this.credentials.values()]
      .filter((c) => c.organizationId === organizationId)
      .map(({ secretHash: _s, ...pub }) => pub);
    const usageEvents = this.usageEvents.filter((u) => u.organizationId === organizationId);
    const ledgerEntries = this.ledgerEntries.filter((l) => l.organizationId === organizationId);
    const invoices = this.invoices.filter((i) => i.organizationId === organizationId);
    const webhookEndpoints = this.webhookEndpoints
      .filter((w) => w.organizationId === organizationId)
      .map(({ signingSecretHash: _h, ...pub }) => pub);
    const webhookDeliveries = this.webhookDeliveries.filter((d) => d.organizationId === organizationId);
    const auditLogs = this.auditLogs.filter((a) => a.organizationId === organizationId);

    const usageEventTotalMinor = usageEvents.reduce((sum, u) => sum + u.costMinor, 0);
    const ledgerConsumptionMinor = ledgerEntries
      .filter((l) => l.transactionType === 'USAGE_DEBIT')
      .reduce((sum, l) => sum + l.amountMinor, 0);

    return {
      organization: org,
      subscription,
      plan,
      plans: [...PLAN_CATALOG],
      projects,
      credentials,
      usageEvents,
      ledgerEntries,
      invoices,
      webhookEndpoints,
      webhookDeliveries,
      reconciliation: {
        balanced: usageEventTotalMinor === ledgerConsumptionMinor,
        usageEventTotalMinor,
        ledgerConsumptionMinor,
        discrepancyMinor: usageEventTotalMinor - ledgerConsumptionMinor,
        eventCount: usageEvents.length,
      },
      regions: [...REGION_CATALOG],
      models: [...models],
      auditLogs,
    };
  }
}

export const GLOBAL_PLATFORM_CONTROL_PLANE = new PlatformControlPlaneService();
