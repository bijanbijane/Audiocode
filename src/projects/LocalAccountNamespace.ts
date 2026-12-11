/**
 * AC-09-001 Path A: logical Account Namespace on Browser Origin/Profile scope.
 */

export interface LocalProjectOwnerScope {
  readonly ownerAccountId: string | null;
  readonly ownerEmail?: string | null;
}

export class LocalAccountScopeError extends Error {
  readonly code = 'OWNER_SCOPE_MISMATCH';
  constructor(message: string) {
    super(`OWNER_SCOPE_MISMATCH: ${message}`);
    this.name = 'LocalAccountScopeError';
  }
}

export function stampOwnerAccountId<T extends Record<string, unknown>>(
  record: T,
  scope: LocalProjectOwnerScope,
): T & { ownerAccountId: string | null } {
  return {
    ...record,
    ownerAccountId: scope.ownerAccountId,
  };
}

export function assertOwnerMayClaim(
  recordOwnerAccountId: string | null | undefined,
  activeAccountId: string | null | undefined,
): void {
  if (!recordOwnerAccountId || !activeAccountId) return;
  if (recordOwnerAccountId !== activeAccountId) {
    throw new LocalAccountScopeError(
      `Project owner ${recordOwnerAccountId} does not match active account ${activeAccountId}. Switch account explicitly.`,
    );
  }
}

export function buildOwnerSwitchWarning(params: {
  readonly locale: 'fa' | 'en';
  readonly recordOwnerAccountId: string;
  readonly activeAccountId: string;
}): string {
  if (params.locale === 'fa') {
    return `این پروژه متعلق به حساب دیگری است (${params.recordOwnerAccountId}). برای ادعا به‌عنوان مالک، ابتدا به همان حساب وارد شوید (فعال: ${params.activeAccountId}).`;
  }
  return `This project belongs to another account (${params.recordOwnerAccountId}). Sign in as that account before claiming ownership (active: ${params.activeAccountId}).`;
}
