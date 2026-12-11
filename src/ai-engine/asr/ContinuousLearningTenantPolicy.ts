export type TenantResolution =
  | { readonly ok: true; readonly tenantId: string }
  | { readonly ok: false; readonly code: 'TENANT_SPOOF_FORBIDDEN'; readonly message: string };

/**
 * AC-06-004: tenant is always the verified principal owner; body may only equal it.
 */
export function resolveTrustedFeedbackTenantId(params: {
  readonly trustedOwnerId: string;
  readonly bodyTenantId?: string;
}): TenantResolution {
  const trusted = params.trustedOwnerId.trim();
  if (!trusted) {
    return {
      ok: false,
      code: 'TENANT_SPOOF_FORBIDDEN',
      message: 'Authenticated tenant principal is required.',
    };
  }
  if (typeof params.bodyTenantId === 'string' && params.bodyTenantId.trim().length > 0) {
    if (params.bodyTenantId.trim() !== trusted) {
      return {
        ok: false,
        code: 'TENANT_SPOOF_FORBIDDEN',
        message: 'body.tenantId does not match authenticated tenant.',
      };
    }
  }
  return { ok: true, tenantId: trusted };
}
