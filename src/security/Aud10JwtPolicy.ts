/**
 * AC-10-007 — JWT iss/aud required + jti revocation helpers (shared policy).
 */
import crypto from 'node:crypto';

export interface JwtIssAudConfig {
  readonly issuer: string;
  readonly audience: string;
  readonly approvedKeyVersions?: readonly number[];
}

export interface IssuedJwtClaims {
  readonly sub: string;
  readonly email: string;
  readonly iss: string;
  readonly aud: string;
  readonly jti: string;
  readonly iat: number;
  readonly exp: number;
  readonly nbf?: number;
  readonly tokenVersion: number;
  readonly kid?: string;
  readonly keyVersion?: number;
}

export class JwtPolicyError extends Error {
  public readonly code: string;
  constructor(code: string, message?: string) {
    super(message ?? code);
    this.name = 'JwtPolicyError';
    this.code = code;
  }
}

export function requireIssAudConfig(config: Partial<JwtIssAudConfig>): JwtIssAudConfig {
  const issuer = typeof config.issuer === 'string' ? config.issuer.trim() : '';
  const audience = typeof config.audience === 'string' ? config.audience.trim() : '';
  if (!issuer || !audience) {
    throw new JwtPolicyError('JWT_ISS_AUD_REQUIRED', 'issuer and audience are required');
  }
  return {
    issuer,
    audience,
    approvedKeyVersions: config.approvedKeyVersions,
  };
}

export function buildJwtClaims(params: {
  readonly sub: string;
  readonly email: string;
  readonly issuer: string;
  readonly audience: string;
  readonly ttlSeconds: number;
  readonly tokenVersion?: number;
  readonly nowSeconds?: number;
  readonly keyVersion?: number;
  readonly kid?: string;
}): IssuedJwtClaims {
  const cfg = requireIssAudConfig({ issuer: params.issuer, audience: params.audience });
  const now = params.nowSeconds ?? Math.floor(Date.now() / 1000);
  return {
    sub: params.sub,
    email: params.email,
    iss: cfg.issuer,
    aud: cfg.audience,
    jti: crypto.randomUUID(),
    iat: now,
    exp: now + params.ttlSeconds,
    tokenVersion: params.tokenVersion ?? 1,
    keyVersion: params.keyVersion,
    kid: params.kid,
  };
}

export function assertJwtIssAud(claims: Partial<IssuedJwtClaims>, expected: JwtIssAudConfig): void {
  if (typeof claims.iss !== 'string' || claims.iss.trim().length === 0) {
    throw new JwtPolicyError('JWT_MISSING_ISS');
  }
  if (typeof claims.aud !== 'string' || claims.aud.trim().length === 0) {
    throw new JwtPolicyError('JWT_MISSING_AUD');
  }
  if (claims.iss !== expected.issuer) {
    throw new JwtPolicyError('JWT_WRONG_ISS');
  }
  if (claims.aud !== expected.audience) {
    throw new JwtPolicyError('JWT_WRONG_AUD');
  }
}

export function assertJwtTimeWindow(
  claims: Partial<IssuedJwtClaims>,
  nowSeconds = Math.floor(Date.now() / 1000),
): void {
  if (typeof claims.iat !== 'number' || !Number.isSafeInteger(claims.iat) || claims.iat > nowSeconds) {
    throw new JwtPolicyError('JWT_INVALID_IAT');
  }
  if (typeof claims.exp !== 'number' || !Number.isSafeInteger(claims.exp) || claims.exp <= claims.iat) {
    throw new JwtPolicyError('JWT_INVALID_EXP');
  }
  if (nowSeconds >= claims.exp) {
    throw new JwtPolicyError('JWT_EXPIRED');
  }
  if (claims.nbf !== undefined) {
    if (typeof claims.nbf !== 'number' || !Number.isSafeInteger(claims.nbf)) {
      throw new JwtPolicyError('JWT_INVALID_NBF');
    }
    if (nowSeconds < claims.nbf) {
      throw new JwtPolicyError('JWT_NOT_YET_VALID');
    }
  }
}

export function assertJwtKeyVersion(
  claims: Partial<IssuedJwtClaims>,
  approvedKeyVersions: readonly number[] | undefined,
): void {
  if (!approvedKeyVersions || approvedKeyVersions.length === 0) return;
  if (typeof claims.keyVersion !== 'number' || !approvedKeyVersions.includes(claims.keyVersion)) {
    throw new JwtPolicyError('JWT_KEY_VERSION_REJECTED');
  }
}

/** Durable revocation registry (DB-backed or in-memory for single-process tests). */
export class JwtRevocationRegistry {
  private readonly revokedJtis = new Map<string, number>();
  private readonly revokedTokenVersions = new Map<string, number>(); // sub -> min acceptable version

  revokeJti(jti: string, expiresAtUnixSec: number): void {
    if (!jti) throw new JwtPolicyError('JWT_JTI_REQUIRED');
    this.revokedJtis.set(jti, expiresAtUnixSec);
  }

  bumpTokenVersion(sub: string, nextVersion: number): void {
    this.revokedTokenVersions.set(sub, nextVersion);
  }

  isRevoked(claims: Pick<IssuedJwtClaims, 'jti' | 'sub' | 'tokenVersion'>, nowSeconds = Math.floor(Date.now() / 1000)): boolean {
    const exp = this.revokedJtis.get(claims.jti);
    if (exp !== undefined && nowSeconds < exp) return true;
    const minVersion = this.revokedTokenVersions.get(claims.sub);
    if (minVersion !== undefined && claims.tokenVersion < minVersion) return true;
    return false;
  }

  /** Prune expired jti entries. */
  gc(nowSeconds = Math.floor(Date.now() / 1000)): void {
    for (const [jti, exp] of this.revokedJtis) {
      if (nowSeconds >= exp) this.revokedJtis.delete(jti);
    }
  }
}
