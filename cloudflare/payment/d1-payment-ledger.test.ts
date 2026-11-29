import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  D1PaymentLedger,
  type D1Database,
  type D1PreparedStatement,
  type D1RunResult,
  type D1BatchResult,
} from './d1-payment-ledger';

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
  prepare(sql: string): D1PreparedStatement { return new Statement(sql, [], this); }
  async batch(statements: D1PreparedStatement[]): Promise<D1BatchResult[]> {
    // This fake exercises the service's idempotency contract, not SQLite syntax.
    const isDuplicate = this.seen.has('provider:event-1');
    this.seen.add('provider:event-1');
    this.eventStatus = isDuplicate ? this.eventStatus : 'APPLIED';
    return statements.map((_, index) => ({
      success: true,
      meta: { changes: index === 0 && isDuplicate ? 0 : 1 },
    }));
  }
}

describe('D1PaymentLedger', () => {
  it('rejects refund processing until a refund policy exists', async () => {
    const db = new FakeD1();
    db.order = {
      orderId: 'order_12345678', userId: 'user_1', provider: 'gateway_x',
      planTier: 'PRO_MONTHLY', amountMinorUnits: 1000, currency: 'USD',
      providerCheckoutId: null, status: 'PAID', idempotencyKey: 'idem_key_1234',
      expiresAt: null,
    };
    const ledger = new D1PaymentLedger(db);
    await assert.rejects(
      () => ledger.processVerifiedEvent({
        provider: 'gateway_x', providerEventId: 'event-1', eventType: 'PAYMENT_REFUNDED',
        merchantOrderId: 'order_12345678', providerPaymentId: 'pay_1',
        amountMinorUnits: 1000, currency: 'USD', occurredAtUnixMs: Date.now(),
      }, 'a'.repeat(64), new Date().toISOString(), {
        periodSecondsByPlan: { PRO_MONTHLY: 30 * 86400, PRO_ANNUAL: 365 * 86400, STUDIO_ENTERPRISE: 30 * 86400 },
      }),
      { message: 'PAYMENT_REFUND_POLICY_NOT_CONFIGURED' },
    );
  });
});
