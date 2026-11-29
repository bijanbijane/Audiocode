import {
  PlatformApiClient,
  PlatformApiHttpError,
  type PlatformApiUserSession,
} from './PlatformApiClient';

export type PlatformAuthStatus = 'initializing' | 'anonymous' | 'authenticating' | 'authenticated';
export interface PlatformAuthSnapshot {
  readonly status: PlatformAuthStatus;
  readonly session: PlatformApiUserSession | null;
  readonly errorCode: string | null;
}
export interface SessionStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}
const STORAGE_KEY = 'audiocode.platform.session.v1';
const INITIAL: PlatformAuthSnapshot = { status: 'initializing', session: null, errorCode: null };

function isSession(value: unknown): value is PlatformApiUserSession {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  return typeof candidate.userId === 'string' && candidate.userId.length > 0 &&
    candidate.userId.length <= 128 && typeof candidate.accessToken === 'string' &&
    candidate.accessToken.length > 0 && candidate.accessToken.length <= 8192;
}
function getBrowserSessionStorage(): SessionStorageLike | null {
  if (typeof window === 'undefined') return null;
  try { return window.sessionStorage; } catch { return null; }
}

/**
 * Stores only the API-issued short-lived access token in tab-scoped sessionStorage.
 * Restored sessions are provisional: the API has no introspection, refresh or
 * individual-token revocation endpoint, so a protected request is the validity check.
 */
export class PlatformAuthSessionManager {
  private readonly api: PlatformApiClient;
  private readonly storage: SessionStorageLike | null;
  private snapshot: PlatformAuthSnapshot = INITIAL;
  private readonly listeners = new Set<(snapshot: PlatformAuthSnapshot) => void>();

  constructor(options: { readonly api?: PlatformApiClient; readonly storage?: SessionStorageLike | null } = {}) {
    this.api = options.api ?? new PlatformApiClient();
    this.storage = options.storage === undefined ? getBrowserSessionStorage() : options.storage;
  }
  getSnapshot = (): PlatformAuthSnapshot => this.snapshot;
  subscribe = (listener: (snapshot: PlatformAuthSnapshot) => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  initialize(): PlatformAuthSnapshot {
    if (!this.storage) {
      this.publish({ status: 'anonymous', session: null, errorCode: null });
      return this.snapshot;
    }
    try {
      const raw = this.storage.getItem(STORAGE_KEY);
      if (!raw) {
        this.publish({ status: 'anonymous', session: null, errorCode: null });
      } else {
        const parsed: unknown = JSON.parse(raw);
        if (!isSession(parsed)) {
          this.storage.removeItem(STORAGE_KEY);
          this.publish({ status: 'anonymous', session: null, errorCode: 'SESSION_DATA_INVALID' });
        } else {
          this.publish({ status: 'authenticated', session: parsed, errorCode: null });
        }
      }
    } catch {
      try { this.storage.removeItem(STORAGE_KEY); } catch { /* Storage may be unavailable. */ }
      this.publish({ status: 'anonymous', session: null, errorCode: 'SESSION_STORAGE_UNAVAILABLE' });
    }
    return this.snapshot;
  }

  register(email: string, password: string): Promise<PlatformApiUserSession> {
    return this.authenticate(() => this.api.register(email.trim(), password));
  }
  login(email: string, password: string): Promise<PlatformApiUserSession> {
    return this.authenticate(() => this.api.login(email.trim(), password));
  }
  logout(): void {
    try {
      this.storage?.removeItem(STORAGE_KEY);
      this.publish({ status: 'anonymous', session: null, errorCode: null });
    } catch {
      this.publish({ status: 'authenticated', session: this.snapshot.session, errorCode: 'SESSION_STORAGE_UNAVAILABLE' });
      throw new Error('SESSION_STORAGE_UNAVAILABLE');
    }
  }

  private async authenticate(operation: () => Promise<PlatformApiUserSession>): Promise<PlatformApiUserSession> {
    if (!this.storage) {
      this.publish({ status: 'anonymous', session: null, errorCode: 'SESSION_STORAGE_UNAVAILABLE' });
      throw new Error('SESSION_STORAGE_UNAVAILABLE');
    }
    this.publish({ status: 'authenticating', session: null, errorCode: null });
    let session: unknown;
    try {
      session = await operation();
    } catch (error) {
      const errorCode = error instanceof PlatformApiHttpError
        ? error.code
        : error instanceof Error ? error.message : 'PLATFORM_API_REQUEST_FAILED';
      this.publish({ status: 'anonymous', session: null, errorCode });
      throw error;
    }
    if (!isSession(session)) {
      this.publish({ status: 'anonymous', session: null, errorCode: 'PLATFORM_API_SESSION_RESPONSE_INVALID' });
      throw new Error('PLATFORM_API_SESSION_RESPONSE_INVALID');
    }
    try {
      this.storage.setItem(STORAGE_KEY, JSON.stringify(session));
    } catch {
      this.publish({ status: 'anonymous', session: null, errorCode: 'SESSION_STORAGE_UNAVAILABLE' });
      throw new Error('SESSION_STORAGE_UNAVAILABLE');
    }
    this.publish({ status: 'authenticated', session, errorCode: null });
    return session;
  }

  private publish(snapshot: PlatformAuthSnapshot): void {
    this.snapshot = snapshot;
    for (const listener of this.listeners) listener(snapshot);
  }
}
