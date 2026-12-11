import crypto from 'node:crypto';
import { handlePanelsApi } from './panelsApi';
import { bootstrapEmails } from './systemAuthz';
import { appendAdminAudit } from './adminAudit';
import { generateTotpSecret, otpauthUrl, verifyTotpCode } from './totp';
import { handleModelArtifactGet, handleModelCatalogGet } from './modelCatalog';
import { adminForbiddenBody, isAdmin, normalizeRole, type UserRole } from './adminRbac';
import { ingestAnalyticsBatch } from './analytics/ingest';
import { getTrafficSummary } from './analytics/report';

interface D1Result { readonly success: boolean; readonly meta?: { readonly changes?: number }; readonly results?: unknown[] }
interface D1Statement {
  bind(...values: unknown[]): D1Statement;
  run<T = unknown>(): Promise<D1Result & { readonly results?: T[] }>;
  first<T = unknown>(): Promise<T | null>;
  all<T = unknown>(): Promise<{ results: T[] }>;
}
interface D1Database {
  prepare(query: string): D1Statement;
  batch(statements: D1Statement[]): Promise<D1Result[]>;
}
interface RateLimitBinding { limit(options: { readonly key: string }): Promise<{ readonly success: boolean }> }
export interface Env {
  readonly DB: D1Database;
  readonly AUTH_RATE_LIMITER: RateLimitBinding;
  readonly USAGE_RATE_LIMITER: RateLimitBinding;
  readonly ERROR_RATE_LIMITER: RateLimitBinding;
  readonly LICENSE_RATE_LIMITER: RateLimitBinding;
  readonly ED25519_PRIVATE_KEY_PEM?: string;
  readonly ED25519_PUBLIC_KEY_PEM?: string;
  readonly ED25519_KEY_ID?: string;
  readonly ED25519_KEY_VERSION?: string;
  readonly ACCESS_TOKEN_TTL_SECONDS?: string;
  readonly JWT_ISSUER?: string;
  readonly JWT_AUDIENCE?: string;
  /** Comma-separated emails allowed to bootstrap SUPER_ADMIN on Staging. */
  readonly SYSTEM_ADMIN_BOOTSTRAP_EMAILS?: string;
  /** Worker environment: staging | production */
  readonly ENVIRONMENT?: string;
}
interface UserRow { readonly user_id: string; readonly email: string; readonly password_hash: string; readonly status: string }
interface JwtClaims {
  readonly sub: string;
  readonly email: string;
  readonly iat: number;
  readonly exp: number;
  readonly iss: string;
  readonly aud: string;
  readonly jti: string;
  readonly tokenVersion: number;
}
const DEFAULT_JWT_ISSUER = 'avapardaz-platform';
const DEFAULT_JWT_AUDIENCE = 'avapardaz-api';
/** Durable-enough Worker-local revocation mirror; also persisted to D1 when table exists. */
const revokedJtis = new Map<string, number>();
const MAX_BODY_BYTES = 8 * 1024;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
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
function resolveJwtIssAud(env: Env): { iss: string; aud: string } {
  const iss = (env.JWT_ISSUER ?? DEFAULT_JWT_ISSUER).trim();
  const aud = (env.JWT_AUDIENCE ?? DEFAULT_JWT_AUDIENCE).trim();
  if (!iss || !aud) throw new Error('JWT_ISS_AUD_REQUIRED');
  return { iss, aud };
}
function issueAccessToken(env: Env, identity: { sub: string; email: string; tokenVersion?: number }): string {
  const keys = signingKeys(env);
  const now = Math.floor(Date.now() / 1000);
  const { iss, aud } = resolveJwtIssAud(env);
  const header = Buffer.from(JSON.stringify({ alg: 'EdDSA', typ: 'JWT', kid: keys.keyId })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({
    ...identity,
    iss,
    aud,
    jti: crypto.randomUUID(),
    tokenVersion: identity.tokenVersion ?? 1,
    keyVersion: keys.keyVersion,
    iat: now,
    exp: now + parseTtl(env.ACCESS_TOKEN_TTL_SECONDS),
  })).toString('base64url');
  const input = `${header}.${payload}`;
  return `${input}.${crypto.sign(null, Buffer.from(input, 'utf8'), keys.privateKey).toString('base64url')}`;
}
/** Verifies the existing AudioCode EdDSA JWT shape and claims (iss/aud/jti required). */
export function verifyAccessToken(
  token: string,
  publicKeyPem: string,
  nowSeconds = Math.floor(Date.now() / 1000),
  expected?: { iss?: string; aud?: string },
) {
  if (typeof token !== 'string' || token.length > 8192) throw new Error('JWT_MALFORMED');
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((part) => !part)) throw new Error('JWT_MALFORMED');
  const [h, p, s] = parts;
  let header: { alg?: unknown; typ?: unknown };
  let claims: Partial<JwtClaims> & { nbf?: unknown };
  try {
    header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8')) as { alg?: unknown; typ?: unknown };
    claims = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) as Partial<JwtClaims> & { nbf?: unknown };
  } catch { throw new Error('JWT_MALFORMED'); }
  if (header.alg !== 'EdDSA' || header.typ !== 'JWT') throw new Error('JWT_UNSUPPORTED_ALG');
  if (!claims || typeof claims !== 'object' || Array.isArray(claims)) throw new Error('JWT_INVALID_CLAIMS');
  const key = crypto.createPublicKey(publicKeyPem);
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('JWT_PUBLIC_KEY_INVALID');
  const signature = Buffer.from(s, 'base64url');
  if (signature.length !== 64 || !crypto.verify(null, Buffer.from(`${h}.${p}`, 'utf8'), key, signature)) {
    throw new Error('JWT_INVALID_SIGNATURE');
  }
  const expectedIss = (expected?.iss ?? DEFAULT_JWT_ISSUER).trim();
  const expectedAud = (expected?.aud ?? DEFAULT_JWT_AUDIENCE).trim();
  if (typeof claims.iss !== 'string' || !claims.iss) throw new Error('JWT_MISSING_ISS');
  if (typeof claims.aud !== 'string' || !claims.aud) throw new Error('JWT_MISSING_AUD');
  if (claims.iss !== expectedIss) throw new Error('JWT_WRONG_ISS');
  if (claims.aud !== expectedAud) throw new Error('JWT_WRONG_AUD');
  if (typeof claims.jti !== 'string' || !claims.jti) throw new Error('JWT_INVALID_CLAIMS');
  if (typeof claims.tokenVersion !== 'number' || !Number.isSafeInteger(claims.tokenVersion)) {
    throw new Error('JWT_INVALID_CLAIMS');
  }
  if (typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 128 ||
      typeof claims.email !== 'string' || claims.email.length > 254 || !EMAIL_PATTERN.test(claims.email) ||
      typeof claims.iat !== 'number' || !Number.isSafeInteger(claims.iat) ||
      typeof claims.exp !== 'number' || !Number.isSafeInteger(claims.exp) || claims.exp <= claims.iat ||
      claims.iat > nowSeconds) {
    throw new Error('JWT_INVALID_CLAIMS');
  }
  if (claims.nbf !== undefined &&
      (typeof claims.nbf !== 'number' || !Number.isSafeInteger(claims.nbf))) {
    throw new Error('JWT_INVALID_CLAIMS');
  }
  if (typeof claims.nbf === 'number' && nowSeconds < claims.nbf) throw new Error('JWT_NOT_YET_VALID');
  if (nowSeconds >= claims.exp) throw new Error('JWT_EXPIRED');
  const revokedExp = revokedJtis.get(claims.jti);
  if (revokedExp !== undefined && nowSeconds < revokedExp) throw new Error('JWT_REVOKED');
  return {
    sub: claims.sub,
    email: claims.email,
    jti: claims.jti,
    tokenVersion: claims.tokenVersion,
    iss: claims.iss,
    aud: claims.aud,
  };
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
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_BODY_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const value: unknown = JSON.parse(raw);
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    try { await reader.cancel(); } catch { /* Stream already closed. */ }
    return null;
  }
}
type RateLimitDecision = 'allowed' | 'limited' | 'unavailable';
async function checkRateLimit(binding: RateLimitBinding | undefined, key: string): Promise<RateLimitDecision> {
  if (!binding) return 'unavailable';
  try {
    return (await binding.limit({ key })).success ? 'allowed' : 'limited';
  } catch {
    return 'unavailable';
  }
}
function rateLimitResponse(decision: RateLimitDecision): Response | null {
  if (decision === 'limited') return json({ error: 'RATE_LIMITED' }, 429);
  if (decision === 'unavailable') return json({ error: 'RATE_LIMIT_UNAVAILABLE' }, 503);
  return null;
}
type AuthPrincipal = {
  readonly sub: string;
  readonly email: string;
  readonly jti: string;
  readonly tokenVersion: number;
  readonly emailVerified: boolean;
  readonly mfaEnabled: boolean;
  /** Analytics/Admin simple role from users.role (never from JWT). */
  readonly role: UserRole;
};
type AuthResult = { readonly principal: AuthPrincipal } | { readonly response: Response };

/** Refuse cross-site state changes when Sec-Fetch-Site is present and not same-origin/none. */
function refuseCrossSiteMutation(request: Request): Response | null {
  if (request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS') return null;
  const site = request.headers.get('Sec-Fetch-Site');
  if (site !== null && site !== 'same-origin' && site !== 'none') {
    return json({ error: 'CROSS_SITE_MUTATION_REFUSED' }, 403);
  }
  return null;
}

/**
 * Load users.role when 0007+ is applied. Also elevates to ADMIN when an active
 * system_admin_memberships row exists (panels RBAC on main) so both gates work.
 */
async function resolveAnalyticsRole(env: Env, userId: string): Promise<UserRole> {
  let role: UserRole = 'USER';
  try {
    const withRole = await env.DB.prepare(
      'SELECT role FROM users WHERE user_id = ? LIMIT 1',
    )
      .bind(userId)
      .first<{ role?: string }>();
    role = normalizeRole(withRole?.role);
  } catch {
    role = 'USER';
  }
  if (role === 'ADMIN') return 'ADMIN';
  try {
    const membership = await env.DB.prepare(
      `SELECT membership_id FROM system_admin_memberships
       WHERE user_id = ? AND status = 'ACTIVE' LIMIT 1`,
    )
      .bind(userId)
      .first<{ membership_id: string }>();
    if (membership) return 'ADMIN';
  } catch {
    // Pre-0005 panels schema — ignore.
  }
  return role;
}

async function authenticateBearer(request: Request, env: Env): Promise<AuthResult> {
  const authorization = request.headers.get('authorization') ?? '';
  if (!authorization.startsWith('Bearer ')) return { response: json({ error: 'MISSING_BEARER_TOKEN' }, 401) };
  if (!env.ED25519_PUBLIC_KEY_PEM) return { response: json({ error: 'PLATFORM_SIGNING_NOT_CONFIGURED' }, 503) };
  let claims: { sub: string; email: string; jti: string; tokenVersion: number };
  try {
    const { iss, aud } = resolveJwtIssAud(env);
    claims = verifyAccessToken(authorization.slice(7).trim(), env.ED25519_PUBLIC_KEY_PEM, Math.floor(Date.now() / 1000), { iss, aud });
  } catch {
    return { response: json({ error: 'INVALID_BEARER_TOKEN' }, 401) };
  }
  try {
    const account = await env.DB.prepare(
      `SELECT user_id, status, token_version, email_verified, mfa_enabled
       FROM users WHERE user_id = ? LIMIT 1`,
    ).bind(claims.sub).first<{
      user_id: string;
      status: string;
      token_version: number;
      email_verified: number;
      mfa_enabled: number;
    }>();
    if (!account || account.status !== 'ACTIVE') {
      return { response: json({ error: 'ACCOUNT_INACTIVE' }, 401) };
    }
    if (Number(account.token_version ?? 1) !== claims.tokenVersion) {
      return { response: json({ error: 'TOKEN_VERSION_MISMATCH' }, 401) };
    }
    const nowIso = new Date().toISOString();
    const revoked = await env.DB.prepare(
      `SELECT jti FROM revoked_jtis WHERE jti = ? AND expires_at > ? LIMIT 1`,
    ).bind(claims.jti, nowIso).first<{ jti: string }>();
    if (revoked) return { response: json({ error: 'JWT_REVOKED' }, 401) };
    const role = await resolveAnalyticsRole(env, claims.sub);
    return {
      principal: {
        sub: claims.sub,
        email: claims.email,
        jti: claims.jti,
        tokenVersion: claims.tokenVersion,
        emailVerified: Number(account.email_verified) === 1,
        mfaEnabled: Number(account.mfa_enabled) === 1,
        role,
      },
    };
  } catch {
    return { response: json({ error: 'AUTHENTICATION_UNAVAILABLE' }, 503) };
  }
}

async function requireAdmin(request: Request, env: Env): Promise<AuthResult> {
  const auth = await authenticateBearer(request, env);
  if ('response' in auth) return auth;
  if (!isAdmin(auth.principal)) {
    return { response: json(adminForbiddenBody(), 403) };
  }
  return auth;
}
function clientIpKey(request: Request): string {
  return request.headers.get('CF-Connecting-IP') ?? 'unknown';
}
async function register(request: Request, env: Env): Promise<Response> {
  const rateError = rateLimitResponse(await checkRateLimit(env.AUTH_RATE_LIMITER, 'auth:register:' + clientIpKey(request)));
  if (rateError) return rateError;
  const body = await readJson(request);
  if (!body || !hasOnlyKeys(body, ['email', 'password'])) {
    return json({ error: 'INVALID_REGISTRATION_PAYLOAD' }, 400);
  }
  const emailRaw = body.email, password = body.password;
  const normalizedEmail = typeof emailRaw === 'string' ? emailRaw.trim() : '';
  if (!normalizedEmail || normalizedEmail.length > 254 || !EMAIL_PATTERN.test(normalizedEmail)) {
    return json({ error: 'INVALID_EMAIL', messageFa: 'نشانی ایمیل معتبر نیست.' }, 400);
  }
  if (typeof password !== 'string' || password.length < 10 || password.length > 1024) return json({ error: 'WEAK_PASSWORD', messageFa: 'رمز عبور باید بین ۱۰ تا ۱۰۲۴ کاراکتر باشد.' }, 400);
  try { signingKeys(env); parseTtl(env.ACCESS_TOKEN_TTL_SECONDS); }
  catch { return json({ error: 'PLATFORM_SIGNING_NOT_CONFIGURED' }, 503); }
  const email = normalizedEmail.toLowerCase();
  const userId = `usr_${crypto.randomUUID()}`;
  try {
    const result = await env.DB.prepare(
      `INSERT INTO users (user_id, email, password_hash, status, email_verified, token_version, mfa_enabled)
       VALUES (?, ?, ?, 'ACTIVE', 0, 1, 0)`,
    )
      .bind(userId, email, await hashPassword(password)).run();
    if (!result.success) throw new Error('D1_USER_INSERT_FAILED');
  } catch (error) {
    if (error instanceof Error && /UNIQUE constraint failed/i.test(error.message)) return json({ error: 'EMAIL_ALREADY_EXISTS', messageFa: 'این ایمیل قبلاً ثبت شده است.' }, 409);
    return json({ error: 'REGISTRATION_FAILED', messageFa: 'خطای داخلی هنگام ثبت حساب کاربری رخ داد.' }, 500);
  }
  const verifyToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = crypto.createHash('sha256').update(verifyToken).digest('hex');
  const expiresAt = new Date(Date.now() + 24 * 3600_000).toISOString();
  try {
    await env.DB.prepare(
      `INSERT INTO auth_lifecycle_tokens (token_hash, user_id, purpose, expires_at)
       VALUES (?, ?, 'EMAIL_VERIFY', ?)`,
    ).bind(tokenHash, userId, expiresAt).run();
  } catch {
    // Account exists; verification can be re-requested.
  }
  const payload: Record<string, unknown> = {
    userId,
    accessToken: issueAccessToken(env, { sub: userId, email, tokenVersion: 1 }),
    emailVerified: false,
  };
  // Staging-only: expose one-time verify token so ownership can be proven without email delivery.
  if ((env.ENVIRONMENT ?? '').toLowerCase() === 'staging') {
    payload.emailVerificationToken = verifyToken;
  }
  return json(payload, 201);
}
async function login(request: Request, env: Env): Promise<Response> {
  const rateError = rateLimitResponse(await checkRateLimit(env.AUTH_RATE_LIMITER, 'auth:login:' + clientIpKey(request)));
  if (rateError) return rateError;
  const body = await readJson(request);
  if (!body || !hasOnlyKeys(body, ['email', 'password']) ||
      typeof body.email !== 'string' || !body.email.trim() || body.email.trim().length > 254 ||
      !EMAIL_PATTERN.test(body.email.trim()) || typeof body.password !== 'string' ||
      body.password.length > 1024) {
    return json({ error: 'INVALID_CREDENTIALS_PAYLOAD' }, 400);
  }
  // Apply a second bucket keyed by a one-way email digest so distributed clients
  // cannot bypass the per-IP login throttle by rotating source addresses.
  const normalizedEmail = body.email.trim().toLowerCase();
  const emailRateKey = crypto.createHash('sha256').update(normalizedEmail, 'utf8').digest('hex');
  const accountRateError = rateLimitResponse(
    await checkRateLimit(env.AUTH_RATE_LIMITER, 'auth:login:email:' + emailRateKey),
  );
  if (accountRateError) return accountRateError;
  try { signingKeys(env); parseTtl(env.ACCESS_TOKEN_TTL_SECONDS); }
  catch { return json({ error: 'PLATFORM_SIGNING_NOT_CONFIGURED' }, 503); }
  let user: UserRow | null;
  try {
    user = await env.DB.prepare(
      `SELECT user_id, email, password_hash, status, token_version FROM users WHERE email = ? LIMIT 1`,
    )
      .bind(normalizedEmail).first<UserRow & { token_version?: number }>();
  } catch { return json({ error: 'LOGIN_FAILED' }, 500); }
  if (!user || user.status !== 'ACTIVE') return json({ error: 'INVALID_CREDENTIALS' }, 401);
  try { if (!await verifyPassword(body.password, user.password_hash)) return json({ error: 'INVALID_CREDENTIALS' }, 401); }
  catch { return json({ error: 'LOGIN_FAILED' }, 500); }
  const tokenVersion = Number((user as { token_version?: number }).token_version ?? 1);
  return json({
    userId: user.user_id,
    accessToken: issueAccessToken(env, { sub: user.user_id, email: user.email, tokenVersion }),
  });
}

async function verifyEmail(request: Request, env: Env): Promise<Response> {
  const body = await readJson(request);
  const token = typeof body?.token === 'string' ? body.token.trim() : '';
  if (!token) return json({ error: 'INVALID_VERIFICATION_TOKEN' }, 400);
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const nowIso = new Date().toISOString();
  try {
    const row = await env.DB.prepare(
      `SELECT token_hash, user_id, purpose, expires_at, consumed_at
       FROM auth_lifecycle_tokens WHERE token_hash = ? LIMIT 1`,
    ).bind(tokenHash).first<{
      token_hash: string;
      user_id: string;
      purpose: string;
      expires_at: string;
      consumed_at: string | null;
    }>();
    if (!row || row.purpose !== 'EMAIL_VERIFY' || row.consumed_at || row.expires_at <= nowIso) {
      return json({ error: 'INVALID_VERIFICATION_TOKEN' }, 400);
    }
    const consume = await env.DB.prepare(
      `UPDATE auth_lifecycle_tokens SET consumed_at = ? WHERE token_hash = ? AND consumed_at IS NULL`,
    ).bind(nowIso, tokenHash).run();
    if (!consume.success || (consume.meta?.changes ?? 0) < 1) {
      return json({ error: 'INVALID_VERIFICATION_TOKEN' }, 400);
    }
    await env.DB.prepare(
      `UPDATE users SET email_verified = 1, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?`,
    ).bind(row.user_id).run();
    return json({ verified: true, userId: row.user_id });
  } catch {
    return json({ error: 'VERIFICATION_FAILED' }, 503);
  }
}

async function requestEmailVerification(
  env: Env,
  principal: AuthPrincipal,
): Promise<Response> {
  if (principal.emailVerified) return json({ alreadyVerified: true });
  const verifyToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = crypto.createHash('sha256').update(verifyToken).digest('hex');
  const expiresAt = new Date(Date.now() + 24 * 3600_000).toISOString();
  try {
    await env.DB.prepare(
      `INSERT INTO auth_lifecycle_tokens (token_hash, user_id, purpose, expires_at)
       VALUES (?, ?, 'EMAIL_VERIFY', ?)`,
    ).bind(tokenHash, principal.sub, expiresAt).run();
  } catch {
    return json({ error: 'VERIFICATION_REQUEST_FAILED' }, 503);
  }
  const payload: Record<string, unknown> = { requested: true };
  if ((env.ENVIRONMENT ?? '').toLowerCase() === 'staging') {
    payload.emailVerificationToken = verifyToken;
  }
  return json(payload);
}

async function claimAdminBootstrap(
  request: Request,
  env: Env,
  principal: AuthPrincipal,
): Promise<Response> {
  if ((env.ENVIRONMENT ?? '').toLowerCase() !== 'staging') {
    return json({ error: 'BOOTSTRAP_ENVIRONMENT_FORBIDDEN' }, 403);
  }
  if (!principal.emailVerified) {
    return json({ error: 'EMAIL_VERIFICATION_REQUIRED' }, 403);
  }
  const allow = bootstrapEmails(env.SYSTEM_ADMIN_BOOTSTRAP_EMAILS);
  if (!allow.has(principal.email.trim().toLowerCase())) {
    return json({ error: 'BOOTSTRAP_EMAIL_NOT_ALLOWLISTED' }, 403);
  }
  const body = await readJson(request);
  const nonce = typeof body?.nonce === 'string' ? body.nonce.trim() : '';
  if (!nonce || nonce.length < 16) return json({ error: 'INVALID_BOOTSTRAP_NONCE' }, 400);
  const nonceHash = crypto.createHash('sha256').update(nonce).digest('hex');
  const existing = await env.DB.prepare(
    `SELECT membership_id FROM system_admin_memberships
     WHERE user_id = ? AND role = 'SUPER_ADMIN' AND status = 'ACTIVE' LIMIT 1`,
  ).bind(principal.sub).first<{ membership_id: string }>();
  if (existing) {
    return json({ alreadyMember: true, membershipId: existing.membership_id });
  }
  const priorBootstrap = await env.DB.prepare(
    `SELECT grant_id FROM admin_bootstrap_grants WHERE user_id = ? OR nonce_hash = ? LIMIT 1`,
  ).bind(principal.sub, nonceHash).first<{ grant_id: string }>();
  if (priorBootstrap) return json({ error: 'BOOTSTRAP_ALREADY_CONSUMED' }, 409);

  const membershipId = `sam_${crypto.randomUUID()}`;
  const grantId = `abg_${crypto.randomUUID()}`;
  const requestId = request.headers.get('x-request-id') ?? `req_${crypto.randomUUID()}`;
  try {
    const insertMembership = env.DB.prepare(
      `INSERT INTO system_admin_memberships
        (membership_id, user_id, role, capabilities_json, scope, status, granted_by)
       VALUES (?, ?, 'SUPER_ADMIN', '[]', 'STAGING', 'ACTIVE', ?)`,
    ).bind(membershipId, principal.sub, principal.sub);
    const insertGrant = env.DB.prepare(
      `INSERT INTO admin_bootstrap_grants (grant_id, user_id, email, nonce_hash, status)
       VALUES (?, ?, ?, ?, 'CONSUMED')`,
    ).bind(grantId, principal.sub, principal.email.toLowerCase(), nonceHash);
    if (typeof env.DB.batch === 'function') {
      await env.DB.batch([insertMembership, insertGrant]);
    } else {
      const m = await insertMembership.run();
      if (!m.success) throw new Error('MEMBERSHIP_INSERT_FAILED');
      const g = await insertGrant.run();
      if (!g.success) throw new Error('BOOTSTRAP_GRANT_INSERT_FAILED');
    }
  } catch (error) {
    if (error instanceof Error && /UNIQUE/i.test(error.message)) {
      return json({ error: 'BOOTSTRAP_ALREADY_CONSUMED' }, 409);
    }
    return json({ error: 'BOOTSTRAP_FAILED' }, 503);
  }
  const audit = await appendAdminAudit(env.DB, {
    actorId: principal.sub,
    actorRole: 'SUPER_ADMIN',
    capability: 'system_admin.grants.request',
    targetType: 'system_admin_membership',
    targetId: membershipId,
    action: 'BOOTSTRAP',
    outcome: 'SUCCESS',
    requestId,
    safeMetadata: { scope: 'STAGING', grantId },
  });
  if ('error' in audit) {
    return json({ error: 'AUDIT_WRITE_FAILED', membershipId }, 503);
  }
  return json({ bootstrapped: true, membershipId, scope: 'STAGING' }, 201);
}

async function mfaEnrollStart(env: Env, principal: AuthPrincipal): Promise<Response> {
  if (principal.mfaEnabled) return json({ error: 'MFA_ALREADY_ENABLED' }, 409);
  const secret = generateTotpSecret();
  try {
    await env.DB.prepare(
      `INSERT INTO user_mfa_secrets (user_id, secret_base32) VALUES (?, ?)
       ON CONFLICT(user_id) DO UPDATE SET secret_base32 = excluded.secret_base32, enrolled_at = CURRENT_TIMESTAMP, last_used_at = NULL`,
    ).bind(principal.sub, secret).run();
  } catch {
    return json({ error: 'MFA_ENROLL_FAILED' }, 503);
  }
  return json({
    secret,
    otpauthUrl: otpauthUrl(principal.email, secret),
    pending: true,
  });
}

async function mfaEnrollConfirm(
  request: Request,
  env: Env,
  principal: AuthPrincipal,
): Promise<Response> {
  const body = await readJson(request);
  const code = typeof body?.code === 'string' ? body.code.trim() : '';
  if (!/^\d{6}$/.test(code)) return json({ error: 'INVALID_MFA_CODE' }, 400);
  const row = await env.DB.prepare(
    `SELECT secret_base32 FROM user_mfa_secrets WHERE user_id = ? LIMIT 1`,
  ).bind(principal.sub).first<{ secret_base32: string }>();
  if (!row) return json({ error: 'MFA_NOT_STARTED' }, 400);
  if (!verifyTotpCode(row.secret_base32, code)) return json({ error: 'INVALID_MFA_CODE' }, 401);
  try {
    await env.DB.prepare(
      `UPDATE users SET mfa_enabled = 1, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?`,
    ).bind(principal.sub).run();
    await env.DB.prepare(
      `UPDATE user_mfa_secrets SET last_used_at = CURRENT_TIMESTAMP WHERE user_id = ?`,
    ).bind(principal.sub).run();
  } catch {
    return json({ error: 'MFA_ENROLL_FAILED' }, 503);
  }
  return json({ mfaEnabled: true });
}

async function mfaStepUp(
  request: Request,
  env: Env,
  principal: AuthPrincipal,
): Promise<Response> {
  if (!principal.mfaEnabled) return json({ error: 'MFA_REQUIRED' }, 403);
  const body = await readJson(request);
  const code = typeof body?.code === 'string' ? body.code.trim() : '';
  if (!/^\d{6}$/.test(code)) return json({ error: 'INVALID_MFA_CODE' }, 400);
  const row = await env.DB.prepare(
    `SELECT secret_base32 FROM user_mfa_secrets WHERE user_id = ? LIMIT 1`,
  ).bind(principal.sub).first<{ secret_base32: string }>();
  if (!row) return json({ error: 'MFA_NOT_CONFIGURED' }, 503);
  if (!verifyTotpCode(row.secret_base32, code)) return json({ error: 'INVALID_MFA_CODE' }, 401);
  const stepUpToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = crypto.createHash('sha256').update(stepUpToken).digest('hex');
  const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();
  try {
    await env.DB.prepare(
      `INSERT INTO auth_lifecycle_tokens (token_hash, user_id, purpose, expires_at)
       VALUES (?, ?, 'MFA_STEP_UP', ?)`,
    ).bind(tokenHash, principal.sub, expiresAt).run();
    await env.DB.prepare(
      `UPDATE user_mfa_secrets SET last_used_at = CURRENT_TIMESTAMP WHERE user_id = ?`,
    ).bind(principal.sub).run();
  } catch {
    return json({ error: 'MFA_STEP_UP_FAILED' }, 503);
  }
  return json({ stepUpToken, expiresAt });
}

const USAGE_EVENT_TYPES = new Set([
  'APP_LAUNCH',
  'TRANSCRIPTION_COMPLETED',
  'EDIT_COMPLETED',
  'RENDER_COMPLETED',
  'EXPORT_COMPLETED',
]);
const SEVERITIES = new Set(['INFO', 'WARNING', 'ERROR', 'FATAL']);
const APP_VERSION_PATTERN = /^[A-Za-z0-9.+_-]{1,64}$/;
const PLATFORM_PATTERN = /^[A-Za-z0-9_.-]{1,32}$/;
const ERROR_CODE_PATTERN = /^[A-Z0-9_.:-]{1,96}$/;
const COMPONENT_PATTERN = /^[A-Za-z0-9_.-]{1,64}$/;
const IDEMPOTENCY_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;
function hasOnlyKeys(body: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(body).every((key) => allowed.includes(key));
}
async function recordUsageEvent(request: Request, env: Env, userId: string): Promise<Response> {
  const body = await readJson(request);
  if (!body || !hasOnlyKeys(body, ['eventType', 'idempotencyKey', 'quantity', 'durationMs', 'appVersion', 'platform'])) {
    return json({ error: 'INVALID_USAGE_EVENT' }, 400);
  }
  if (typeof body.eventType !== 'string' || !USAGE_EVENT_TYPES.has(body.eventType)) {
    return json({ error: 'INVALID_USAGE_EVENT_TYPE' }, 400);
  }
  if (typeof body.idempotencyKey !== 'string' || !IDEMPOTENCY_PATTERN.test(body.idempotencyKey)) {
    return json({ error: 'INVALID_IDEMPOTENCY_KEY' }, 400);
  }
  const quantity = body.quantity === undefined ? 1 : body.quantity;
  if (typeof quantity !== 'number' || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1000) {
    return json({ error: 'INVALID_USAGE_QUANTITY' }, 400);
  }
  const durationMs = body.durationMs === undefined || body.durationMs === null ? null : body.durationMs;
  if (durationMs !== null && (typeof durationMs !== 'number' || !Number.isSafeInteger(durationMs) || durationMs < 0 || durationMs > 604_800_000)) {
    return json({ error: 'INVALID_USAGE_DURATION' }, 400);
  }
  if (typeof body.appVersion !== 'string' || !APP_VERSION_PATTERN.test(body.appVersion) ||
      typeof body.platform !== 'string' || !PLATFORM_PATTERN.test(body.platform)) {
    return json({ error: 'INVALID_CLIENT_VERSION_OR_PLATFORM' }, 400);
  }
  const eventId = crypto.randomUUID();
  try {
    const results = await env.DB.batch([
      env.DB.prepare(`
        INSERT INTO usage_events (
          event_id, user_id, idempotency_key, event_type, quantity, duration_ms, app_version, platform
        )
        SELECT ?, u.user_id, ?, ?, ?, ?, ?, ?
        FROM users u
        WHERE u.user_id = ? AND u.status = 'ACTIVE'
        ON CONFLICT(user_id, idempotency_key) DO NOTHING
      `).bind(eventId, body.idempotencyKey, body.eventType, quantity, durationMs, body.appVersion, body.platform, userId),
      env.DB.prepare(`
        SELECT event_id AS eventId, event_type AS eventType, quantity,
               duration_ms AS durationMs, app_version AS appVersion, platform
        FROM usage_events
        WHERE user_id = ? AND idempotency_key = ?
        LIMIT 1
      `).bind(userId, body.idempotencyKey),
    ]);
    if (results.some((result) => !result.success)) throw new Error('D1_USAGE_EVENT_BATCH_FAILED');
    const existing = results[1]?.results?.[0] as {
      eventId: string; eventType: string; quantity: number;
      durationMs: number | null; appVersion: string; platform: string;
    } | undefined;
    if (!existing) return json({ error: 'ACCOUNT_NOT_ACTIVE' }, 403);
    if (existing.eventType !== body.eventType || existing.quantity !== quantity ||
        existing.durationMs !== durationMs || existing.appVersion !== body.appVersion ||
        existing.platform !== body.platform) {
      return json({ error: 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_EVENT' }, 409);
    }
    const created = (results[0]?.meta?.changes ?? 0) === 1;
    return json({ eventId: existing.eventId, accepted: true, duplicate: !created }, created ? 201 : 200);
  } catch {
    return json({ error: 'USAGE_EVENT_RECORDING_FAILED' }, 500);
  }
}
async function recordSanitizedError(request: Request, env: Env, userId: string): Promise<Response> {
  const body = await readJson(request);
  if (!body || !hasOnlyKeys(body, ['errorCode', 'component', 'severity', 'appVersion', 'platform'])) {
    return json({ error: 'INVALID_ERROR_REPORT' }, 400);
  }
  if (typeof body.errorCode !== 'string' || !ERROR_CODE_PATTERN.test(body.errorCode) ||
      typeof body.component !== 'string' || !COMPONENT_PATTERN.test(body.component) ||
      typeof body.severity !== 'string' || !SEVERITIES.has(body.severity) ||
      typeof body.appVersion !== 'string' || !APP_VERSION_PATTERN.test(body.appVersion) ||
      typeof body.platform !== 'string' || !PLATFORM_PATTERN.test(body.platform)) {
    return json({ error: 'INVALID_ERROR_REPORT_FIELDS' }, 400);
  }
  const reportId = crypto.randomUUID();
  const fingerprint = crypto.createHash('sha256')
    .update(`${body.component.toLowerCase()}:${body.errorCode}`, 'utf8')
    .digest('hex');
  // Never persist caller-provided messages, stack traces, file paths or project content.
  const sanitizedMessage = `${body.component} reported ${body.errorCode}`;
  try {
    const result = await env.DB.prepare(`
      INSERT INTO error_reports (
        report_id, user_id, error_code, component, severity,
        app_version, platform, sanitized_message, fingerprint
      )
      SELECT ?, u.user_id, ?, ?, ?, ?, ?, ?, ?
      FROM users u
      WHERE u.user_id = ? AND u.status = 'ACTIVE'
    `).bind(
      reportId, body.errorCode, body.component, body.severity,
      body.appVersion, body.platform, sanitizedMessage, fingerprint, userId,
    ).run();
    if (!result.success) throw new Error('D1_ERROR_REPORT_INSERT_FAILED');
    if ((result.meta?.changes ?? 0) !== 1) return json({ error: 'ACCOUNT_NOT_ACTIVE' }, 403);
    return json({ reportId, accepted: true }, 201);
  } catch {
    return json({ error: 'ERROR_REPORT_RECORDING_FAILED' }, 500);
  }
}

interface D1LeaseRow {
  readonly licenseId: string;
  readonly userId: string;
  readonly planTier: string;
  readonly expiresAt: string;
  readonly deviceFingerprintHash: string;
}
interface OfflineLicensePayload {
  readonly licenseId: string;
  readonly userId: string;
  readonly planTier: 'FREE_TRIAL' | 'PRO_MONTHLY' | 'PRO_ANNUAL' | 'STUDIO_ENTERPRISE';
  readonly issuedAtUnixSec: number;
  readonly offlineGraceExpiresAtUnixSec: number;
  readonly subscriptionExpiresAtUnixSec: number;
  readonly allowedModelTiers: readonly ('GROUP_A' | 'GROUP_B')[];
  readonly displayName: string;
  readonly plan: 'FREE' | 'PRO' | 'ENTERPRISE';
  readonly issuedAtMs: number;
  readonly offlineGraceExpiresAtMs: number;
  readonly deviceFingerprint: string;
}
function normalizeDeviceFingerprint(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/i.test(value)) throw new Error('INVALID_DEVICE_FINGERPRINT');
  return value.toLowerCase();
}
function legacyPlan(planTier: OfflineLicensePayload['planTier']): OfflineLicensePayload['plan'] {
  if (planTier === 'FREE_TRIAL') return 'FREE';
  if (planTier === 'STUDIO_ENTERPRISE') return 'ENTERPRISE';
  return 'PRO';
}
async function issueOfflineLicenseLease(
  request: Request,
  env: Env,
  userId: string,
): Promise<Response> {
  const body = await readJson(request);
  if (!body || !hasOnlyKeys(body, ['userId', 'deviceFingerprintHash', 'deviceFingerprint', 'displayName'])) {
    return json({ error: 'INVALID_LICENSE_REQUEST' }, 400);
  }
  if (body.displayName !== undefined &&
      (typeof body.displayName !== 'string' || body.displayName.trim().length > 128)) {
    return json({ error: 'INVALID_DISPLAY_NAME' }, 400);
  }
  if (body.userId !== undefined && body.userId !== userId) {
    return json({ error: 'FORBIDDEN_USER_IDOR_MISMATCH' }, 403);
  }
  let fingerprint: string;
  try { fingerprint = normalizeDeviceFingerprint(body.deviceFingerprintHash); }
  catch { return json({ error: 'INVALID_DEVICE_FINGERPRINT' }, 400); }
  let legacyFingerprint: string | null = null;
  if (body.deviceFingerprint !== undefined) {
    if (typeof body.deviceFingerprint !== 'string' || !body.deviceFingerprint.trim() || body.deviceFingerprint.trim().length > 512) {
      return json({ error: 'INVALID_DEVICE_FINGERPRINT' }, 400);
    }
    legacyFingerprint = body.deviceFingerprint.trim();
    const digest = crypto.createHash('sha256').update(legacyFingerprint, 'utf8').digest('hex');
    const expected = Buffer.from(fingerprint, 'utf8');
    const actual = Buffer.from(digest, 'utf8');
    if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
      return json({ error: 'DEVICE_FINGERPRINT_HASH_MISMATCH' }, 403);
    }
  }
  let keys: ReturnType<typeof signingKeys>;
  try { keys = signingKeys(env); }
  catch { return json({ error: 'PLATFORM_SIGNING_NOT_CONFIGURED' }, 503); }

  const now = new Date();
  const nowIso = now.toISOString();
  const nowSec = Math.floor(now.getTime() / 1000);
  const leaseId = crypto.randomUUID();
  try {
    // The seat eviction, seat upsert and lease insert are one D1 transaction.
    // D1 batch executes sequentially and rolls the entire batch back on failure.
    const results = await env.DB.batch([
      env.DB.prepare(`
        UPDATE offline_license_leases
        SET revoked_at = ?
        WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?
          AND lower(device_fingerprint_hash) IN (
            SELECT lower(l.device_fingerprint_hash)
            FROM offline_license_leases l
            WHERE l.user_id = ? AND l.revoked_at IS NULL AND l.expires_at > ?
            GROUP BY lower(l.device_fingerprint_hash)
            HAVING lower(l.device_fingerprint_hash) <> ?
            ORDER BY MIN(l.issued_at) ASC, lower(l.device_fingerprint_hash) ASC
            LIMIT COALESCE((
              SELECT MAX(
                0,
                COUNT(DISTINCT lower(active.device_fingerprint_hash)) -
                CASE s.plan_tier
                  WHEN 'FREE_TRIAL' THEN 1
                  WHEN 'PRO_MONTHLY' THEN 2
                  WHEN 'PRO_ANNUAL' THEN 3
                  WHEN 'STUDIO_ENTERPRISE' THEN 10
                END +
                CASE WHEN EXISTS (
                  SELECT 1 FROM offline_license_leases known
                  WHERE known.user_id = s.user_id
                    AND known.revoked_at IS NULL
                    AND known.expires_at > ?
                    AND lower(known.device_fingerprint_hash) = ?
                ) THEN 0 ELSE 1 END
              )
              FROM subscriptions s
              JOIN users u ON u.user_id = s.user_id
              LEFT JOIN offline_license_leases active
                ON active.user_id = s.user_id
               AND active.revoked_at IS NULL
               AND active.expires_at > ?
              WHERE s.user_id = ? AND u.status = 'ACTIVE'
                AND s.status = 'ACTIVE'
                AND s.plan_tier IN ('FREE_TRIAL', 'PRO_MONTHLY', 'PRO_ANNUAL', 'STUDIO_ENTERPRISE')
                AND s.current_period_end > ?
              GROUP BY s.subscription_id
              ORDER BY s.current_period_end DESC
              LIMIT 1
            ), 0)
          )
      `).bind(nowIso, userId, nowIso, userId, nowIso, fingerprint, nowIso, fingerprint, nowIso, userId, nowIso),
      env.DB.prepare(`
        UPDATE device_seats
        SET revoked_at = ?
        WHERE user_id = ? AND revoked_at IS NULL
          AND lower(device_fingerprint_hash) IN (
            SELECT lower(device_fingerprint_hash)
            FROM offline_license_leases
            WHERE user_id = ? AND revoked_at = ? AND expires_at > ?
          )
          AND NOT EXISTS (
            SELECT 1 FROM offline_license_leases active
            WHERE active.user_id = device_seats.user_id
              AND lower(active.device_fingerprint_hash) = lower(device_seats.device_fingerprint_hash)
              AND active.revoked_at IS NULL AND active.expires_at > ?
          )
      `).bind(nowIso, userId, userId, nowIso, nowIso, nowIso),
      env.DB.prepare(`
        INSERT INTO device_seats (
          user_id, device_fingerprint_hash, created_at, last_seen_at, revoked_at
        )
        SELECT u.user_id, ?, ?, ?, NULL
        FROM users u
        WHERE u.user_id = ? AND u.status = 'ACTIVE'
          AND EXISTS (
            SELECT 1 FROM subscriptions s
            WHERE s.user_id = u.user_id AND s.status = 'ACTIVE'
              AND s.plan_tier IN ('FREE_TRIAL', 'PRO_MONTHLY', 'PRO_ANNUAL', 'STUDIO_ENTERPRISE')
              AND s.current_period_end > ?
          )
        ON CONFLICT(user_id, device_fingerprint_hash) DO UPDATE SET
          last_seen_at = excluded.last_seen_at,
          revoked_at = NULL
      `).bind(fingerprint, nowIso, nowIso, userId, nowIso),
      env.DB.prepare(`
        INSERT INTO offline_license_leases (
          lease_id, user_id, subscription_id, device_fingerprint_hash,
          signing_key_id, issued_at, expires_at, revoked_at
        )
        SELECT ?, u.user_id, s.subscription_id, ?, ?, ?, s.current_period_end, NULL
        FROM users u
        JOIN subscriptions s ON s.user_id = u.user_id
        WHERE u.user_id = ? AND u.status = 'ACTIVE'
          AND s.status = 'ACTIVE'
          AND s.plan_tier IN ('FREE_TRIAL', 'PRO_MONTHLY', 'PRO_ANNUAL', 'STUDIO_ENTERPRISE')
          AND s.current_period_end > ?
        ORDER BY s.current_period_end DESC
        LIMIT 1
      `).bind(leaseId, fingerprint, keys.keyId, nowIso, userId, nowIso),
      env.DB.prepare(`
        SELECT l.lease_id AS licenseId, l.user_id AS userId,
               s.plan_tier AS planTier, l.expires_at AS expiresAt,
               l.device_fingerprint_hash AS deviceFingerprintHash
        FROM offline_license_leases l
        JOIN subscriptions s ON s.subscription_id = l.subscription_id
        WHERE l.lease_id = ? AND l.user_id = ? AND l.revoked_at IS NULL
        LIMIT 1
      `).bind(leaseId, userId),
    ]);
    if (results.some((result) => !result.success)) throw new Error('D1_LICENSE_BATCH_FAILED');
    const lease = results[4]?.results?.[0] as D1LeaseRow | undefined;
    if (!lease) return json({ error: 'NO_ACTIVE_SUBSCRIPTION' }, 403);
    if (!['FREE_TRIAL', 'PRO_MONTHLY', 'PRO_ANNUAL', 'STUDIO_ENTERPRISE'].includes(lease.planTier)) {
      throw new Error('UNSUPPORTED_SUBSCRIPTION_PLAN');
    }
    const expiryMs = Date.parse(lease.expiresAt);
    if (!Number.isFinite(expiryMs) || expiryMs <= now.getTime()) throw new Error('INVALID_SUBSCRIPTION_EXPIRY');
    const planTier = lease.planTier as OfflineLicensePayload['planTier'];
    const plan = legacyPlan(planTier);
    const issuedAtMs = Date.now();
    const expirySec = expiryMs / 1000;
    const payload: OfflineLicensePayload = {
      licenseId: lease.licenseId,
      userId: lease.userId,
      planTier,
      issuedAtUnixSec: nowSec,
      offlineGraceExpiresAtUnixSec: expirySec,
      subscriptionExpiresAtUnixSec: expirySec,
      allowedModelTiers: plan === 'FREE' ? ['GROUP_A'] : ['GROUP_A', 'GROUP_B'],
      displayName: typeof body.displayName === 'string' && body.displayName.trim()
        ? body.displayName.trim().slice(0, 128)
        : userId,
      plan,
      issuedAtMs,
      offlineGraceExpiresAtMs: expiryMs,
      deviceFingerprint: legacyFingerprint ?? fingerprint,
    };
    const payloadBase64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
    const signature = crypto.sign(null, Buffer.from(payloadBase64, 'utf8'), keys.privateKey);
    return json({
      payload,
      payloadCanonicalBase64: payloadBase64,
      ed25519SignatureHex: signature.toString('hex'),
      keyId: keys.keyId,
      payloadBase64,
      signatureBase64: signature.toString('base64'),
      algorithm: 'Ed25519',
      keyVersion: keys.keyVersion,
      decodedPreview: payload,
    });
  } catch {
    return json({ error: 'LICENSE_ISSUANCE_FAILED' }, 500);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const crossSite = refuseCrossSiteMutation(request);
    if (crossSite) return crossSite;
    const path = normalizePath(new URL(request.url).pathname);
    if (request.method === 'GET' && path === '/healthz') {
      try {
        const readiness = await env.DB.prepare('SELECT 1 AS ready').first<{ ready: number }>();
        if (readiness?.ready !== 1) throw new Error('D1_READINESS_QUERY_FAILED');
        return json({
          contractVersion: 'aud13-health-v1',
          topology: 'cloudflare-backend',
          probe: 'readiness',
          service: 'audiocode-backend',
          status: 'ok',
          readinessStatus: 'HEALTHY',
          httpStatus: 200,
          database: 'connected',
        });
      } catch {
        return json(
          {
            contractVersion: 'aud13-health-v1',
            topology: 'cloudflare-backend',
            probe: 'dependency',
            service: 'audiocode-backend',
            status: 'degraded',
            readinessStatus: 'UNAVAILABLE',
            httpStatus: 503,
            database: 'unavailable',
          },
          503,
        );
      }
    }
    if (request.method === 'GET' && path === '/api/v1/crypto/public-key') {
      try {
        const keys = signingKeys(env);
        return json({ publicKeySpkiBase64: keys.publicKeySpkiBase64, algorithm: 'Ed25519', keyVersion: keys.keyVersion, keyId: keys.keyId });
      } catch { return json({ error: 'PLATFORM_SIGNING_NOT_CONFIGURED' }, 503); }
    }

    if (request.method === 'GET' || request.method === 'HEAD') {
      const catalogResponse = handleModelCatalogGet(path);
      if (catalogResponse) return catalogResponse;
      if (path.startsWith('/api/v1/model-artifacts/')) {
        const artifactResponse = await handleModelArtifactGet(request, path);
        if (artifactResponse) return artifactResponse;
      }
    }

    if (request.method === 'POST' && path === '/api/v1/usage/events') {
      const auth = await authenticateBearer(request, env);
      if ('response' in auth) return auth.response;
      const rateError = rateLimitResponse(await checkRateLimit(env.USAGE_RATE_LIMITER, 'usage-events:' + auth.principal.sub));
      if (rateError) return rateError;
      return recordUsageEvent(request, env, auth.principal.sub);
    }
    if (request.method === 'POST' && path === '/api/v1/errors/report') {
      const auth = await authenticateBearer(request, env);
      if ('response' in auth) return auth.response;
      const rateError = rateLimitResponse(await checkRateLimit(env.ERROR_RATE_LIMITER, 'error-report:' + auth.principal.sub));
      if (rateError) return rateError;
      return recordSanitizedError(request, env, auth.principal.sub);
    }
    if (request.method === 'POST' && path === '/api/v1/license/lease') {
      const auth = await authenticateBearer(request, env);
      if ('response' in auth) return auth.response;
      const rateError = rateLimitResponse(await checkRateLimit(env.LICENSE_RATE_LIMITER, 'license-lease:' + auth.principal.sub));
      if (rateError) return rateError;
      return issueOfflineLicenseLease(request, env, auth.principal.sub);
    }
    if (request.method === 'GET' && path === '/api/v1/auth/me') {
      const auth = await authenticateBearer(request, env);
      if ('response' in auth) return auth.response;
      return json({
        userId: auth.principal.sub,
        email: auth.principal.email,
        status: 'ACTIVE',
        role: auth.principal.role,
      });
    }
    if (request.method === 'POST' && path === '/api/v1/auth/logout') {
      const auth = await authenticateBearer(request, env);
      if ('response' in auth) return auth.response;
      const exp = Math.floor(Date.now() / 1000) + 86_400;
      const expiresAt = new Date(exp * 1000).toISOString();
      try {
        const result = await env.DB.prepare(
          `INSERT INTO revoked_jtis (jti, user_id, expires_at) VALUES (?, ?, ?)
           ON CONFLICT(jti) DO NOTHING`,
        ).bind(auth.principal.jti, auth.principal.sub, expiresAt).run();
        if (!result.success) {
          return json({ error: 'LOGOUT_REVOKE_FAILED', revoked: false }, 503);
        }
      } catch {
        return json({ error: 'LOGOUT_REVOKE_FAILED', revoked: false }, 503);
      }
      revokedJtis.set(auth.principal.jti, exp);
      return json({ revoked: true, jti: auth.principal.jti });
    }
    // Product analytics ingest (observational). Optional bearer attaches actor_user_id.
    // Failure-isolated from register/login/usage — separate route and try/catch.
    if (request.method === 'POST' && path === '/api/v1/analytics/events') {
      let actorUserId: string | null = null;
      const authorization = request.headers.get('authorization');
      if (authorization) {
        const auth = await authenticateBearer(request, env);
        if ('response' in auth) return auth.response;
        actorUserId = auth.principal.sub;
      }
      const body = await readJson(request);
      try {
        const result = await ingestAnalyticsBatch(env.DB, body, {
          actorUserId,
          country: (request.headers.get('CF-IPCountry') ?? '').slice(0, 8) || null,
          refererHeader: request.headers.get('Referer'),
        });
        return json({ ...result, accepted: true }, 202);
      } catch {
        return json({ error: 'ANALYTICS_INGEST_UNAVAILABLE', accepted: false }, 503);
      }
    }
    // Admin traffic summary — backend RBAC only (AP-D2).
    if (request.method === 'GET' && path === '/api/v1/admin/analytics/traffic') {
      const auth = await requireAdmin(request, env);
      if ('response' in auth) return auth.response;
      const url = new URL(request.url);
      try {
        const summary = await getTrafficSummary(env.DB, {
          from: url.searchParams.get('from'),
          to: url.searchParams.get('to'),
        });
        return json({ contractVersion: 'analytics-traffic-v1', ...summary });
      } catch {
        return json({ error: 'ANALYTICS_REPORT_UNAVAILABLE' }, 503);
      }
    }
    if (request.method === 'POST' && path === '/api/v1/auth/register') return register(request, env);
    if (request.method === 'POST' && path === '/api/v1/auth/login') return login(request, env);
    if (request.method === 'POST' && path === '/api/v1/auth/email/verify') {
      return verifyEmail(request, env);
    }
    if (request.method === 'POST' && path === '/api/v1/auth/email/request-verification') {
      const auth = await authenticateBearer(request, env);
      if ('response' in auth) return auth.response;
      return requestEmailVerification(env, auth.principal);
    }
    if (request.method === 'POST' && path === '/api/v1/auth/admin/bootstrap') {
      const auth = await authenticateBearer(request, env);
      if ('response' in auth) return auth.response;
      return claimAdminBootstrap(request, env, auth.principal);
    }
    if (request.method === 'POST' && path === '/api/v1/auth/mfa/enroll/start') {
      const auth = await authenticateBearer(request, env);
      if ('response' in auth) return auth.response;
      return mfaEnrollStart(env, auth.principal);
    }
    if (request.method === 'POST' && path === '/api/v1/auth/mfa/enroll/confirm') {
      const auth = await authenticateBearer(request, env);
      if ('response' in auth) return auth.response;
      return mfaEnrollConfirm(request, env, auth.principal);
    }
    if (request.method === 'POST' && path === '/api/v1/auth/mfa/step-up') {
      const auth = await authenticateBearer(request, env);
      if ('response' in auth) return auth.response;
      return mfaStepUp(request, env, auth.principal);
    }

    if (path.startsWith('/api/v1/account') || path.startsWith('/api/v1/admin')) {
      const auth = await authenticateBearer(request, env);
      if ('response' in auth) return auth.response;
      const panelsResponse = await handlePanelsApi(request, env, auth.principal, path);
      if (panelsResponse) return panelsResponse;
    }

    return json({ error: 'NOT_FOUND' }, 404);
  },
};
