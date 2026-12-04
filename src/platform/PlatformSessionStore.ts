/**
 * AVAPARDAZ — Browser Tab Session Persistence for AudioCode Platform Auth
 */

import type { PlatformApiUserSession } from './PlatformApiClient';

const SESSION_KEY = 'avapardaz.platform_session.v1';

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
  public load(): PlatformApiUserSession | null {
    try {
      if (typeof sessionStorage === 'undefined') return null;
      const raw = sessionStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<PlatformApiUserSession>;
      if (
        typeof parsed?.userId !== 'string' ||
        parsed.userId.length === 0 ||
        typeof parsed?.accessToken !== 'string' ||
        parsed.accessToken.length === 0
      ) {
        return null;
      }
      const expMs = getPlatformSessionExpiryMs(parsed.accessToken);
      if (expMs !== null && expMs <= Date.now()) {
        sessionStorage.removeItem(SESSION_KEY);
        return null;
      }
      return { userId: parsed.userId, accessToken: parsed.accessToken };
    } catch {
      return null;
    }
  }

  public save(session: PlatformApiUserSession): boolean {
    try {
      if (typeof sessionStorage === 'undefined') return false;
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
      return true;
    } catch {
      return false;
    }
  }

  public clear(): void {
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.removeItem(SESSION_KEY);
      }
    } catch {
      // ignore storage errors
    }
  }
}
