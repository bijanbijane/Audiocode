/**
 * Browser helper: attach the ephemeral local audio session bearer to same-origin fetches.
 * Token stays in memory only.
 */

interface EphemeralLocalSession {
  token: string;
  expiresAtMs: number;
}

let inMemoryLocalSession: EphemeralLocalSession | null = null;

async function ensureLocalAudioSessionToken(signal?: AbortSignal): Promise<string | null> {
  if (inMemoryLocalSession && Date.now() + 15_000 < inMemoryLocalSession.expiresAtMs) {
    return inMemoryLocalSession.token;
  }
  try {
    const res = await fetch('/api/local-auth/session', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal,
    });
    if (!res.ok) {
      inMemoryLocalSession = null;
      return null;
    }
    const data = (await res.json()) as { ok?: boolean; token?: string; expiresAtMs?: number };
    if (data?.ok && typeof data.token === 'string' && data.token.length > 16) {
      inMemoryLocalSession = {
        token: data.token,
        expiresAtMs: typeof data.expiresAtMs === 'number' ? data.expiresAtMs : Date.now() + 10 * 60 * 1000,
      };
      return inMemoryLocalSession.token;
    }
  } catch {
    inMemoryLocalSession = null;
  }
  return null;
}

export async function hamtaAuthedFetch(input: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers);
  if (!headers.has('Authorization')) {
    const token = await ensureLocalAudioSessionToken(init?.signal ?? undefined);
    if (token) headers.set('Authorization', `Bearer ${token}`);
  }
  return fetch(input, { ...init, headers, credentials: 'same-origin' });
}
