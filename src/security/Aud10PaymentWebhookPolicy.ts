/**
 * AC-10-008 — Raw-body HMAC + single-transaction payment/subscription/lease mutations.
 */
import crypto from 'node:crypto';

export function verifyWebhookHmacRawBody(params: {
  readonly rawBody: string | Buffer;
  readonly providedHex: string;
  readonly secret: string;
}): boolean {
  if (typeof params.secret !== 'string' || params.secret.trim().length === 0) return false;
  if (!params.providedHex || !/^[0-9a-fA-F]+$/.test(params.providedHex) || params.providedHex.length % 2 !== 0) {
    return false;
  }
  const expectedHex = crypto
    .createHmac('sha256', params.secret)
    .update(params.rawBody)
    .digest('hex');
  const expected = Buffer.from(expectedHex, 'hex');
  const provided = Buffer.from(params.providedHex, 'hex');
  return expected.length === provided.length && crypto.timingSafeEqual(expected, provided);
}

/**
 * Demonstrates that HMAC over JSON.stringify(re-serialized object) is NOT acceptable
 * when the wire body had different whitespace/field order — signature must use exact bytes.
 */
export function hmacDivergesForReserializedObject(params: {
  readonly rawBody: string;
  readonly parsedObject: unknown;
  readonly secret: string;
}): boolean {
  const rawMac = crypto.createHmac('sha256', params.secret).update(params.rawBody, 'utf8').digest('hex');
  const reserialized = JSON.stringify(params.parsedObject);
  const objectMac = crypto.createHmac('sha256', params.secret).update(reserialized, 'utf8').digest('hex');
  return rawMac !== objectMac;
}

export interface PaymentWebhookMutations {
  insertPayment(): Promise<{ inserted: boolean; transactionId?: string }>;
  upsertSubscription(): Promise<void>;
  revokeLeases(): Promise<void>;
}

/**
 * Runs payment insert + subscription + lease revoke inside one transactional boundary.
 * On any failure, rolls back so no entitlement leaks.
 */
export async function runAtomicPaymentWebhook(params: {
  readonly begin: () => Promise<void>;
  readonly commit: () => Promise<void>;
  readonly rollback: () => Promise<void>;
  readonly mutations: PaymentWebhookMutations;
  readonly mode: 'PAID' | 'REFUNDED';
}): Promise<{ processed: boolean; idempotentDuplicate?: boolean; transactionId?: string; action?: string }> {
  await params.begin();
  try {
    if (params.mode === 'REFUNDED') {
      await params.mutations.upsertSubscription(); // cancel
      await params.mutations.revokeLeases();
      await params.commit();
      return { processed: true, action: 'SUBSCRIPTION_AND_LEASES_REVOKED' };
    }
    const insert = await params.mutations.insertPayment();
    if (!insert.inserted) {
      await params.commit();
      return { processed: false, idempotentDuplicate: true };
    }
    await params.mutations.upsertSubscription();
    await params.mutations.revokeLeases(); // no-op for PAID unless policy wants seat refresh
    await params.commit();
    return { processed: true, transactionId: insert.transactionId };
  } catch (err) {
    try {
      await params.rollback();
    } catch {
      // preserve primary error
    }
    throw err;
  }
}
