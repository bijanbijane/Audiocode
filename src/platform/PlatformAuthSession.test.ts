import test from 'node:test';
import assert from 'node:assert/strict';
import { PlatformAuthSessionManager, type SessionStorageLike } from './PlatformAuthSession';
import { PlatformApiClient } from './PlatformApiClient';

class MemoryStorage implements SessionStorageLike {
  private readonly values = new Map<string, string>();
  getItem(key: string): string | null { return this.values.get(key) ?? null; }
  setItem(key: string, value: string): void { this.values.set(key, value); }
  removeItem(key: string): void { this.values.delete(key); }
}

function apiWith(response: (input?: RequestInfo | URL) => Response): PlatformApiClient {
  return new PlatformApiClient({
    fetchImpl: async (input) => response(input as RequestInfo | URL),
  });
}

test('initializes anonymous when no tab-scoped session exists', () => {
  const manager = new PlatformAuthSessionManager({ storage: new MemoryStorage() });
  assert.equal(manager.initialize().status, 'anonymous');
});

test('restores a structurally valid tab-scoped session without claiming server validation', () => {
  const storage = new MemoryStorage();
  storage.setItem('audiocode.platform.session.v1', JSON.stringify({ userId: 'usr_1', accessToken: 'opaque-token' }));
  const manager = new PlatformAuthSessionManager({ storage });
  const snapshot = manager.initialize();
  assert.equal(snapshot.status, 'authenticated');
  assert.equal(snapshot.session?.userId, 'usr_1');
});

test('discards malformed persisted session data', () => {
  const storage = new MemoryStorage();
  storage.setItem('audiocode.platform.session.v1', JSON.stringify({ userId: '', accessToken: 123 }));
  const manager = new PlatformAuthSessionManager({ storage });
  assert.equal(manager.initialize().status, 'anonymous');
  assert.equal(storage.getItem('audiocode.platform.session.v1'), null);
});

test('login persists only the API-issued session and logout clears it', async () => {
  const storage = new MemoryStorage();
  const api = apiWith((input) => {
    if (String(input).includes('/auth/logout')) {
      return new Response(JSON.stringify({ revoked: true, jti: 'jti_1' }), { status: 200 });
    }
    return new Response(JSON.stringify({ userId: 'usr_1', accessToken: 'server-jwt' }), { status: 200 });
  });
  const manager = new PlatformAuthSessionManager({ storage, api });
  const session = await manager.login(' editor@example.com ', 'correct horse battery');
  assert.deepEqual(session, { userId: 'usr_1', accessToken: 'server-jwt' });
  assert.equal(JSON.parse(storage.getItem('audiocode.platform.session.v1')!).accessToken, 'server-jwt');
  const logoutResult = await manager.logout();
  assert.equal(logoutResult.revoked, true);
  assert.equal(storage.getItem('audiocode.platform.session.v1'), null);
  assert.equal(manager.getSnapshot().status, 'anonymous');
});

test('registration uses the existing Platform API endpoint and stores its issued session', async () => {
  let requestUrl = '';
  let requestBody = '';
  const api = new PlatformApiClient({
    fetchImpl: async (input, init) => {
      requestUrl = String(input);
      requestBody = String(init?.body);
      return new Response(JSON.stringify({ userId: 'usr_new', accessToken: 'issued-jwt' }), { status: 201 });
    },
  });
  const manager = new PlatformAuthSessionManager({ storage: new MemoryStorage(), api });
  await manager.register('new@example.com', 'a sufficiently long password');
  assert.equal(requestUrl, '/platform-api/api/v1/auth/register');
  assert.deepEqual(JSON.parse(requestBody), { email: 'new@example.com', password: 'a sufficiently long password' });
});

test('API errors are reduced to safe error codes and do not persist a session', async () => {
  const storage = new MemoryStorage();
  const manager = new PlatformAuthSessionManager({
    storage,
    api: apiWith(() => new Response(JSON.stringify({ error: 'INVALID_CREDENTIALS' }), { status: 401 })),
  });
  await assert.rejects(() => manager.login('bad@example.com', 'wrong'));
  assert.equal(manager.getSnapshot().status, 'anonymous');
  assert.equal(manager.getSnapshot().errorCode, 'INVALID_CREDENTIALS');
  assert.equal(storage.getItem('audiocode.platform.session.v1'), null);
});

test('storage failure fails closed instead of retaining an unpersisted access token', async () => {
  const manager = new PlatformAuthSessionManager({
    storage: {
      getItem: () => null,
      setItem: () => { throw new Error('quota'); },
      removeItem: () => undefined,
    },
    api: apiWith(() => new Response(JSON.stringify({ userId: 'usr_1', accessToken: 'jwt' }), { status: 200 })),
  });
  await assert.rejects(() => manager.login('editor@example.com', 'password'));
  assert.equal(manager.getSnapshot().status, 'anonymous');
  assert.equal(manager.getSnapshot().errorCode, 'SESSION_STORAGE_UNAVAILABLE');
});
