import test from 'node:test';
import assert from 'node:assert/strict';
import { SandboxHmacPaymentProvider } from './sandbox-hmac-provider';
import { handleCreateCheckout, handlePaymentWebhook } from './payment-http';
import type {
  D1Database,
  D1PreparedStatement,
  D1BatchResult,
  D1RunResult,
  D1AllResult,
} from './d1-payment-ledger';

type Row = Record<string, unknown>;

class Stmt implements D1PreparedStatement {
  constructor(
    readonly sql: string,
    readonly values: unknown[],
    private readonly db: MemD1,
  ) {}
  bind(...values: unknown[]): D1PreparedStatement {
    return new Stmt(this.sql, values, this.db);
  }
  async first<T = Row>(): Promise<T | null> {
    return this.db.first(this.sql, this.values) as T | null;
  }
  async all<T = Row>(): Promise<D1AllResult<T>> {
    return { results: [] };
  }
  async run(): Promise<D1RunResult> {
    return this.db.run(this.sql, this.values);
  }
}

class MemD1 implements D1Database {
  users = new Set(['user_active']);
  orders = new Map<string, Row>();
  events = new Map<string, string>();

  prepare(sql: string): D1PreparedStatement {
    return new Stmt(sql, [], this);
  }

  first(sql: string, values: unknown[]): Row | null {
    if (sql.includes('FROM payment_orders') && sql.includes('WHERE order_id')) {
      return this.orders.get(String(values[0])) ?? null;
    }
    if (sql.includes('FROM payment_orders') && sql.includes('idempotency_key')) {
      const userId = String(values[0]);
      const key = String(values[1]);
      for (const o of this.orders.values()) {
        if (o.userId === userId && o.idempotencyKey === key) return o;
      }
      return null;
    }
    if (sql.includes('FROM payment_webhook_events')) {
      const k = `${values[0]}:${values[1]}`;
      const st = this.events.get(k);
      return st ? { processingStatus: st } : null;
    }
    return null;
  }

  run(sql: string, values: unknown[]): D1RunResult {
    if (sql.includes('UPDATE payment_orders') && sql.includes('provider_checkout_id')) {
      const checkoutId = String(values[0]);
      const orderId = String(values[1]);
      const o = this.orders.get(orderId);
      if (o) this.orders.set(orderId, { ...o, providerCheckoutId: checkoutId });
      return { success: true, meta: { changes: 1 } };
    }
    return { success: true, meta: { changes: 1 } };
  }

  async batch(statements: D1PreparedStatement[]): Promise<D1BatchResult[]> {
    const stmts = statements as Stmt[];
    if (stmts.length === 2 && stmts[0].sql.includes('INSERT INTO payment_orders')) {
      const v = stmts[0].values;
      const orderId = String(v[0]);
      const provider = String(v[1]);
      const planTier = String(v[2]);
      const amountMinorUnits = Number(v[3]);
      const currency = String(v[4]);
      const idempotencyKey = String(v[5]);
      const expiresAt = String(v[6]);
      const userId = String(v[7]);
      if (!this.users.has(userId)) {
        return [
          { success: true, meta: { changes: 0 } },
          { success: true, results: [] },
        ];
      }
      let row = [...this.orders.values()].find(
        (o) => o.userId === userId && o.idempotencyKey === idempotencyKey,
      );
      if (!row) {
        row = {
          orderId,
          userId,
          provider,
          planTier,
          amountMinorUnits,
          currency,
          providerCheckoutId: null,
          status: 'PENDING',
          idempotencyKey,
          expiresAt,
        };
        this.orders.set(orderId, row);
      }
      return [
        { success: true, meta: { changes: 1 } },
        { success: true, results: [row] },
      ];
    }

    // webhook processing
    const v0 = stmts[0]?.values ?? [];
    const provider = String(v0[0] ?? '');
    const eventId = String(v0[1] ?? '');
    const key = `${provider}:${eventId}`;
    const dup = this.events.has(key);
    if (!dup) this.events.set(key, 'RECEIVED');
    for (const [id, o] of this.orders) {
      if (o.status === 'PENDING') this.orders.set(id, { ...o, status: 'PAID' });
    }
    if (!dup) this.events.set(key, 'APPLIED');
    return stmts.map((_, index) => ({
      success: true,
      meta: { changes: index === 0 && dup ? 0 : 1 },
    }));
  }
}

const SECRET = 'sandbox-test-secret-key';

test('AC-09-006: sandbox purchase success + duplicate webhook idempotent', async () => {
  const db = new MemD1();
  const env = { DB: db, PAYMENT_WEBHOOK_SECRET: SECRET };
  const created = await handleCreateCheckout({
    env,
    userId: 'user_active',
    body: {
      planTier: 'PRO_MONTHLY',
      amountMinorUnits: 99000,
      currency: 'IRR',
      idempotencyKey: 'idem_sandbox_001',
    },
  });
  assert.equal(created.status, 200);
  const body = (await created.json()) as {
    ok: boolean;
    order: { orderId: string };
    checkout: { checkoutUrl: string; providerCheckoutId: string };
  };
  assert.equal(body.ok, true);
  assert.ok(body.checkout.checkoutUrl.startsWith('https://'));

  const provider = new SandboxHmacPaymentProvider(SECRET);
  const payload = new TextEncoder().encode(
    JSON.stringify({
      eventType: 'PAYMENT_SUCCEEDED',
      providerEventId: 'evt_1',
      merchantOrderId: body.order.orderId,
      providerPaymentId: 'pay_1',
      providerCheckoutId: body.checkout.providerCheckoutId,
      amountMinorUnits: 99000,
      currency: 'IRR',
      occurredAtUnixMs: Date.now(),
    }),
  );
  const sig = await provider.sign(payload);
  const headers = new Headers({ 'x-sandbox-signature': sig });
  const first = await handlePaymentWebhook({ env, rawBody: payload, headers });
  assert.equal(first.status, 200);
  const second = await handlePaymentWebhook({ env, rawBody: payload, headers });
  const secondJson = (await second.json()) as { result: { outcome: string } };
  assert.equal(secondJson.result.outcome, 'DUPLICATE');
});

test('AC-09-006: invalid signature rejected; amount mismatch rejected', async () => {
  const db = new MemD1();
  const env = { DB: db, PAYMENT_WEBHOOK_SECRET: SECRET };
  const created = await handleCreateCheckout({
    env,
    userId: 'user_active',
    body: {
      planTier: 'PRO_MONTHLY',
      amountMinorUnits: 1000,
      currency: 'USD',
      idempotencyKey: 'idem_sandbox_002',
    },
  });
  const body = (await created.json()) as {
    order: { orderId: string };
    checkout: { providerCheckoutId: string };
  };
  const bad = await handlePaymentWebhook({
    env,
    rawBody: new TextEncoder().encode('{}'),
    headers: new Headers({ 'x-sandbox-signature': 'deadbeef' }),
  });
  assert.equal(bad.status, 401);

  const provider = new SandboxHmacPaymentProvider(SECRET);
  const payload = new TextEncoder().encode(
    JSON.stringify({
      eventType: 'PAYMENT_SUCCEEDED',
      providerEventId: 'evt_mismatch',
      merchantOrderId: body.order.orderId,
      providerPaymentId: 'pay_x',
      providerCheckoutId: body.checkout.providerCheckoutId,
      amountMinorUnits: 1,
      currency: 'USD',
      occurredAtUnixMs: Date.now(),
    }),
  );
  const sig = await provider.sign(payload);
  const mismatch = await handlePaymentWebhook({
    env,
    rawBody: payload,
    headers: new Headers({ 'x-sandbox-signature': sig }),
  });
  assert.equal(mismatch.status, 409);
});
