/**
 * AVAPARDAZ — Reactive Browser Platform Auth Session Manager
 */

import { PlatformApiClient, PlatformApiHttpError, type PlatformApiUserSession } from './PlatformApiClient';
import {
  getPlatformSessionExpiryMs,
  PlatformSessionStore,
  type SessionStorageLike,
} from './PlatformSessionStore';

export type { SessionStorageLike } from './PlatformSessionStore';

export interface PlatformAuthSnapshot {
  readonly status: 'initializing' | 'authenticated' | 'anonymous';
  readonly session: PlatformApiUserSession | null;
  readonly errorCode: string | null;
}

export class PlatformAuthSessionManager {
  private readonly store: PlatformSessionStore;
  private readonly listeners = new Set<(snapshot: PlatformAuthSnapshot) => void>();
  private readonly client: PlatformApiClient;
  private snapshot: PlatformAuthSnapshot = {
    status: 'initializing',
    session: null,
    errorCode: null,
  };

  constructor(options?: PlatformApiClient | { readonly storage?: SessionStorageLike | null; readonly api?: PlatformApiClient }) {
    if (options instanceof PlatformApiClient) {
      this.client = options;
      this.store = new PlatformSessionStore();
    } else {
      this.store = new PlatformSessionStore(options?.storage);
      this.client =
        options?.api ??
        new PlatformApiClient({
          onUnauthorized: () => {
            void this.logout();
          },
        });
    }
  }

  public subscribe(listener: (snapshot: PlatformAuthSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(next: PlatformAuthSnapshot): void {
    this.snapshot = next;
    for (const listener of this.listeners) {
      listener(next);
    }
  }

  public initialize(): PlatformAuthSnapshot {
    const existing = this.store.load();
    if (!existing) {
      const snapshot: PlatformAuthSnapshot = { status: 'anonymous', session: null, errorCode: null };
      this.emit(snapshot);
      return snapshot;
    }
    const exp = getPlatformSessionExpiryMs(existing.accessToken);
    if (exp !== null && exp <= Date.now()) {
      this.store.clear();
      const snapshot: PlatformAuthSnapshot = { status: 'anonymous', session: null, errorCode: null };
      this.emit(snapshot);
      return snapshot;
    }
    const snapshot: PlatformAuthSnapshot = { status: 'authenticated', session: existing, errorCode: null };
    this.emit(snapshot);
    return snapshot;
  }

  public getSnapshot(): PlatformAuthSnapshot {
    return this.snapshot;
  }

  public async login(email: string, password: string): Promise<PlatformApiUserSession> {
    try {
      const session = await this.client.login(email, password);
      if (!this.store.save(session)) {
        throw new Error('SESSION_STORAGE_UNAVAILABLE');
      }
      this.emit({ status: 'authenticated', session, errorCode: null });
      return session;
    } catch (err) {
      const code =
        err instanceof PlatformApiHttpError
          ? err.code
          : err instanceof Error && err.message === 'SESSION_STORAGE_UNAVAILABLE'
            ? 'SESSION_STORAGE_UNAVAILABLE'
            : 'PLATFORM_AUTH_FAILED';
      this.emit({ status: 'anonymous', session: null, errorCode: code });
      throw err;
    }
  }

  public async register(email: string, password: string): Promise<PlatformApiUserSession> {
    try {
      const session = await this.client.register(email, password);
      if (!this.store.save(session)) {
        throw new Error('SESSION_STORAGE_UNAVAILABLE');
      }
      this.emit({ status: 'authenticated', session, errorCode: null });
      return session;
    } catch (err) {
      const code =
        err instanceof PlatformApiHttpError
          ? err.code
          : err instanceof Error && err.message === 'SESSION_STORAGE_UNAVAILABLE'
            ? 'SESSION_STORAGE_UNAVAILABLE'
            : 'PLATFORM_AUTH_FAILED';
      this.emit({ status: 'anonymous', session: null, errorCode: code });
      throw err;
    }
  }

  public async logout(): Promise<{ revoked: boolean; errorCode: string | null }> {
    const session = this.snapshot.session ?? this.store.load();
    let revoked = false;
    let errorCode: string | null = null;
    if (session?.accessToken) {
      try {
        const result = await this.client.logout(session.accessToken);
        revoked = Boolean(result?.revoked);
        if (!revoked) errorCode = 'SERVER_LOGOUT_FAILED';
      } catch (err) {
        errorCode =
          err instanceof PlatformApiHttpError ? err.code : 'SERVER_LOGOUT_FAILED';
      }
    }
    this.store.clear();
    this.emit({ status: 'anonymous', session: null, errorCode });
    return { revoked, errorCode };
  }
}
