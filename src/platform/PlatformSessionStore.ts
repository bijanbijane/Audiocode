/**
 * AVAPARDAZ — Browser Tab Session Persistence for AudioCode Platform Auth
 * AC-05-010: memory-primary token + minimal durable cache + hard clears.
 */

import type { PlatformApiUserSession } from './PlatformApiClient';

export const PLATFORM_SESSION_STORAGE_KEY = 'audiocode.platform.session.v1';
export const PLATFORM_SESSION_PRIVATE_KEY_PREFIX = 'audiocode.platform.';

export interface SessionStorageLike {
  readonly getItem: (key: string) => string | null;
  readonly setItem: (key: string, value: string) => void;
  readonly removeItem: (key: string) => void;
  readonly key?: (index: number) => string | null;
  readonly length?: number;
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

function clearPrefixedKeys(storage: SessionStorageLike | null): void {
  if (!storage) return;
  try {
    storage.removeItem(PLATFORM_SESSION_STORAGE_KEY);
    if (typeof storage.length === 'number' && typeof storage.key === 'function') {
      const doomed: string[] = [];
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (k && k.startsWith(PLATFORM_SESSION_PRIVATE_KEY_PREFIX)) doomed.push(k);
      }
      for (const k of doomed) storage.removeItem(k);
    }
  } catch {
    /* ignore */
  }
}

export class PlatformSessionStore {
  private memorySession: PlatformApiUserSession | null = null;

  constructor(
    private readonly storage: SessionStorageLike | null =
      typeof sessionStorage === 'undefined' ? null : sessionStorage,
  ) {}

  public load(nowMs = Date.now()): PlatformApiUserSession | null {
    if (this.memorySession) {
      const expMs = getPlatformSessionExpiryMs(this.memorySession.accessToken);
      if (expMs !== null && expMs <= nowMs) {
        this.clear();
        return null;
      }
      return this.memorySession;
    }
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
        this.clear();
        return null;
      }
      const expMs = getPlatformSessionExpiryMs(parsed.accessToken);
      if (expMs !== null && expMs <= nowMs) {
        this.clear();
        return null;
      }
      const subject = decodeJwtPayload(parsed.accessToken)?.sub;
      if (typeof subject === 'string' && subject !== parsed.userId) {
        this.clear();
        return null;
      }
      this.memorySession = { userId: parsed.userId, accessToken: parsed.accessToken };
      return this.memorySession;
    } catch {
      this.clear();
      return null;
    }
  }

  public save(session: PlatformApiUserSession, nowMs = Date.now()): boolean {
    try {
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
      // AC-05-010: switching user clears previous private residue first.
      if (this.memorySession && this.memorySession.userId !== session.userId) {
        this.clear();
      }
      this.memorySession = { userId: session.userId, accessToken: session.accessToken };
      // Minimal durable cache (same shape) for short-lived tab rehydrate; memory remains primary.
      if (this.storage) {
        this.storage.setItem(
          PLATFORM_SESSION_STORAGE_KEY,
          JSON.stringify({ userId: session.userId, accessToken: session.accessToken }),
        );
      }
      return true;
    } catch {
      return false;
    }
  }

  public clear(): void {
    this.memorySession = null;
    clearPrefixedKeys(this.storage);
  }

  /** Alias for logout / multi-account transition. */
  public clearAllPrivateState(): void {
    this.clear();
  }
}
