/**
 * AC-10-003 — Tenant / owner identity must come from TrustedAuthContext only.
 */

export class TrustedTenantError extends Error {
  public readonly code: 'TENANT_FORGERY' | 'TENANT_MISSING' | 'OWNER_OVERRIDE_FORBIDDEN' | 'MEMBERSHIP_REVOKED';
  public readonly statusCode: number;

  constructor(
    code: TrustedTenantError['code'],
    message: string,
    statusCode = code === 'TENANT_MISSING' ? 401 : 403,
  ) {
    super(message);
    this.name = 'TrustedTenantError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface TrustedAuthContext {
  readonly ownerId: string;
  readonly tenantId?: string;
  readonly membershipActive?: boolean;
  readonly scopes?: readonly string[];
}

/**
 * Resolves the authoritative tenant for a mutation.
 * - Trusted tenant = auth.tenantId if present, else `tenant:${ownerId}`
 * - body.tenantId that conflicts → 403 TENANT_FORGERY
 * - body.userId / ownerId override → 403
 * - No default public tenant fallback for authenticated users
 * - membershipActive === false → reject
 */
export function resolveTrustedTenant(params: {
  readonly auth: TrustedAuthContext | null | undefined;
  readonly bodyTenantId?: unknown;
  readonly bodyUserId?: unknown;
  readonly bodyOwnerId?: unknown;
}): { readonly tenantId: string; readonly ownerId: string } {
  if (!params.auth || typeof params.auth.ownerId !== 'string' || params.auth.ownerId.trim().length === 0) {
    throw new TrustedTenantError('TENANT_MISSING', 'Trusted auth context is required.', 401);
  }
  if (params.auth.membershipActive === false) {
    throw new TrustedTenantError('MEMBERSHIP_REVOKED', 'Tenant membership is revoked.', 403);
  }

  if (params.bodyUserId !== undefined && params.bodyUserId !== null) {
    if (String(params.bodyUserId) !== params.auth.ownerId) {
      throw new TrustedTenantError(
        'OWNER_OVERRIDE_FORBIDDEN',
        'userId/owner override from body is forbidden.',
        403,
      );
    }
  }
  if (params.bodyOwnerId !== undefined && params.bodyOwnerId !== null) {
    if (String(params.bodyOwnerId) !== params.auth.ownerId) {
      throw new TrustedTenantError(
        'OWNER_OVERRIDE_FORBIDDEN',
        'ownerId override from body is forbidden.',
        403,
      );
    }
  }

  const trustedTenant =
    typeof params.auth.tenantId === 'string' && params.auth.tenantId.trim().length > 0
      ? params.auth.tenantId.trim()
      : `tenant:${params.auth.ownerId}`;

  if (params.bodyTenantId !== undefined && params.bodyTenantId !== null) {
    if (typeof params.bodyTenantId !== 'string' || params.bodyTenantId.trim() !== trustedTenant) {
      throw new TrustedTenantError(
        'TENANT_FORGERY',
        'body.tenantId does not match trusted auth tenant.',
        403,
      );
    }
  }

  return { tenantId: trustedTenant, ownerId: params.auth.ownerId };
}
