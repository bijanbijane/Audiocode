import crypto from 'node:crypto';

interface D1Result { readonly success: boolean; readonly meta?: { readonly changes?: number } }
interface D1Statement {
  bind(...values: unknown[]): D1Statement;
  run<T = unknown>(): Promise<D1Result & { readonly results?: T[] }>;
  first<T = unknown>(): Promise<T | null>;
}
interface D1Database { prepare(query: string): D1Statement }
interface RateLimitBinding { limit(options: { readonly key: string }): Promise<{ readonly success: boolean }> }
export interface Env {
  readonly DB: D1Database;
  readonly AUTH_RATE_LIMITER?: RateLimitBinding;
  readonly ED25519_PRIVATE_KEY_PEM?: string;
  readonly ED25519_PUBLIC_KEY_PEM?: string;
  readonly ED25519_KEY_ID?: string;
  readonly ED25519_KEY_VERSION?: string;
  readonly ACCESS_TOKEN_TTL_SECONDS?: string;
}
interface UserRow { readonly user_id: string; readonly email: string; readonly password_hash: string; readonly status: string }
interface JwtClaims { readonly sub: string; readonly email: string; readonly iat: number; readonly exp: number }
const MAX_BODY_BYTES = 8 * 1024;
const EMAIL_PATTERN = /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/;
const SCRYPT_HASH_PATTERN = /^([a-f0-9]{32}):([a-f0-9]{128})$/i;
function json(payload: unknown, status = 200): Response {
  return Response.json(payload, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}
function normalizePath(pathname: string): string {
  return pathname.startsWith('/platform-api/') ? pathname.slice('/platform-api'.length) : pathname;
}
function parseTtl(raw?: string): number {
  if (raw === undefined || raw.trim() === '') return 3600;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 60 || value > 86_400) throw new Error('ACCESS_TOKEN_TTL_INVALID');
  return value;
}
function signingKeys(env: Env) {
  if (!env.ED25519_PRIVATE_KEY_PEM || !env.ED25519_PUBLIC_KEY_PEM) throw new Error('PLATFORM_SIGNING_KEYS_NOT_CONFIGURED');
  const keyId = env.ED25519_KEY_ID?.trim() ?? '';
  if (!keyId || keyId.length > 128) throw new Error('PLATFORM_SIGNING_KEY_ID_NOT_CONFIGURED');
  const keyVersion = Number(env.ED25519_KEY_VERSION ?? '1');
  if (!Number.isSafeInteger(keyVersion) || keyVersion < 1) throw new Error('PLATFORM_SIGNING_KEY_VERSION_INVALID');
  const privateKey = crypto.createPrivateKey(env.ED25519_PRIVATE_KEY_PEM);
  const derived = crypto.createPublicKey(privateKey);
  const publicKey = crypto.createPublicKey(env.ED25519_PUBLIC_KEY_PEM);
  if (privateKey.asymmetricKeyType !== 'ed25519' || derived.asymmetricKeyType !== 'ed25519' || publicKey.asymmetricKeyType !== 'ed25519') throw new Error('PLATFORM_ED25519_KEY_TYPE_INVALID');
  const derivedDer = Buffer.from(derived.export({ type: 'spki', format: 'der' }));
  const publicDer = Buffer.from(publicKey.export({ type: 'spki', format: 'der' }));
  if (derivedDer.length !== publicDer.length || !crypto.timingSafeEqual(derivedDer, publicDer)) throw new Error('PLATFORM_ED25519_KEYPAIR_MISMATCH');
  return { privateKey, publicKeySpkiBase64: publicDer.toString('base64'), keyId, keyVersion };
}
function issueAccessToken(env: Env, identity: { sub: string; email: string }): string {
  const keys = signingKeys(env);
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'EdDSA', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ ...identity, iat: now, exp: now + parseTtl(env.ACCESS_TOKEN_TTL_SECONDS) })).toString('base64url');
  const input = `${header}.${payload}`;
  return `${input}.${crypto.sign(null, Buffer.from(input, 'utf8'), keys.privateKey).toString('base64url')}`;
}
/** Verifies the existing AudioCode EdDSA JWT shape and claims. */
export function verifyAccessToken(token: string, publicKeyPem: string, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (typeof token !== 'string' || token.length > 8192) throw new Error('JWT_MALFORMED');
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((part) => !part)) throw new Error('JWT_MALFORMED');
  const [h, p, s] = parts;
  let header: { alg?: unknown };
  let claims: Partial<JwtClaims> & { nbf?: unknown };
  try {
    header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8')) as { alg?: unknown };
    claims = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) as Partial<JwtClaims> & { nbf?: unknown };
  } catch { throw new Error('JWT_MALFORMED'); }
  if (header.alg !== 'EdDSA') throw new Error('JWT_UNSUPPORTED_ALG');
  const key = crypto.createPublicKey(publicKeyPem);
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('JWT_PUBLIC_KEY_INVALID');
  if (!crypto.verify(null, Buffer.from(`${h}.${p}`, 'utf8'), key, Buffer.from(s, 'base64url'))) throw new Error('JWT_INVALID_SIGNATURE');
  if (typeof claims.sub !== 'string' || !claims.sub || typeof claims.email !== 'string' || typeof claims.exp !== 'number' || !Number.isFinite(claims.exp)) throw new Error('JWT_INVALID_CLAIMS');
  if (typeof claims.nbf === 'number' && Number.isFinite(claims.nbf) && nowSeconds < claims.nbf) throw new Error('JWT_NOT_YET_VALID');
  if (nowSeconds > claims.exp) throw new Error('JWT_EXPIRED');
  return { sub: claims.sub, email: claims.email };
}
function deriveScrypt(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => crypto.scrypt(password, salt, 64, (error, key) => error ? reject(error) : resolve(key)));
}
async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  return `${salt}:${(await deriveScrypt(password, salt)).toString('hex')}`;
}
async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const match = SCRYPT_HASH_PATTERN.exec(stored);
  if (!match) return false;
  const expected = Buffer.from(match[2], 'hex');
  const actual = await deriveScrypt(password, match[1]);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}
async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return null;
  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch { return null; }
}
async function rateAllowed(request: Request, env: Env, route: string): Promise<boolean> {
  if (!env.AUTH_RATE_LIMITER) return false;
  try { return (await env.AUTH_RATE_LIMITER.limit({ key: `${route}:${request.headers.get('CF-Connecting-IP') ?? 'unknown'}` })).success; }
  catch { return false; }
}
async function register(request: Request, env: Env): Promise<Response> {
  if (!await rateAllowed(request, env, 'register')) return json({ error: env.AUTH_RATE_LIMITER ? 'RATE_LIMIT_UNAVAILABLE' : 'AUTH_RATE_LIMITER_NOT_CONFIGURED' }, 503);
  const body = await readJson(request);
  const emailRaw = body?.email, password = body?.password;
  if (typeof emailRaw !== 'string' || !EMAIL_PATTERN.test(emailRaw.trim())) return json({ error: 'INVALID_EMAIL', messageFa: 'نشانی ایمیل معتبر نیست.' }, 400);
  if (typeof password !== 'string' || password.length < 10 || password.length > 1024) return json({ error: 'WEAK_PASSWORD', messageFa: 'رمز عبور باید بین ۱۰ تا ۱۰۲۴ کاراکتر باشد.' }, 400);
  try { signingKeys(env); parseTtl(env.ACCESS_TOKEN_TTL_SECONDS); }
  catch { return json({ error: 'PLATFORM_SIGNING_NOT_CONFIGURED' }, 503); }
  const email = emailRaw.trim().toLowerCase();
  const userId = `usr_${crypto.randomUUID()}`;
  try {
    const result = await env.DB.prepare(`INSERT INTO users (user_id, email, password_hash, status) VALUES (?, ?, ?, 'ACTIVE')`)
      .bind(userId, email, await hashPassword(password)).run();
    if (!result.success) throw new Error('D1_USER_INSERT_FAILED');
  } catch (error) {
    if (error instanceof Error && /UNIQUE constraint failed/i.test(error.message)) return json({ error: 'EMAIL_ALREADY_EXISTS', messageFa: 'این ایمیل قبلاً ثبت شده است.' }, 409);
    return json({ error: 'REGISTRATION_FAILED', messageFa: 'خطای داخلی هنگام ثبت حساب کاربری رخ داد.' }, 500);
  }
  return json({ userId, accessToken: issueAccessToken(env, { sub: userId, email }) }, 201);
}
async function login(request: Request, env: Env): Promise<Response> {
  if (!await rateAllowed(request, env, 'login')) return json({ error: env.AUTH_RATE_LIMITER ? 'RATE_LIMIT_UNAVAILABLE' : 'AUTH_RATE_LIMITER_NOT_CONFIGURED' }, 503);
  const body = await readJson(request);
  if (typeof body?.email !== 'string' || !body.email.trim() || typeof body.password !== 'string') return json({ error: 'INVALID_CREDENTIALS_PAYLOAD' }, 400);
  try { signingKeys(env); parseTtl(env.ACCESS_TOKEN_TTL_SECONDS); }
  catch { return json({ error: 'PLATFORM_SIGNING_NOT_CONFIGURED' }, 503); }
  let user: UserRow | null;
  try {
    user = await env.DB.prepare('SELECT user_id, email, password_hash, status FROM users WHERE email = ? LIMIT 1')
      .bind(body.email.trim().toLowerCase()).first<UserRow>();
  } catch { return json({ error: 'LOGIN_FAILED' }, 500); }
  if (!user || user.status !== 'ACTIVE') return json({ error: 'INVALID_CREDENTIALS' }, 401);
  try { if (!await verifyPassword(body.password, user.password_hash)) return json({ error: 'INVALID_CREDENTIALS' }, 401); }
  catch { return json({ error: 'LOGIN_FAILED' }, 500); }
  return json({ userId: user.user_id, accessToken: issueAccessToken(env, { sub: user.user_id, email: user.email }) });
}
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const path = normalizePath(new URL(request.url).pathname);
    if (request.method === 'GET' && path === '/healthz') return json({ service: 'audiocode-backend', status: 'ok' });
    if (request.method === 'GET' && path === '/api/v1/crypto/public-key') {
      try {
        const keys = signingKeys(env);
        return json({ publicKeySpkiBase64: keys.publicKeySpkiBase64, algorithm: 'Ed25519', keyVersion: keys.keyVersion, keyId: keys.keyId });
      } catch { return json({ error: 'PLATFORM_SIGNING_NOT_CONFIGURED' }, 503); }
    }
    if (request.method === 'POST' && path === '/api/v1/auth/register') return register(request, env);
    if (request.method === 'POST' && path === '/api/v1/auth/login') return login(request, env);
    return json({ error: 'NOT_FOUND' }, 404);
  },
};
