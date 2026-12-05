/**
 * AVAPARDAZ — Browser Tab Session Persistence for AudioCode Platform Auth
 */

import type { PlatformApiUserSession } from './PlatformApiClient';

export const PLATFORM_SESSION_STORAGE_KEY = 'audiocode.platform.session.v1';

export interface SessionStorageLike {
  readonly getItem: (key: string) => string | null;
  readonly setItem: (key: string, value: string) => void;
  readonly removeItem: (key: string) => void;
}

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  try {
    const parts = token.split('.');
    if (parts.length < 2) return null;
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64.length % 4 === 0 ? b64 : b64 + '='.repeat(4 - (b64.length % 4));
    const json = typeof atob === 'function'
      ? atob(pad)
      : Buffer.from(pad, 'base64').toString('utf8');
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function getPlatformSessionExpiryMs(accessToken: string): number | null {
  if (typeof accessToken !== 'string' || accessToken.trim().length === 0) {
    return null;
  }
  const payload = decodeJwtPayload(accessToken);
  if (payload && typeof payload.exp === 'number' && Number.isFinite(payload.exp)) {
    return payload.exp * 1000;
  }
  return null;
}

export class PlatformSessionStore {
  constructor(private readonly storage: SessionStorageLike | null =
    typeof sessionStorage === 'undefined' ? null : sessionStorage) {}

  public load(nowMs = Date.now()): PlatformApiUserSession | null {
    try {
      if (!this.storage) return null;
      const raw = this.storage.getItem(PLATFORM_SESSION_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<PlatformApiUserSession>;
      if (
        typeof parsed?.userId !== 'string' ||
        parsed.userId.length === 0 ||
        typeof parsed?.accessToken !== 'string' ||
        parsed.accessToken.length === 0
      ) {
        this.storage.removeItem(PLATFORM_SESSION_STORAGE_KEY);
        return null;
      }
      const expMs = getPlatformSessionExpiryMs(parsed.accessToken);
      if (expMs !== null && expMs <= nowMs) {
        this.storage.removeItem(PLATFORM_SESSION_STORAGE_KEY);
        return null;
      }
      const subject = decodeJwtPayload(parsed.accessToken)?.sub;
      if (typeof subject === 'string' && subject !== parsed.userId) {
        this.storage.removeItem(PLATFORM_SESSION_STORAGE_KEY);
        return null;
      }
      return { userId: parsed.userId, accessToken: parsed.accessToken };
    } catch {
      return null;
    }
  }

  public save(session: PlatformApiUserSession, nowMs = Date.now()): boolean {
    try {
      if (!this.storage) return false;
      if (
        typeof session.userId !== 'string' ||
        session.userId.length === 0 ||
        typeof session.accessToken !== 'string' ||
        session.accessToken.length === 0
      ) {
        return false;
      }
      const payload = decodeJwtPayload(session.accessToken);
      if (payload) {
        if (typeof payload.sub === 'string' && payload.sub !== session.userId) return false;
        if (typeof payload.exp === 'number' && payload.exp * 1000 <= nowMs) return false;
      }
      this.storage.setItem(PLATFORM_SESSION_STORAGE_KEY, JSON.stringify(session));
      return true;
    } catch {
      return false;
    }
  }

  public clear(): void {
    try {
      this.storage?.removeItem(PLATFORM_SESSION_STORAGE_KEY);
    } catch {}
  }
}
