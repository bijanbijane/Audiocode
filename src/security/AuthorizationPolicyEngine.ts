/**
 * AVAPARDAZ — Fail-Closed Server-Side Authorization Policy Engine
 */

import {
  buildPlatformErrorEnvelope,
  type PlatformControlPlaneService,
} from '../platform/PlatformControlPlaneEngine';
import type {
  ApiCredentialScope,
  OrganizationRole,
  PlatformApiErrorEnvelope,
} from '../platform/PlatformContractsAndSchemas';
import type { PrivacyRetentionPolicy } from './SpeechSecurityContracts';

export type SecurityOperationId =
  | 'SECURITY_READ_THREAT_MODEL'
  | 'SECURITY_INSPECT_AUDIO_UPLOAD'
  | 'SECURITY_VALIDATE_REMOTE_URL'
  | 'SECURITY_RUN_ROBUSTNESS_EVALUATION'
  | 'SECURITY_EVALUATE_TRANSCRIPT_BOUNDARY'
  | 'SECURITY_CREATE_REDACTED_DERIVATIVE'
  | 'SECURITY_UPDATE_RETENTION_POLICY'
  | 'SECURITY_EXECUTE_DELETION_CASCADE'
  | 'SECURITY_RUN_RED_TEAM_SUITE'
  | 'SECURITY_READ_AUDIT_EVENTS';

export type PlatformControlPlaneOperationId =
  | 'PLATFORM_READ_OVERVIEW'
  | 'PLATFORM_CREATE_PROJECT'
  | 'PLATFORM_ISSUE_API_KEY'
  | 'PLATFORM_ROTATE_API_KEY'
  | 'PLATFORM_REVOKE_API_KEY'
  | 'PLATFORM_ISSUE_INVOICE'
  | 'PLATFORM_REGISTER_WEBHOOK'
  | 'PLATFORM_TEST_WEBHOOKS'
  | 'PLATFORM_MANAGE_WEBHOOKS'
  | 'PLATFORM_CHECK_REGION';

export type ModelFactoryOperationId =
  | 'ML_MANAGE_EXPERIMENTS'
  | 'ML_READ_MODELS'
  | 'ML_EVALUATE_MODEL'
  | 'ML_PACKAGE_MODEL'
  | 'ML_APPROVE_MODEL'
  | 'ML_READ_GOVERNANCE_AUDIT'
  | 'ML_DEPLOY_PRODUCTION'
  | 'ML_DEPLOY_NON_PROD'
  | 'ML_PROMOTE_DEPLOYMENT'
  | 'ML_ROLLBACK_DEPLOYMENT'
  | 'ML_OPTIMIZE_MODEL'
  | 'ML_READ_MONITORING';

export type AnyPlatformOperationId =
  | SecurityOperationId
  | PlatformControlPlaneOperationId
  | ModelFactoryOperationId;

export interface TrustedAuthContext {
  readonly requestId: string;
  readonly organizationId: string;
  readonly projectId: string;
  readonly credentialId: string;
  readonly principalId: string;
  readonly role: OrganizationRole;
  readonly scopes: readonly ApiCredentialScope[];
}

export type AuthorizationDecision =
  | { readonly allowed: true; readonly context: TrustedAuthContext }
  | {
      readonly allowed: false;
      readonly httpStatus: number;
      readonly reasonCode: string;
      readonly organizationId: string | null;
      readonly principalId: string | null;
      readonly role: OrganizationRole | null;
      readonly errorEnvelope: PlatformApiErrorEnvelope;
    };

interface PolicyRule {
  readonly scope: ApiCredentialScope;
  readonly roles: ReadonlySet<OrganizationRole>;
}

const ALL_ROLES = new Set<OrganizationRole>([
  'OWNER',
  'ADMIN',
  'DEVELOPER',
  'BILLING_ADMIN',
  'ANALYST',
  'VIEWER',
  'SECURITY_AUDITOR',
]);
const ADMIN_ROLES = new Set<OrganizationRole>(['OWNER', 'ADMIN']);
const ML_WRITE_ROLES = new Set<OrganizationRole>(['OWNER', 'ADMIN', 'DEVELOPER']);
const ML_APPROVE_ROLES = new Set<OrganizationRole>(['OWNER', 'ADMIN', 'SECURITY_AUDITOR']);
const SECURITY_ADMIN_ROLES = new Set<OrganizationRole>(['OWNER', 'ADMIN', 'SECURITY_AUDITOR']);

export const VALID_ORGANIZATION_ROLES: readonly OrganizationRole[] = [
  'OWNER',
  'ADMIN',
  'DEVELOPER',
  'BILLING_ADMIN',
  'ANALYST',
  'VIEWER',
  'SECURITY_AUDITOR',
];

const OPERATION_RULES: Record<AnyPlatformOperationId, PolicyRule> = {
  // Security operations
  SECURITY_READ_THREAT_MODEL: { scope: 'models:read', roles: new Set(['OWNER', 'ADMIN', 'DEVELOPER', 'ANALYST', 'VIEWER', 'SECURITY_AUDITOR']) },
  SECURITY_INSPECT_AUDIO_UPLOAD: { scope: 'security:write', roles: new Set(['OWNER', 'ADMIN', 'DEVELOPER', 'SECURITY_AUDITOR']) },
  SECURITY_VALIDATE_REMOTE_URL: { scope: 'security:write', roles: new Set(['OWNER', 'ADMIN', 'DEVELOPER', 'SECURITY_AUDITOR']) },
  SECURITY_RUN_ROBUSTNESS_EVALUATION: { scope: 'security:audit', roles: new Set(['OWNER', 'ADMIN', 'DEVELOPER', 'SECURITY_AUDITOR']) },
  SECURITY_EVALUATE_TRANSCRIPT_BOUNDARY: { scope: 'security:write', roles: new Set(['OWNER', 'ADMIN', 'DEVELOPER', 'SECURITY_AUDITOR']) },
  SECURITY_CREATE_REDACTED_DERIVATIVE: { scope: 'privacy:write', roles: new Set(['OWNER', 'ADMIN', 'DEVELOPER', 'ANALYST', 'SECURITY_AUDITOR']) },
  SECURITY_UPDATE_RETENTION_POLICY: { scope: 'security:admin', roles: SECURITY_ADMIN_ROLES },
  SECURITY_EXECUTE_DELETION_CASCADE: { scope: 'privacy:write', roles: new Set(['OWNER', 'ADMIN', 'SECURITY_AUDITOR']) },
  SECURITY_RUN_RED_TEAM_SUITE: { scope: 'security:audit', roles: SECURITY_ADMIN_ROLES },
  SECURITY_READ_AUDIT_EVENTS: { scope: 'security:read', roles: new Set(['OWNER', 'ADMIN', 'SECURITY_AUDITOR']) },

  // Control plane operations
  PLATFORM_READ_OVERVIEW: { scope: 'platform:read', roles: ALL_ROLES },
  PLATFORM_CREATE_PROJECT: { scope: 'projects:write', roles: new Set(['OWNER', 'ADMIN', 'DEVELOPER']) },
  PLATFORM_ISSUE_API_KEY: { scope: 'api-keys:manage', roles: ADMIN_ROLES },
  PLATFORM_ROTATE_API_KEY: { scope: 'api-keys:manage', roles: ADMIN_ROLES },
  PLATFORM_REVOKE_API_KEY: { scope: 'api-keys:manage', roles: ADMIN_ROLES },
  PLATFORM_ISSUE_INVOICE: { scope: 'billing:write', roles: new Set(['OWNER', 'ADMIN', 'BILLING_ADMIN']) },
  PLATFORM_REGISTER_WEBHOOK: { scope: 'webhooks:manage', roles: new Set(['OWNER', 'ADMIN', 'DEVELOPER']) },
  PLATFORM_TEST_WEBHOOKS: { scope: 'webhooks:manage', roles: new Set(['OWNER', 'ADMIN', 'DEVELOPER']) },
  PLATFORM_MANAGE_WEBHOOKS: { scope: 'webhooks:manage', roles: ADMIN_ROLES },
  PLATFORM_CHECK_REGION: { scope: 'platform:read', roles: ALL_ROLES },

  // Model Factory operations
  ML_MANAGE_EXPERIMENTS: { scope: 'models:write', roles: ML_WRITE_ROLES },
  ML_READ_MODELS: { scope: 'models:read', roles: ALL_ROLES },
  ML_EVALUATE_MODEL: { scope: 'models:write', roles: new Set(['OWNER', 'ADMIN', 'DEVELOPER', 'ANALYST']) },
  ML_PACKAGE_MODEL: { scope: 'models:write', roles: ML_WRITE_ROLES },
  ML_APPROVE_MODEL: { scope: 'models:approve', roles: ML_APPROVE_ROLES },
  ML_READ_GOVERNANCE_AUDIT: { scope: 'models:read', roles: new Set(['OWNER', 'ADMIN', 'SECURITY_AUDITOR', 'ANALYST']) },
  ML_DEPLOY_NON_PROD: { scope: 'models:deploy', roles: ML_WRITE_ROLES },
  ML_DEPLOY_PRODUCTION: { scope: 'models:deploy', roles: ADMIN_ROLES },
  ML_PROMOTE_DEPLOYMENT: { scope: 'models:deploy', roles: ADMIN_ROLES },
  ML_ROLLBACK_DEPLOYMENT: { scope: 'models:deploy', roles: ADMIN_ROLES },
  ML_OPTIMIZE_MODEL: { scope: 'models:write', roles: ML_WRITE_ROLES },
  ML_READ_MONITORING: { scope: 'models:read', roles: ALL_ROLES },
};

export const PLATFORM_AUTHORIZATION_POLICIES = Object.fromEntries(
  Object.entries(OPERATION_RULES).map(([operation, rule]) => [
    operation,
    { scope: rule.scope, allowedRoles: [...rule.roles] },
  ]),
);

export function getActiveOrganizationRoleForOperation(
  controlPlane: PlatformControlPlaneService,
  organizationId: string,
  principalId: string,
  operation: AnyPlatformOperationId,
): OrganizationRole | null {
  const user = controlPlane.getUser(principalId);
  const membership = controlPlane.getOrganizationMembership(organizationId, principalId);
  if (
    user?.accountStatus !== 'ACTIVE' ||
    !membership ||
    membership.membershipStatus !== 'ACTIVE' ||
    !OPERATION_RULES[operation].roles.has(membership.role)
  ) {
    return null;
  }
  return membership.role;
}

export type RetentionPolicyPatch = Partial<
  {
    -readonly [Key in keyof Pick<
      PrivacyRetentionPolicy,
      | 'rawAudioTtlDays'
      | 'intermediateChunksTtlHours'
      | 'rawTranscriptTtlDays'
      | 'redactedTranscriptTtlDays'
      | 'diagnosticsTtlDays'
      | 'securityLogsTtlDays'
      | 'externalApiTransferAllowed'
      | 'allowedResidencyRegion'
    >]: PrivacyRetentionPolicy[Key]
  }
>;

export function extractClaimedTenantId(body: unknown): string | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const obj = body as Record<string, unknown>;
  for (const key of ['organizationId', 'tenantId', 'orgId', 'organization_id', 'tenant_id'] as const) {
    const v = obj[key];
    if (typeof v === 'string' && v.trim().length > 0) return v.trim();
  }
  return null;
}

export function validateRetentionPolicyPatch(raw: unknown):
  | { readonly ok: true; readonly patch: RetentionPolicyPatch }
  | { readonly ok: false; readonly httpStatus: 400; readonly code: 'VALIDATION_ERROR'; readonly message: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, httpStatus: 400, code: 'VALIDATION_ERROR', message: 'Retention policy update must be a JSON object.' };
  }
  const allowedKeys = new Set([
    'rawAudioTtlDays',
    'intermediateChunksTtlHours',
    'rawTranscriptTtlDays',
    'redactedTranscriptTtlDays',
    'diagnosticsTtlDays',
    'securityLogsTtlDays',
    'externalApiTransferAllowed',
    'allowedResidencyRegion',
  ]);
  const patch: RetentionPolicyPatch = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!allowedKeys.has(k)) {
      return { ok: false, httpStatus: 400, code: 'VALIDATION_ERROR', message: `Forbidden or unknown retention policy field '${k}'.` };
    }
    if (k === 'externalApiTransferAllowed') {
      if (typeof v !== 'boolean') return { ok: false, httpStatus: 400, code: 'VALIDATION_ERROR', message: `${k} must be a boolean.` };
      patch.externalApiTransferAllowed = v;
      continue;
    }
    if (k === 'allowedResidencyRegion') {
      if (v !== 'IR_LOCAL_ONLY' && v !== 'REGIONAL_EU' && v !== 'GLOBAL_EXPLICIT_OPT_IN') {
        return { ok: false, httpStatus: 400, code: 'VALIDATION_ERROR', message: 'Invalid allowedResidencyRegion value.' };
      }
      patch.allowedResidencyRegion = v;
      continue;
    }
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 3650) {
      return { ok: false, httpStatus: 400, code: 'VALIDATION_ERROR', message: `${k} must be an integer between 0 and 3650.` };
    }
    switch (k) {
      case 'rawAudioTtlDays': patch.rawAudioTtlDays = v; break;
      case 'intermediateChunksTtlHours': patch.intermediateChunksTtlHours = v; break;
      case 'rawTranscriptTtlDays': patch.rawTranscriptTtlDays = v; break;
      case 'redactedTranscriptTtlDays': patch.redactedTranscriptTtlDays = v; break;
      case 'diagnosticsTtlDays': patch.diagnosticsTtlDays = v; break;
      case 'securityLogsTtlDays': patch.securityLogsTtlDays = v; break;
    }
  }
  return { ok: true, patch };
}

export function authorizePlatformOperation(params: {
  readonly controlPlane: PlatformControlPlaneService;
  readonly bearerToken: string;
  readonly operation: AnyPlatformOperationId;
  readonly claimedTenantId?: string | null;
  readonly resourceTenantId?: string | null;
  readonly requestId?: string;
  readonly nowMs?: number;
}): AuthorizationDecision {
  const rule = OPERATION_RULES[params.operation];
  const reqId = params.requestId ?? `req_${Date.now().toString(36)}`;

  const auth = params.controlPlane.authenticateApiKeyRequest({
    bearerToken: params.bearerToken,
    requiredScope: rule.scope,
    nowMs: params.nowMs,
  });

  if (!auth.authenticated) {
    const code = auth.errorEnvelope.error.code;
    const reasonCode =
      code === 'INSUFFICIENT_SCOPE' ? 'DENIED_INSUFFICIENT_SCOPE' : 'DENIED_UNAUTHENTICATED';
    return {
      allowed: false,
      httpStatus: auth.httpStatus,
      reasonCode,
      organizationId: null,
      principalId: null,
      role: null,
      errorEnvelope: auth.errorEnvelope,
    };
  }

  const orgId = auth.organization.id;
  const principalId = auth.credential.principalId;
  const membership = params.controlPlane.getOrganizationMembership(orgId, principalId);
  if (!membership || membership.membershipStatus !== 'ACTIVE') {
    return {
      allowed: false,
      httpStatus: 403,
      reasonCode: 'DENIED_MEMBERSHIP_REQUIRED',
      organizationId: orgId,
      principalId,
      role: null,
      errorEnvelope: buildPlatformErrorEnvelope({
        code: 'AUTHORIZATION_DENIED',
        message: 'Active organization membership is required.',
        requestId: reqId,
      }),
    };
  }
  const verifiedRole: OrganizationRole = membership.role;

  if (params.claimedTenantId && params.claimedTenantId !== orgId) {
    return {
      allowed: false,
      httpStatus: 403,
      reasonCode: 'DENIED_TENANT_BOUNDARY_MISMATCH',
      organizationId: orgId,
      principalId,
      role: verifiedRole,
      errorEnvelope: buildPlatformErrorEnvelope({
        code: 'TENANT_ISOLATION_DENIED',
        message: 'Claimed tenant identifier conflicts with authenticated credential organization.',
        requestId: reqId,
      }),
    };
  }

  if (params.resourceTenantId && params.resourceTenantId !== orgId) {
    return {
      allowed: false,
      httpStatus: 404,
      reasonCode: 'DENIED_RESOURCE_OWNERSHIP_VIOLATION',
      organizationId: orgId,
      principalId,
      role: verifiedRole,
      errorEnvelope: buildPlatformErrorEnvelope({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Requested resource was not found in active tenant scope.',
        requestId: reqId,
      }),
    };
  }

  if (!rule.roles.has(verifiedRole)) {
    return {
      allowed: false,
      httpStatus: 403,
      reasonCode: 'DENIED_ROLE_NOT_PERMITTED',
      organizationId: orgId,
      principalId,
      role: verifiedRole,
      errorEnvelope: buildPlatformErrorEnvelope({
        code: 'AUTHORIZATION_DENIED',
        message: `Role '${verifiedRole}' is not permitted for operation ${params.operation}.`,
        requestId: reqId,
      }),
    };
  }

  return {
    allowed: true,
    context: {
      requestId: reqId,
      organizationId: orgId,
      projectId: auth.project.id,
      credentialId: auth.credential.id,
      principalId,
      role: verifiedRole,
      scopes: auth.credential.scopes,
    },
  };
}
