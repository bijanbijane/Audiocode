import crypto from 'node:crypto';
import type { D1Like } from './systemAuthz';

/** Consume a one-time MFA_STEP_UP lifecycle token. Fail-closed on any error. */
export async function consumeMfaStepUp(
  db: D1Like,
  userId: string,
  stepUpToken: string | null | undefined,
): Promise<boolean> {
  if (!stepUpToken || typeof stepUpToken !== 'string' || stepUpToken.length < 16) return false;
  const tokenHash = crypto.createHash('sha256').update(stepUpToken.trim()).digest('hex');
  const nowIso = new Date().toISOString();
  try {
    const row = await db
      .prepare(
        `SELECT token_hash, user_id, purpose, expires_at, consumed_at
         FROM auth_lifecycle_tokens WHERE token_hash = ? LIMIT 1`,
      )
      .bind(tokenHash)
      .first<{
        token_hash: string;
        user_id: string;
        purpose: string;
        expires_at: string;
        consumed_at: string | null;
      }>();
    if (
      !row ||
      row.user_id !== userId ||
      row.purpose !== 'MFA_STEP_UP' ||
      row.consumed_at ||
      row.expires_at <= nowIso
    ) {
      return false;
    }
    const result = await db
      .prepare(
        `UPDATE auth_lifecycle_tokens SET consumed_at = ? WHERE token_hash = ? AND consumed_at IS NULL`,
      )
      .bind(nowIso, tokenHash)
      .run();
    return Boolean(result.success && (result.meta?.changes ?? 0) >= 1);
  } catch {
    return false;
  }
}

export function readStepUpToken(request: Request, body?: Record<string, unknown> | null): string | null {
  const header = request.headers.get('x-mfa-step-up');
  if (header && header.trim()) return header.trim();
  if (body && typeof body.stepUpToken === 'string' && body.stepUpToken.trim()) {
    return body.stepUpToken.trim();
  }
  return null;
}
