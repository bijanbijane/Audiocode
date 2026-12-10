/**
 * AC-10-010 — Email verification, password reset, and MFA/step-up primitives.
 * Tokens are stored hashed; plaintext exists only at issuance for the secure channel.
 */
import crypto from 'node:crypto';

export type LifecycleTokenPurpose = 'EMAIL_VERIFY' | 'PASSWORD_RESET' | 'MFA_STEP_UP';

export interface LifecycleTokenRecord {
  readonly tokenHash: string;
  readonly userId: string;
  readonly purpose: LifecycleTokenPurpose;
  readonly expiresAtUnixSec: number;
  readonly consumedAtUnixSec: number | null;
}

export interface RateLimitBucket {
  count: number;
  windowStartMs: number;
}

export class AccountLifecycleService {
  private readonly tokens = new Map<string, LifecycleTokenRecord>(); // key = `${purpose}:${userId}:${tokenHash}`
  private readonly rateLimits = new Map<string, RateLimitBucket>();
  private readonly mfaSecrets = new Map<string, string>(); // userId -> hashed TOTP seed fixture
  private readonly emailVerified = new Set<string>();
  private readonly stepUpSessions = new Map<string, number>(); // userId -> expires

  constructor(
    private readonly opts: {
      readonly tokenTtlSeconds?: number;
      readonly rateLimitMax?: number;
      readonly rateLimitWindowMs?: number;
      readonly nowMs?: () => number;
    } = {},
  ) {}

  private nowMs(): number {
    return this.opts.nowMs?.() ?? Date.now();
  }

  private nowSec(): number {
    return Math.floor(this.nowMs() / 1000);
  }

  hashToken(plaintext: string): string {
    return crypto.createHash('sha256').update(plaintext, 'utf8').digest('hex');
  }

  private enforceRateLimit(key: string): boolean {
    const max = this.opts.rateLimitMax ?? 5;
    const windowMs = this.opts.rateLimitWindowMs ?? 60_000;
    const now = this.nowMs();
    const bucket = this.rateLimits.get(key);
    if (!bucket || now - bucket.windowStartMs >= windowMs) {
      this.rateLimits.set(key, { count: 1, windowStartMs: now });
      return true;
    }
    if (bucket.count >= max) return false;
    bucket.count += 1;
    return true;
  }

  /** Enumeration-safe: always returns issued=true shape when rate limit allows. */
  issueToken(params: {
    readonly userId: string;
    readonly purpose: LifecycleTokenPurpose;
    readonly emailExists: boolean;
  }): { readonly accepted: boolean; readonly rateLimited: boolean; readonly plaintextToken?: string } {
    const rlKey = `${params.purpose}:${params.userId || 'unknown'}`;
    if (!this.enforceRateLimit(rlKey)) {
      return { accepted: false, rateLimited: true };
    }
    // Enumeration-safe: do not reveal whether emailExists; still only store when it does.
    if (!params.emailExists) {
      return { accepted: true, rateLimited: false };
    }
    const plaintext = crypto.randomBytes(32).toString('base64url');
    const tokenHash = this.hashToken(plaintext);
    const ttl = this.opts.tokenTtlSeconds ?? 900;
    const record: LifecycleTokenRecord = {
      tokenHash,
      userId: params.userId,
      purpose: params.purpose,
      expiresAtUnixSec: this.nowSec() + ttl,
      consumedAtUnixSec: null,
    };
    this.tokens.set(`${params.purpose}:${params.userId}:${tokenHash}`, record);
    return { accepted: true, rateLimited: false, plaintextToken: plaintext };
  }

  consumeToken(params: {
    readonly userId: string;
    readonly purpose: LifecycleTokenPurpose;
    readonly plaintextToken: string;
  }): { readonly ok: boolean; readonly code?: string } {
    const tokenHash = this.hashToken(params.plaintextToken);
    const key = `${params.purpose}:${params.userId}:${tokenHash}`;
    const record = this.tokens.get(key);
    if (!record) return { ok: false, code: 'TOKEN_INVALID' };
    if (record.consumedAtUnixSec != null) return { ok: false, code: 'TOKEN_REPLAY' };
    if (this.nowSec() >= record.expiresAtUnixSec) return { ok: false, code: 'TOKEN_EXPIRED' };
    this.tokens.set(key, { ...record, consumedAtUnixSec: this.nowSec() });
    if (params.purpose === 'EMAIL_VERIFY') {
      this.emailVerified.add(params.userId);
    }
    return { ok: true };
  }

  isEmailVerified(userId: string): boolean {
    return this.emailVerified.has(userId);
  }

  markEmailVerifiedForTests(userId: string): void {
    this.emailVerified.add(userId);
  }

  enableMfa(userId: string, seedPlaintext: string): void {
    this.mfaSecrets.set(userId, this.hashToken(seedPlaintext));
  }

  /** Deterministic step-up: proof = sha256(`${seed}:${challenge}`) must match. */
  verifyMfaStepUp(params: {
    readonly userId: string;
    readonly seedPlaintext: string;
    readonly challenge: string;
    readonly proof: string;
  }): boolean {
    const expectedSeedHash = this.mfaSecrets.get(params.userId);
    if (!expectedSeedHash) return false;
    if (this.hashToken(params.seedPlaintext) !== expectedSeedHash) return false;
    const expectedProof = this.hashToken(`${params.seedPlaintext}:${params.challenge}`);
    const a = Buffer.from(expectedProof, 'utf8');
    const b = Buffer.from(params.proof, 'utf8');
    if (a.length !== b.length) return false;
    if (!crypto.timingSafeEqual(a, b)) return false;
    this.stepUpSessions.set(params.userId, this.nowSec() + 300);
    return true;
  }

  hasActiveStepUp(userId: string): boolean {
    const exp = this.stepUpSessions.get(userId);
    return exp != null && this.nowSec() < exp;
  }

  /**
   * Commercial ops (payment, API-key management, admin) require verified email + step-up when MFA enabled.
   */
  assertProtectedCommercialOp(params: {
    readonly userId: string;
    readonly verificationRequired: boolean;
    readonly mfaRequired: boolean;
  }): { readonly ok: boolean; readonly code?: string } {
    if (params.verificationRequired && !this.isEmailVerified(params.userId)) {
      return { ok: false, code: 'EMAIL_VERIFICATION_REQUIRED' };
    }
    if (params.mfaRequired && !this.hasActiveStepUp(params.userId)) {
      return { ok: false, code: 'MFA_STEP_UP_REQUIRED' };
    }
    return { ok: true };
  }
}
