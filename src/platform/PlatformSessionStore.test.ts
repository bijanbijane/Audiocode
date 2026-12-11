import test from 'node:test';
import assert from 'node:assert/strict';
import { PlatformSessionStore } from './PlatformSessionStore';

class MemoryStorage {
  private readonly values = new Map<string, string>();
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
}

function token(sub: string, exp: number): string {
  const toBase64Url = (value: string) => btoa(value).replace(/=/g, '').replaceAll('+', '-').replaceAll('/', '_');
  const header = toBase64Url(JSON.stringify({ alg: 'EdDSA', typ: 'JWT' }));
  const payload = toBase64Url(JSON.stringify({ sub, exp }));
  return `${header}.${payload}.${'A'.repeat(86)}`;
}

test('session store persists a matching, unexpired session in tab storage', () => {
  const storage = new MemoryStorage();
  const store = new PlatformSessionStore(storage);
  const session = { userId: 'usr_1', accessToken: token('usr_1', 2_000) };
  assert.equal(store.save(session, 1_000_000), true);
  assert.deepEqual(store.load(1_000_000), session);
});

test('session store rejects expired or mismatched JWT identity and clears storage', () => {
  const storage = new MemoryStorage();
  const store = new PlatformSessionStore(storage);
  assert.equal(store.save({ userId: 'usr_1', accessToken: token('usr_1', 900) }, 1_000_000), false);
  assert.equal(store.save({ userId: 'usr_2', accessToken: token('usr_1', 2_000) }, 1_000_000), false);
  storage.setItem('audiocode.platform.session.v1', JSON.stringify({
    userId: 'usr_1',
    accessToken: token('usr_1', 900),
  }));
  assert.equal(store.load(1_000_000), null);
  assert.equal(storage.getItem('audiocode.platform.session.v1'), null);
});

test('session store handles malformed storage and memory-primary null storage safely', () => {
  const storage = new MemoryStorage();
  const store = new PlatformSessionStore(storage);
  storage.setItem('audiocode.platform.session.v1', '{invalid');
  assert.equal(store.load(), null);
  assert.equal(new PlatformSessionStore(null).load(), null);
  // AC-05-010 / AUD-ADM-016: memory is primary — save succeeds without durable storage.
  const memoryOnly = new PlatformSessionStore(null);
  assert.equal(memoryOnly.save({
    userId: 'usr_1',
    accessToken: token('usr_1', 2_000_000_000),
  }), true);
  assert.equal(memoryOnly.load()?.userId, 'usr_1');
});
