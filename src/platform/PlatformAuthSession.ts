/**
 * AVAPARDAZ — Reactive Browser Platform Auth Session Manager
 */

import { PlatformApiClient, PlatformApiHttpError, type PlatformApiUserSession } from './PlatformApiClient';
import { getPlatformSessionExpiryMs, PlatformSessionStore } from './PlatformSessionStore';

export interface PlatformAuthSnapshot {
  readonly status: 'initializing' | 'authenticated' | 'anonymous';
  readonly session: PlatformApiUserSession | null;
  readonly errorCode: string | null;
}

export class PlatformAuthSessionManager {
  private readonly store = new PlatformSessionStore();
  private readonly listeners = new Set<(snapshot: PlatformAuthSnapshot) => void>();
  private readonly client: PlatformApiClient;
  private snapshot: PlatformAuthSnapshot = {
    status: 'initializing',
    session: null,
    errorCode: null,
  };

  constructor(client?: PlatformApiClient) {
    this.client =
      client ??
      new PlatformApiClient({
        onUnauthorized: () => this.logout(),
      });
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

  public initialize(): void {
    const existing = this.store.load();
    if (!existing) {
      this.emit({ status: 'anonymous', session: null, errorCode: null });
      return;
    }
    const exp = getPlatformSessionExpiryMs(existing.accessToken);
    if (exp !== null && exp <= Date.now()) {
      this.store.clear();
      this.emit({ status: 'anonymous', session: null, errorCode: null });
      return;
    }
    this.emit({ status: 'authenticated', session: existing, errorCode: null });
  }

  public async login(email: string, password: string): Promise<PlatformApiUserSession> {
    try {
      const session = await this.client.login(email, password);
      this.store.save(session);
      this.emit({ status: 'authenticated', session, errorCode: null });
      return session;
    } catch (err) {
      const code = err instanceof PlatformApiHttpError ? err.code : 'PLATFORM_AUTH_FAILED';
      this.emit({ status: 'anonymous', session: null, errorCode: code });
      throw err;
    }
  }

  public async register(email: string, password: string): Promise<PlatformApiUserSession> {
    try {
      const session = await this.client.register(email, password);
      this.store.save(session);
      this.emit({ status: 'authenticated', session, errorCode: null });
      return session;
    } catch (err) {
      const code = err instanceof PlatformApiHttpError ? err.code : 'PLATFORM_AUTH_FAILED';
      this.emit({ status: 'anonymous', session: null, errorCode: code });
      throw err;
    }
  }

  public logout(): void {
    this.store.clear();
    this.emit({ status: 'anonymous', session: null, errorCode: null });
  }
}
