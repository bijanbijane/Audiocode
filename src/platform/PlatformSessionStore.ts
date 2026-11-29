import type { PlatformApiUserSession } from './PlatformApiClient';

const STORAGE_KEY = 'audiocode.platform.session.v1';

interface SessionStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

interface JwtIdentity {
  readonly sub: string;
  readonly exp: number;
}

function decodeJwtIdentity(token: string): JwtIdentity | null {
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((part) => !part)) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='))) as Record<string, unknown>;
    if (typeof payload.sub !== 'string' || !payload.sub ||
        typeof payload.exp !== 'number' || !Number.isSafeInteger(payload.exp)) return null;
    return { sub: payload.sub, exp: payload.exp };
  } catch {
    return null;
  }
}

export function getPlatformSessionExpiryMs(accessToken: string): number | null {
  const identity = decodeJwtIdentity(accessToken);
  return identity ? identity.exp * 1000 : null;
}

/**
 * Tab-scoped persistence for short-lived access tokens.
 * Never falls back to localStorage or cookies; unavailable sessionStorage means memory-only auth.
 */
export class PlatformSessionStore {
  private readonly storage: SessionStorageLike | null;

  constructor(storage?: SessionStorageLike | null) {
    if (storage !== undefined) {
      this.storage = storage;
      return;
    }
    try {
      this.storage = typeof window === 'undefined' ? null : window.sessionStorage;
    } catch {
      this.storage = null;
    }
  }

  public load(nowMs = Date.now()): PlatformApiUserSession | null {
    if (!this.storage) return null;
    try {
      const raw = this.storage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const value: unknown = JSON.parse(raw);
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        this.clear();
        return null;
      }
      const record = value as Record<string, unknown>;
      if (typeof record.userId !== 'string' || typeof record.accessToken !== 'string') {
        this.clear();
        return null;
      }
      const identity = decodeJwtIdentity(record.accessToken);
      if (!identity || identity.sub !== record.userId || identity.exp * 1000 <= nowMs) {
        this.clear();
        return null;
      }
      return { userId: record.userId, accessToken: record.accessToken };
    } catch {
      this.clear();
      return null;
    }
  }

  public save(session: PlatformApiUserSession, nowMs = Date.now()): boolean {
    if (!this.storage || !session || typeof session.userId !== 'string' ||
        typeof session.accessToken !== 'string') return false;
    const identity = decodeJwtIdentity(session.accessToken);
    if (!identity || identity.sub !== session.userId || identity.exp * 1000 <= nowMs) return false;
    try {
      this.storage.setItem(STORAGE_KEY, JSON.stringify({
        userId: session.userId,
        accessToken: session.accessToken,
      }));
      return true;
    } catch {
      return false;
    }
  }

  public clear(): void {
    try {
      this.storage?.removeItem(STORAGE_KEY);
    } catch {
      // Storage may be disabled or unavailable; in-memory session is still cleared by the caller.
    }
  }
}
