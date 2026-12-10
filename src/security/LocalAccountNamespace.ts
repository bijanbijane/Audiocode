/**
 * AC-10-006 Path A — Browser-profile-scoped local projects with logical ownerAccountId namespace.
 * IndexedDB remains origin-scoped; when logged in, project records carry ownerAccountId and
 * list/open filters enforce that namespace. This does NOT provide password-isolated crypto storage.
 */

export const LOCAL_ACCOUNT_SCOPE_MODE = 'BROWSER_PROFILE_ORIGIN_SCOPE' as const;

export interface LocalAccountScopedProject {
  readonly id: string;
  readonly ownerAccountId: string | null;
  readonly name?: string;
}

export function resolveOwnerAccountId(loggedInAccountId: string | null | undefined): string | null {
  if (typeof loggedInAccountId !== 'string') return null;
  const trimmed = loggedInAccountId.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Projects visible to the current browser session / account. */
export function filterProjectsForAccount<T extends LocalAccountScopedProject>(
  projects: readonly T[],
  loggedInAccountId: string | null | undefined,
): T[] {
  const owner = resolveOwnerAccountId(loggedInAccountId);
  if (!owner) {
    // Logged-out: only anonymous/local-unbound records (null owner) are visible.
    return projects.filter((p) => p.ownerAccountId == null || p.ownerAccountId === '');
  }
  return projects.filter((p) => p.ownerAccountId === owner);
}

export function assertProjectOwnedByAccount(
  project: LocalAccountScopedProject,
  loggedInAccountId: string | null | undefined,
): void {
  const owner = resolveOwnerAccountId(loggedInAccountId);
  if (!owner) {
    if (project.ownerAccountId != null && project.ownerAccountId !== '') {
      throw new Error('LOCAL_ACCOUNT_ACCESS_DENIED');
    }
    return;
  }
  if (project.ownerAccountId !== owner) {
    throw new Error('LOCAL_ACCOUNT_ACCESS_DENIED');
  }
}

export function stampOwnerAccountId<T extends Record<string, unknown>>(
  record: T,
  loggedInAccountId: string | null | undefined,
): T & { ownerAccountId: string | null } {
  return {
    ...record,
    ownerAccountId: resolveOwnerAccountId(loggedInAccountId),
  };
}

export const LOCAL_ACCOUNT_LOGOUT_NOTICE_FA =
  'پس از خروج، پروژه‌های ذخیره‌شدهٔ محلی همچنان روی همین نمایهٔ مرورگر باقی می‌مانند و به حساب کاربری دیگری منتقل یا رمزگذاریِ جدا نمی‌شوند.';

export const LOCAL_ACCOUNT_LOGOUT_NOTICE_EN =
  'After logout, locally stored projects remain on this browser profile and are not password-isolated or moved to another account.';
