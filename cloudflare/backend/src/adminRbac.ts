/**
 * Backend-enforced Admin RBAC (AP-D2 / ADR-ANALYTICS-002).
 * JWT carries no admin claim — role is loaded from users.role in D1.
 */

export type UserRole = "USER" | "ADMIN";

export type AuthUser = {
  userId: string;
  status: string;
  role: UserRole;
};

export function normalizeRole(raw: unknown): UserRole {
  return raw === "ADMIN" ? "ADMIN" : "USER";
}

export function isAdmin(user: Pick<AuthUser, "role">): boolean {
  return user.role === "ADMIN";
}

export function adminForbiddenBody() {
  return {
    error: {
      code: "FORBIDDEN",
      message: "Admin role required",
    },
  };
}
