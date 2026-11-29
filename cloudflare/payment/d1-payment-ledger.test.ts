import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  D1PaymentLedger,
  sha256Hex,
  type D1Database,
  type D1PreparedStatement,
  type D1RunResult,
  type D1BatchResult,
} from './d1-payment-ledger';
import { assertPaymentEventMatchesOrder } from './provider-contract';

class Statement implements D1PreparedStatement {
  constructor(private readonly sql: string, private readonly values: unknown[], private readonly db: FakeD1) {}
  bind(...values: unknown[]): D1PreparedStatement {
    return new Statement(this.sql, values, this.db);
  }
  async first<T>(): Promise<T | null> {
    if (this.sql.includes('FROM payment_orders') && this.sql.includes('WHERE order_id = ?')) {
      return (this.db.order as T | null) ?? null;
    }
    if (this.sql.includes('FROM payment_webhook_events')) {
      return (this.db.eventStatus ? { processingStatus: this.db.eventStatus } as T : null);
    }
    return null;
  }
  async all<T>(): Promise<{ results: T[] }> { return { results: [] }; }
  async run(): Promise<D1RunResult> { return { success: true, meta: { changes: 1 } }; }
}

class FakeD1 implements D1Database {
  order: any = null;
  eventStatus: 'RECEIVED' | 'APPLIED' | 'REJECTED' | null = null;
  seen = new Set<string>();
  batchCalls = 0;
  prepare(sql: string): D1PreparedStatement { return new Statement(sql, [], this); }
  async batch(statements: D1PreparedStatement[]): Promise<D1BatchResult[]> {
    this.batchCalls++;
    const isDuplicate = this.seen.has('provider:event-1');
    this.seen.add('provider:event-1');
    this.eventStatus = isDuplicate ? this.eventStatus : 'APPLIED';
    return statements.map((_, index) => ({
      success: true,
      meta: { changes: index === 0 && isDuplicate ? 0 : 1 },
    }));
  }
}

const policy = {
  periodSecondsByPlan: {
    PRO_MONTHLY: 30 * 86400,
    PRO_ANNUAL: 365 * 86400,
    STUDIO_ENTERPRISE: 30 * 86400,
  },
} as const;

describe('D1PaymentLedger', () => {
  it('rejects refund processing until a refund policy exists', async () => {
    const db = new FakeD1();
    const ledger = new D1PaymentLedger(db);
    await assert.rejects(
      () => ledger.processVerifiedEvent({
        provider: 'gateway_x', providerEventId: 'event-1', eventType: 'PAYMENT_REFUNDED',
        merchantOrderId: 'order_12345678', providerPaymentId: 'pay_1',
        amountMinorUnits: 1000, currency: 'USD', occurredAtUnixMs: Date.now(),
      }, 'a'.repeat(64), new Date().toISOString(), policy),
      { message: 'PAYMENT_REFUND_POLICY_NOT_CONFIGURED' },
    );
    assert.equal(db.batchCalls, 0, 'refund must not mutate the ledger before policy is defined');
  });

  it('rejects invalid order amounts before issuing any D1 statement', async () => {
    const db = new FakeD1();
    const ledger = new D1PaymentLedger(db);
    await assert.rejects(
      () => ledger.createPendingOrder({
        userId: 'user_1', orderId: 'order_12345678', provider: 'gateway_x',
        planTier: 'PRO_MONTHLY', amountMinorUnits: 0, currency: 'USD',
        idempotencyKey: 'idem_key_1234', expiresAt: new Date(Date.now() + 60_000).toISOString(),
      }),
      { message: 'PAYMENT_AMOUNT_INVALID' },
    );
    assert.equal(db.batchCalls, 0);
  });

  it('requires HTTPS checkout URLs and does not write an invalid session', async () => {
    const db = new FakeD1();
    const ledger = new D1PaymentLedger(db);
    await assert.rejects(
      () => ledger.attachCheckoutSession('order_12345678', {
        providerCheckoutId: 'checkout_1',
        checkoutUrl: 'http://gateway.example/checkout',
        expiresAtUnixMs: Date.now() + 60_000,
      }),
      { message: 'PAYMENT_CHECKOUT_SESSION_INVALID' },
    );
    assert.equal(db.batchCalls, 0);
  });

  it('hashes the exact raw bytes as lowercase SHA-256 hex', async () => {
    const bytes = new TextEncoder().encode('provider webhook body');
    assert.equal(
      await sha256Hex(bytes),
      'e36dcb9d8f5e1c9a5fbbbd64b88bb4a74b2e1e58bb7cdbf4e1b45f5f4f3d9b5d',
    );
  });

  it('rejects provider events that do not match the stored order snapshot', () => {
    assert.throws(() => assertPaymentEventMatchesOrder({
      provider: 'gateway_x', providerEventId: 'event-1', eventType: 'PAYMENT_SUCCEEDED',
      merchantOrderId: 'order_other_123', providerPaymentId: 'pay_1',
      amountMinorUnits: 1000, currency: 'USD', occurredAtUnixMs: Date.now(),
    }, {
      orderId: 'order_12345678', provider: 'gateway_x', amountMinorUnits: 1000,
      currency: 'USD', providerCheckoutId: undefined,
    }), { message: 'PAYMENT_EVENT_ORDER_MISMATCH' });
  });
});
