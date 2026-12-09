import test from 'node:test';
import assert from 'node:assert/strict';
import { PlatformSessionStore } from './PlatformSessionStore';

class MemoryStorage {
  private readonly values = new Map<string, string>();
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
  key(index: number) { return [...this.values.keys()][index] ?? null; }
  get length() { return this.values.size; }
}

function token(sub: string, exp: number): string {
  const toBase64Url = (value: string) => btoa(value).replace(/=/g, '').replaceAll('+', '-').replaceAll('/', '_');
  const header = toBase64Url(JSON.stringify({ alg: 'EdDSA', typ: 'JWT' }));
  const payload = toBase64Url(JSON.stringify({ sub, exp }));
  return `${header}.${payload}.${'A'.repeat(86)}`;
}

test('AC-05-010: logout clears memory and durable private keys', () => {
  const storage = new MemoryStorage();
  const store = new PlatformSessionStore(storage);
  assert.equal(store.save({ userId: 'usr_1', accessToken: token('usr_1', 2_000) }, 1_000_000), true);
  store.clearAllPrivateState();
  assert.equal(store.load(1_000_000), null);
  assert.equal(storage.getItem('audiocode.platform.session.v1'), null);
});

test('AC-05-010: user A → B clears A residue', () => {
  const storage = new MemoryStorage();
  const store = new PlatformSessionStore(storage);
  assert.equal(store.save({ userId: 'usr_a', accessToken: token('usr_a', 2_000) }, 1_000_000), true);
  assert.equal(store.save({ userId: 'usr_b', accessToken: token('usr_b', 2_000) }, 1_000_000), true);
  const loaded = store.load(1_000_000);
  assert.equal(loaded?.userId, 'usr_b');
});

test('AC-05-010: expired session is not authenticated after reload', () => {
  const storage = new MemoryStorage();
  const store = new PlatformSessionStore(storage);
  storage.setItem(
    'audiocode.platform.session.v1',
    JSON.stringify({ userId: 'usr_1', accessToken: token('usr_1', 900) }),
  );
  assert.equal(store.load(1_000_000), null);
});
