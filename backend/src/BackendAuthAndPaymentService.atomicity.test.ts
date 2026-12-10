import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { BackendAuthAndPaymentService } from './BackendAuthAndPaymentService';
import type { FastifyInstanceLike, FastifyReplyLike, PgPoolLike } from './PlatformBackendServices';
import type { PinnedPgClient } from './db/PinnedPostgresTransaction';

type PaymentRow = {
  id: string;
  user_id: string;
  gateway_name: string;
  gateway_tx_id: string;
  plan_tier: string;
  amount_minor_units: number;
  currency: string;
  status: string;
};

function createTransactionalMock(options?: {
  failAfterPaymentInsertOnce?: boolean;
  failAfterRefundCancelOnce?: boolean;
}) {
  const users = new Map<string, { id: string; email: string; password_hash: string; status: string }>();
  const payments = new Map<string, PaymentRow>();
  const subscriptions: Array<{ user_id: string; plan_tier: string; status: string }> = [];
  const leases: Array<{ user_id: string; revoked: boolean }> = [];
  let failAfterPayment = options?.failAfterPaymentInsertOnce === true;
  let failAfterRefundCancel = options?.failAfterRefundCancelOnce === true;
  let subscriptionInsertCount = 0;
  let openTx = false;
  let txGate: Promise<void> = Promise.resolve();
  let snapshot: {
    payments: Map<string, PaymentRow>;
    subscriptions: typeof subscriptions;
    leases: typeof leases;
  } | null = null;

  const runQuery = async <TRow>(sql: string, params: unknown[] = []) => {
    if (sql === 'BEGIN') {
      // Serialize concurrent transactions like FOR UPDATE would.
      const previous = txGate;
      let release!: () => void;
      txGate = new Promise<void>((r) => {
        release = r;
      });
      await previous;
      (runQuery as unknown as { _release?: () => void })._release = release;
      openTx = true;
      snapshot = {
        payments: new Map([...payments.entries()].map(([k, v]) => [k, { ...v }])),
        subscriptions: subscriptions.map((s) => ({ ...s })),
        leases: leases.map((l) => ({ ...l })),
      };
      return { rows: [] as TRow[], rowCount: 0 };
    }
    if (sql === 'COMMIT') {
      openTx = false;
      snapshot = null;
      (runQuery as unknown as { _release?: () => void })._release?.();
      return { rows: [] as TRow[], rowCount: 0 };
    }
    if (sql === 'ROLLBACK') {
      if (snapshot) {
        payments.clear();
        for (const [k, v] of snapshot.payments) payments.set(k, v);
        subscriptions.splice(0, subscriptions.length, ...snapshot.subscriptions);
        leases.splice(0, leases.length, ...snapshot.leases);
      }
      openTx = false;
      snapshot = null;
      (runQuery as unknown as { _release?: () => void })._release?.();
      return { rows: [] as TRow[], rowCount: 0 };
    }
    if (sql.includes('INSERT INTO users')) {
      const email = String(params[0]);
      const hash = String(params[1]);
      if (users.has(email)) throw new Error('UNIQUE_VIOLATION');
      const id = 'usr_103';
      users.set(email, { id, email, password_hash: hash, status: 'ACTIVE' });
      return { rows: [{ id } as unknown as TRow], rowCount: 1 };
    }
    if (sql.includes('SELECT id, password_hash, status FROM users')) {
      const u = users.get(String(params[0]));
      return { rows: u ? ([u] as unknown as TRow[]) : [], rowCount: u ? 1 : 0 };
    }
    if (sql.includes('SELECT id, email, status FROM users')) {
      const u = [...users.values()].find((user) => user.id === String(params[0]));
      return {
        rows: u ? ([{ id: u.id, email: u.email, status: u.status }] as unknown as TRow[]) : [],
        rowCount: u ? 1 : 0,
      };
    }
    if (sql.includes('INSERT INTO payment_transactions')) {
      const key = `${params[1]}:${params[2]}`;
      if (payments.has(key)) {
        return { rows: [] as TRow[], rowCount: 0 };
      }
      const row: PaymentRow = {
        id: `tx_${payments.size + 1}`,
        user_id: String(params[0]),
        gateway_name: String(params[1]),
        gateway_tx_id: String(params[2]),
        plan_tier: String(params[3]),
        amount_minor_units: Number(params[4]),
        currency: String(params[5]),
        status: sql.includes("'REFUNDED'") ? 'REFUNDED' : 'PENDING',
      };
      payments.set(key, row);
      if (failAfterPayment && row.status === 'PENDING') {
        failAfterPayment = false;
        throw new Error('INJECTED_FAIL_AFTER_PAYMENT_INSERT');
      }
      return { rows: [{ id: row.id } as unknown as TRow], rowCount: 1 };
    }
    if (sql.includes('SELECT id, status FROM payment_transactions')) {
      const key = `${params[0]}:${params[1]}`;
      const row = payments.get(key);
      return {
        rows: row ? ([{ id: row.id, status: row.status }] as unknown as TRow[]) : [],
        rowCount: row ? 1 : 0,
      };
    }
    if (sql.includes('UPDATE payment_transactions SET status')) {
      const id = String(params[0]);
      for (const row of payments.values()) {
        if (row.id === id) {
          row.status = 'VERIFIED_APPLIED';
          return { rows: [] as TRow[], rowCount: 1 };
        }
      }
      return { rows: [] as TRow[], rowCount: 0 };
    }
    if (sql.includes('INSERT INTO subscriptions')) {
      subscriptionInsertCount += 1;
      subscriptions.push({
        user_id: String(params[0]),
        plan_tier: String(params[1]),
        status: 'ACTIVE',
      });
      return { rows: [] as TRow[], rowCount: 1 };
    }
    if (sql.includes('UPDATE subscriptions SET status')) {
      for (const s of subscriptions) {
        if (s.user_id === String(params[0]) && s.status === 'ACTIVE') s.status = 'CANCELLED';
      }
      if (failAfterRefundCancel) {
        failAfterRefundCancel = false;
        throw new Error('INJECTED_FAIL_AFTER_REFUND_CANCEL');
      }
      return { rows: [] as TRow[], rowCount: 1 };
    }
    if (sql.includes('UPDATE offline_license_leases')) {
      for (const l of leases) {
        if (l.user_id === String(params[0])) l.revoked = true;
      }
      if (!leases.some((l) => l.user_id === String(params[0]))) {
        leases.push({ user_id: String(params[0]), revoked: true });
      }
      return { rows: [] as TRow[], rowCount: 1 };
    }
    return { rows: [] as TRow[], rowCount: 0 };
  };

  const client: PinnedPgClient = {
    query: runQuery,
    release() {
      /* no-op */
    },
  };

  const pool: PgPoolLike = {
    query: runQuery,
    async connect() {
      return client;
    },
  };

  return {
    pool,
    get subscriptionInsertCount() {
      return subscriptionInsertCount;
    },
    get payments() {
      return payments;
    },
    get subscriptions() {
      return subscriptions;
    },
    get leases() {
      return leases;
    },
    seedActiveEntitlements(userId: string) {
      subscriptions.push({ user_id: userId, plan_tier: 'PRO_MONTHLY', status: 'ACTIVE' });
      leases.push({ user_id: userId, revoked: false });
    },
    get openTx() {
      return openTx;
    },
  };
}

describe('AC-06-003 payment webhook atomicity', () => {
  it('rolls back payment insert when subscription stage fails, then retry applies once', async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const hmacSecret = 'test_zarinpal_webhook_secret_key_2026';
    const mock = createTransactionalMock({ failAfterPaymentInsertOnce: true });
    // Fail after payment insert is injected inside INSERT; for fail-between we inject on subscription.
    // Rebuild mock that fails on first subscription insert.
    const users = new Map<string, { id: string; email: string; password_hash: string; status: string }>();
    const payments = new Map<string, PaymentRow>();
    const subscriptions: Array<{ user_id: string; plan_tier: string; status: string }> = [];
    let failSubOnce = true;
    let subscriptionInsertCount = 0;
    let snapshot: {
      payments: Map<string, PaymentRow>;
      subscriptions: typeof subscriptions;
    } | null = null;

    const runQuery = async <TRow>(sql: string, params: unknown[] = []) => {
      if (sql === 'BEGIN') {
        snapshot = {
          payments: new Map([...payments.entries()].map(([k, v]) => [k, { ...v }])),
          subscriptions: subscriptions.map((s) => ({ ...s })),
        };
        return { rows: [] as TRow[], rowCount: 0 };
      }
      if (sql === 'COMMIT') {
        snapshot = null;
        return { rows: [] as TRow[], rowCount: 0 };
      }
      if (sql === 'ROLLBACK') {
        if (snapshot) {
          payments.clear();
          for (const [k, v] of snapshot.payments) payments.set(k, v);
          subscriptions.splice(0, subscriptions.length, ...snapshot.subscriptions);
        }
        snapshot = null;
        return { rows: [] as TRow[], rowCount: 0 };
      }
      if (sql.includes('INSERT INTO users')) {
        users.set(String(params[0]), {
          id: 'usr_103',
          email: String(params[0]),
          password_hash: String(params[1]),
          status: 'ACTIVE',
        });
        return { rows: [{ id: 'usr_103' } as unknown as TRow], rowCount: 1 };
      }
      if (sql.includes('SELECT id, password_hash, status FROM users')) {
        const u = users.get(String(params[0]));
        return { rows: u ? ([u] as unknown as TRow[]) : [], rowCount: u ? 1 : 0 };
      }
      if (sql.includes('INSERT INTO payment_transactions')) {
        const key = `${params[1]}:${params[2]}`;
        if (payments.has(key)) return { rows: [] as TRow[], rowCount: 0 };
        const row: PaymentRow = {
          id: 'tx_1',
          user_id: String(params[0]),
          gateway_name: String(params[1]),
          gateway_tx_id: String(params[2]),
          plan_tier: String(params[3]),
          amount_minor_units: Number(params[4]),
          currency: String(params[5]),
          status: 'PENDING',
        };
        payments.set(key, row);
        return { rows: [{ id: row.id } as unknown as TRow], rowCount: 1 };
      }
      if (sql.includes('SELECT id, status FROM payment_transactions')) {
        const key = `${params[0]}:${params[1]}`;
        const row = payments.get(key);
        return {
          rows: row ? ([{ id: row.id, status: row.status }] as unknown as TRow[]) : [],
          rowCount: row ? 1 : 0,
        };
      }
      if (sql.includes('INSERT INTO subscriptions')) {
        if (failSubOnce) {
          failSubOnce = false;
          throw new Error('INJECTED_FAIL_BEFORE_SUBSCRIPTION_COMMIT');
        }
        subscriptionInsertCount += 1;
        subscriptions.push({
          user_id: String(params[0]),
          plan_tier: String(params[1]),
          status: 'ACTIVE',
        });
        return { rows: [] as TRow[], rowCount: 1 };
      }
      if (sql.includes('UPDATE payment_transactions SET status')) {
        for (const row of payments.values()) {
          if (row.id === String(params[0])) row.status = 'VERIFIED_APPLIED';
        }
        return { rows: [] as TRow[], rowCount: 1 };
      }
      return { rows: [] as TRow[], rowCount: 0 };
    };

    const client: PinnedPgClient = { query: runQuery, release() {} };
    const pool: PgPoolLike = { query: runQuery, async connect() { return client; } };

    const postRoutes = new Map<string, (req: any, reply: FastifyReplyLike) => Promise<unknown>>();
    const mockFastify: FastifyInstanceLike = {
      get() {},
      post(url, handler) {
        postRoutes.set(url, handler);
      },
    };
    const service = new BackendAuthAndPaymentService(pool, {
      ed25519PrivateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      ed25519PublicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      paymentWebhookHmacSecret: hmacSecret,
    });
    service.registerRoutes(mockFastify);

    const makeReply = () => {
      let statusCode = 200;
      let payload: any = null;
      const reply: FastifyReplyLike = {
        status(c) {
          statusCode = c;
          return reply;
        },
        header() {
          return reply;
        },
        send(p) {
          payload = p;
          return p;
        },
      };
      return { reply, getStatus: () => statusCode, getPayload: () => payload };
    };

    await postRoutes.get('/api/v1/auth/register')!(
      { body: { email: 'a@b.com', password: 'StrongPassword2026!' }, headers: {} },
      makeReply().reply,
    );

    const webhookBody = {
      gatewayName: 'ZARINPAL',
      gatewayTxId: 'TX-FAIL-BETWEEN-1',
      userId: 'usr_103',
      planTier: 'PRO_MONTHLY' as const,
      amountMinorUnits: 1000,
      currency: 'IRR',
      status: 'PAID' as const,
    };
    const sigHex = crypto
      .createHmac('sha256', hmacSecret)
      .update(JSON.stringify(webhookBody), 'utf8')
      .digest('hex');

    const failRep = makeReply();
    await postRoutes.get('/api/v1/payments/webhook')!(
      { body: webhookBody, headers: { 'x-gateway-signature': sigHex } },
      failRep.reply,
    );
    assert.equal(failRep.getStatus(), 500);
    assert.equal(payments.size, 0, 'payment row must roll back');
    assert.equal(subscriptions.length, 0);
    assert.equal(subscriptionInsertCount, 0);

    const okRep = makeReply();
    await postRoutes.get('/api/v1/payments/webhook')!(
      { body: webhookBody, headers: { 'x-gateway-signature': sigHex } },
      okRep.reply,
    );
    assert.equal(okRep.getPayload().processed, true);
    assert.equal(subscriptionInsertCount, 1);
    assert.equal([...payments.values()][0]?.status, 'VERIFIED_APPLIED');

    const dupRep = makeReply();
    await postRoutes.get('/api/v1/payments/webhook')!(
      { body: webhookBody, headers: { 'x-gateway-signature': sigHex } },
      dupRep.reply,
    );
    assert.equal(dupRep.getPayload().idempotentDuplicate, true);
    assert.equal(subscriptionInsertCount, 1);
  });

  it('duplicate concurrent PAID webhooks yield a single subscription', async () => {
    const mock = createTransactionalMock();
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const hmacSecret = 'concurrent-webhook-secret-key-32bytes!!';
    const postRoutes = new Map<string, (req: any, reply: FastifyReplyLike) => Promise<unknown>>();
    const mockFastify: FastifyInstanceLike = {
      get() {},
      post(url, handler) {
        postRoutes.set(url, handler);
      },
    };
    const service = new BackendAuthAndPaymentService(mock.pool, {
      ed25519PrivateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      ed25519PublicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      paymentWebhookHmacSecret: hmacSecret,
    });
    service.registerRoutes(mockFastify);
    const makeReply = () => {
      let payload: any = null;
      const reply: FastifyReplyLike = {
        status() {
          return reply;
        },
        header() {
          return reply;
        },
        send(p) {
          payload = p;
          return p;
        },
      };
      return { reply, getPayload: () => payload };
    };
    await postRoutes.get('/api/v1/auth/register')!(
      { body: { email: 'c@d.com', password: 'StrongPassword2026!' }, headers: {} },
      makeReply().reply,
    );
    const webhookBody = {
      gatewayName: 'ZARINPAL',
      gatewayTxId: 'TX-CONCURRENT-1',
      userId: 'usr_103',
      planTier: 'PRO_ANNUAL' as const,
      amountMinorUnits: 25000000,
      currency: 'IRR',
      status: 'PAID' as const,
    };
    const sigHex = crypto
      .createHmac('sha256', hmacSecret)
      .update(JSON.stringify(webhookBody), 'utf8')
      .digest('hex');
    const r1 = makeReply();
    const r2 = makeReply();
    await Promise.all([
      postRoutes.get('/api/v1/payments/webhook')!(
        { body: webhookBody, headers: { 'x-gateway-signature': sigHex } },
        r1.reply,
      ),
      postRoutes.get('/api/v1/payments/webhook')!(
        { body: webhookBody, headers: { 'x-gateway-signature': sigHex } },
        r2.reply,
      ),
    ]);
    assert.equal(mock.subscriptionInsertCount, 1);
    const processed = [r1.getPayload(), r2.getPayload()].filter((p) => p?.processed === true);
    const duplicates = [r1.getPayload(), r2.getPayload()].filter((p) => p?.idempotentDuplicate === true);
    assert.equal(processed.length, 1);
    assert.equal(duplicates.length, 1);
  });

  it('refund fail-between rolls back; retry cancels subscription and revokes leases once', async () => {
    const mock = createTransactionalMock({ failAfterRefundCancelOnce: true });
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const hmacSecret = 'refund-webhook-secret-key-32bytes!!!!';
    const postRoutes = new Map<string, (req: any, reply: FastifyReplyLike) => Promise<unknown>>();
    const mockFastify: FastifyInstanceLike = {
      get() {},
      post(url, handler) {
        postRoutes.set(url, handler);
      },
    };
    const service = new BackendAuthAndPaymentService(mock.pool, {
      ed25519PrivateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      ed25519PublicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      paymentWebhookHmacSecret: hmacSecret,
    });
    service.registerRoutes(mockFastify);
    const makeReply = () => {
      let statusCode = 200;
      let payload: any = null;
      const reply: FastifyReplyLike = {
        status(c) {
          statusCode = c;
          return reply;
        },
        header() {
          return reply;
        },
        send(p) {
          payload = p;
          return p;
        },
      };
      return { reply, getStatus: () => statusCode, getPayload: () => payload };
    };

    await postRoutes.get('/api/v1/auth/register')!(
      { body: { email: 'refund@b.com', password: 'StrongPassword2026!' }, headers: {} },
      makeReply().reply,
    );
    mock.seedActiveEntitlements('usr_103');

    const refundBody = {
      gatewayName: 'ZARINPAL',
      gatewayTxId: 'TX-REFUND-FAIL-1',
      userId: 'usr_103',
      planTier: 'PRO_MONTHLY' as const,
      amountMinorUnits: 1000,
      currency: 'IRR',
      status: 'REFUNDED' as const,
    };
    const sigHex = crypto
      .createHmac('sha256', hmacSecret)
      .update(JSON.stringify(refundBody), 'utf8')
      .digest('hex');

    const failRep = makeReply();
    await postRoutes.get('/api/v1/payments/webhook')!(
      { body: refundBody, headers: { 'x-gateway-signature': sigHex } },
      failRep.reply,
    );
    assert.equal(failRep.getStatus(), 500);
    assert.equal(mock.payments.size, 0, 'refund payment row must roll back');
    assert.equal(mock.subscriptions[0]?.status, 'ACTIVE');
    assert.equal(mock.leases[0]?.revoked, false);

    const okRep = makeReply();
    await postRoutes.get('/api/v1/payments/webhook')!(
      { body: refundBody, headers: { 'x-gateway-signature': sigHex } },
      okRep.reply,
    );
    assert.equal(okRep.getStatus(), 200);
    assert.equal(okRep.getPayload()?.processed, true);
    assert.equal(mock.subscriptions[0]?.status, 'CANCELLED');
    assert.equal(mock.leases[0]?.revoked, true);
    assert.equal([...mock.payments.values()][0]?.status, 'REFUNDED');

    const dupRep = makeReply();
    await postRoutes.get('/api/v1/payments/webhook')!(
      { body: refundBody, headers: { 'x-gateway-signature': sigHex } },
      dupRep.reply,
    );
    assert.equal(mock.subscriptions.filter((s) => s.status === 'CANCELLED').length, 1);
    assert.equal(mock.leases.filter((l) => l.revoked).length, 1);
  });
});
