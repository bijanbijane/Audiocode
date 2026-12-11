import { PlatformSessionStore } from '../platform/PlatformSessionStore';

export type PanelFreshness = 'FRESH' | 'STALE' | 'UNAVAILABLE';

export interface PanelMeta {
  readonly requestId: string;
  readonly generatedAt: string;
  readonly sourceAsOf: string;
  readonly freshness: PanelFreshness;
}

export type PanelResult<T> =
  | { readonly ok: true; readonly data: T; readonly meta: PanelMeta; readonly page?: { nextCursor: string | null; hasMore: boolean; limit: number } }
  | { readonly ok: false; readonly status: number; readonly code: string; readonly message: string };

function sessionToken(): string | null {
  try {
    return new PlatformSessionStore().load()?.accessToken ?? null;
  } catch {
    return null;
  }
}

export async function panelFetch<T>(
  path: string,
  init?: RequestInit,
): Promise<PanelResult<T>> {
  const token = sessionToken();
  if (!token) {
    return { ok: false, status: 401, code: 'UNAUTHENTICATED', message: 'Sign in required.' };
  }
  const headers = new Headers(init?.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (init?.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('X-Request-Id', `web_${crypto.randomUUID()}`);
  try {
    const response = await fetch(`/platform-api${path}`, { ...init, headers });
    const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok) {
      const error = (body?.error as Record<string, unknown> | undefined) ?? {};
      return {
        ok: false,
        status: response.status,
        code: typeof error.code === 'string' ? error.code : typeof body?.error === 'string' ? body.error : 'REQUEST_FAILED',
        message:
          typeof error.message === 'string'
            ? error.message
            : typeof body?.error === 'string'
              ? body.error
              : 'Request failed',
      };
    }
    const meta = (body?.meta as PanelMeta | undefined) ?? {
      requestId: 'unknown',
      generatedAt: new Date().toISOString(),
      sourceAsOf: new Date().toISOString(),
      freshness: 'FRESH' as const,
    };
    return {
      ok: true,
      data: body?.data as T,
      meta,
      page: body?.page as { nextCursor: string | null; hasMore: boolean; limit: number } | undefined,
    };
  } catch {
    return { ok: false, status: 0, code: 'NETWORK_ERROR', message: 'Network error' };
  }
}
