import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import worker, { verifyAccessToken, type Env } from './index';
interface User { user_id: string; email: string; password_hash: string; status: string }
function harness() {
  const users = new Map<string, User>();
  const pair = crypto.generateKeyPairSync('ed25519');
  const privatePem = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const publicPem = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const env: Env = {
    DB: { prepare(query: string) {
      let values: unknown[] = [];
      return {
        bind(...args: unknown[]) { values = args; return this; },
        async run() {
          if (!query.includes('INSERT INTO users')) throw new Error('Unexpected D1 run');
          const [id, email, hash] = values as [string, string, string];
          if ([...users.values()].some((u) => u.email.toLowerCase() === email.toLowerCase())) throw new Error('D1_ERROR: UNIQUE constraint failed: users.email');
          users.set(id, { user_id: id, email, password_hash: hash, status: 'ACTIVE' });
          return { success: true, meta: { changes: 1 } };
        },
        async first<T>() {
          if (!query.includes('FROM users WHERE email')) throw new Error('Unexpected D1 first');
          const [email] = values as [string];
          const found = [...users.values()].find((u) => u.email.toLowerCase() === email.toLowerCase());
          return (found ? { ...found } : null) as T | null;
        },
      };
    } },
    AUTH_RATE_LIMITER: { async limit() { return { success: true }; } },
    ED25519_PRIVATE_KEY_PEM: privatePem, ED25519_PUBLIC_KEY_PEM: publicPem,
    ED25519_KEY_ID: 'test-ed25519-v1', ED25519_KEY_VERSION: '1',
  };
  return { env, users, publicPem };
}
function post(path: string, body: unknown) {
  return new Request(`https://worker.test${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.10' },
    body: JSON.stringify(body),
  });
}
test('registration retains legacy scrypt storage and EdDSA JWT claims', async () => {
  const { env, users, publicPem } = harness();
  const response = await worker.fetch(post('/platform-api/api/v1/auth/register', { email: 'Editor@Studio.ir', password: 'StrongPassword2026!' }), env);
  assert.equal(response.status, 201);
  const session = await response.json() as { userId: string; accessToken: string };
  const user = users.get(session.userId);
  assert.ok(user);
  assert.match(user.password_hash, /^[a-f0-9]{32}:[a-f0-9]{128}$/i);
  assert.deepEqual(verifyAccessToken(session.accessToken, publicPem).email, 'editor@studio.ir');
});
test('login accepts valid scrypt hash and rejects wrong password', async () => {
  const { env } = harness();
  assert.equal((await worker.fetch(post('/api/v1/auth/register', { email: 'editor@studio.ir', password: 'StrongPassword2026!' }), env)).status, 201);
  assert.equal((await worker.fetch(post('/api/v1/auth/login', { email: 'EDITOR@STUDIO.IR', password: 'StrongPassword2026!' }), env)).status, 200);
  assert.equal((await worker.fetch(post('/api/v1/auth/login', { email: 'editor@studio.ir', password: 'incorrect-password' }), env)).status, 401);
});
test('invalid email, weak password and duplicate registration are rejected', async () => {
  const { env, users } = harness();
  assert.equal((await worker.fetch(post('/api/v1/auth/register', { email: 'invalid', password: 'StrongPassword2026!' }), env)).status, 400);
  assert.equal((await worker.fetch(post('/api/v1/auth/register', { email: 'valid@example.com', password: 'short' }), env)).status, 400);
  const body = { email: 'valid@example.com', password: 'StrongPassword2026!' };
  assert.equal((await worker.fetch(post('/api/v1/auth/register', body), env)).status, 201);
  assert.equal((await worker.fetch(post('/api/v1/auth/register', body), env)).status, 409);
  assert.equal(users.size, 1);
});
test('authentication fails closed when rate limiter is missing', async () => {
  const { env } = harness();
  const withoutLimiter = { ...env, AUTH_RATE_LIMITER: undefined } as unknown as Env;
  assert.equal((await worker.fetch(post('/api/v1/auth/login', { email: 'x@example.com', password: 'StrongPassword2026!' }), withoutLimiter)).status, 503);
});
test('public key discovery rejects mismatched signing keys', async () => {
  const { env } = harness();
  const other = crypto.generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const mismatch = { ...env, ED25519_PUBLIC_KEY_PEM: other } as Env;
  assert.equal((await worker.fetch(new Request('https://worker.test/api/v1/crypto/public-key'), mismatch)).status, 503);
});
test('health is independent of secrets and D1', async () => {
  assert.equal((await worker.fetch(new Request('https://worker.test/healthz'), {} as Env)).status, 200);
});
