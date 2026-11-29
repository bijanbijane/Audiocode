import {
  assertPaymentEventMatchesOrder,
  type PaymentOrderForProvider,
  type VerifiedProviderPaymentEvent,
} from './provider-contract';

export interface D1RunResult {
  readonly success: boolean;
  readonly meta?: { readonly changes?: number };
  readonly error?: string;
}

export interface D1BatchResult<T = unknown> extends D1RunResult {
  readonly results?: T[];
}

export interface D1AllResult<T> {
  readonly results: T[];
  readonly success?: boolean;
  readonly error?: string;
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1AllResult<T>>;
  run(): Promise<D1RunResult>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch(statements: D1PreparedStatement[]): Promise<D1BatchResult[]>;
}

export type PaymentOrderStatus = 'PENDING' | 'PAID' | 'FAILED' | 'REFUNDED' | 'EXPIRED';

export interface PaymentOrderRecord {
  readonly orderId: string;
  readonly userId: string;
  readonly provider: string;
  readonly planTier: PaymentOrderForProvider['planTier'];
  readonly amountMinorUnits: number;
  readonly currency: string;
  readonly providerCheckoutId: string | null;
  readonly status: PaymentOrderStatus;
  readonly idempotencyKey: string;
  readonly expiresAt: string | null;
}

export interface CreatePendingOrderInput {
  /** Authenticated principal; never read this value from an untrusted request body. */
  readonly userId: string;
  readonly orderId: string;
  readonly provider: string;
  readonly planTier: PaymentOrderForProvider['planTier'];
  readonly amountMinorUnits: number;
  readonly currency: string;
  readonly idempotencyKey: string;
  readonly expiresAt: string;
}

export interface PaymentEntitlementPolicy {
  /** Server-owned duration in seconds. Never sourced from checkout/webhook input. */
  readonly periodSecondsByPlan: Readonly<Record<PaymentOrderForProvider['planTier'], number>>;
}

export type ProcessVerifiedPaymentResult =
  | { readonly outcome: 'APPLIED'; readonly orderId: string; readonly orderStatus: 'PAID' | 'FAILED' }
  | { readonly outcome: 'DUPLICATE'; readonly orderId: string }
  | { readonly outcome: 'REJECTED'; readonly orderId: string };

const ORDER_SELECT = `
  SELECT order_id AS orderId, user_id AS userId, provider,
         plan_tier AS planTier, amount_minor_units AS amountMinorUnits,
         currency, provider_checkout_id AS providerCheckoutId,
         status, idempotency_key AS idempotencyKey, expires_at AS expiresAt
  FROM payment_orders
  WHERE order_id = ?
  LIMIT 1
`;

function requireBoundedString(value: unknown, min: number, max: number, code: string): string {
  if (typeof value !== 'string' || value.trim().length < min || value.trim().length > max) {
    throw new Error(code);
  }
  return value.trim();
}

function normalizeCurrency(value: unknown): string {
  const currency = requireBoundedString(value, 3, 8, 'PAYMENT_CURRENCY_INVALID').toUpperCase();
  if (!/^[A-Z0-9]{3,8}$/.test(currency)) throw new Error('PAYMENT_CURRENCY_INVALID');
  return currency;
}

function validatePeriodSeconds(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 60 || value > 366 * 24 * 60 * 60) {
    throw new Error('PAYMENT_ENTITLEMENT_PERIOD_INVALID');
  }
  return value;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
    throw new Error('PAYMENT_PAYLOAD_INVALID');
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function assertD1Success(result: D1RunResult | undefined): void {
  if (!result?.success) throw new Error('PAYMENT_LEDGER_DATABASE_ERROR');
}

/**
 * D1-backed payment ledger primitives. This class intentionally exposes no HTTP
 * routes and accepts only already-authenticated principals and cryptographically
 * verified provider events. The Worker composition layer must enforce auth,
 * rate limits, provider selection, and raw-body signature verification.
 */
export class D1PaymentLedger {
  constructor(private readonly db: D1Database) {}

  async createPendingOrder(input: CreatePendingOrderInput): Promise<PaymentOrderRecord> {
    const userId = requireBoundedString(input.userId, 1, 128, 'PAYMENT_USER_ID_INVALID');
    const orderId = requireBoundedString(input.orderId, 8, 128, 'PAYMENT_ORDER_ID_INVALID');
    const provider = requireBoundedString(input.provider, 2, 32, 'PAYMENT_PROVIDER_ID_INVALID').toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{1,31}$/.test(provider)) throw new Error('PAYMENT_PROVIDER_ID_INVALID');
    const idempotencyKey = requireBoundedString(input.idempotencyKey, 8, 128, 'PAYMENT_IDEMPOTENCY_KEY_INVALID');
    if (!Number.isSafeInteger(input.amountMinorUnits) || input.amountMinorUnits <= 0) {
      throw new Error('PAYMENT_AMOUNT_INVALID');
    }
    if (!['PRO_MONTHLY', 'PRO_ANNUAL', 'STUDIO_ENTERPRISE'].includes(input.planTier)) {
      throw new Error('PAYMENT_PLAN_INVALID');
    }
    const currency = normalizeCurrency(input.currency);
    const expiresAtInput = requireBoundedString(input.expiresAt, 20, 40, 'PAYMENT_ORDER_EXPIRY_INVALID');
    const expiresAtDate = new Date(expiresAtInput);
    if (Number.isNaN(expiresAtDate.getTime()) || expiresAtDate.getTime() <= Date.now()) {
      throw new Error('PAYMENT_ORDER_EXPIRY_INVALID');
    }
    const expiresAt = expiresAtDate.toISOString();

    const insert = this.db.prepare(`
      INSERT INTO payment_orders (
        order_id, user_id, provider, plan_tier, amount_minor_units,
        currency, status, idempotency_key, expires_at, created_at, updated_at
      )
      SELECT ?, user_id, ?, ?, ?, ?, 'PENDING', ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
      FROM users
      WHERE user_id = ? AND status = 'ACTIVE'
      ON CONFLICT(user_id, idempotency_key) DO NOTHING
    `).bind(
      orderId, provider, input.planTier, input.amountMinorUnits, currency,
      idempotencyKey, expiresAt, userId,
    );
    const select = this.db.prepare(`
      SELECT order_id AS orderId, user_id AS userId, provider,
             plan_tier AS planTier, amount_minor_units AS amountMinorUnits,
             currency, provider_checkout_id AS providerCheckoutId,
             status, idempotency_key AS idempotencyKey, expires_at AS expiresAt
      FROM payment_orders
      WHERE user_id = ? AND idempotency_key = ?
      LIMIT 1
    `).bind(userId, idempotencyKey);
    const results = await this.db.batch([insert, select]);
    assertD1Success(results[0]);
    assertD1Success(results[1]);

    const row = (results[1] as D1BatchResult<PaymentOrderRecord>).results?.[0];
    if (!row) throw new Error('PAYMENT_USER_NOT_ACTIVE_OR_ORDER_NOT_CREATED');

    // Reusing a key for a different commercial intent must never silently return
    // an order with a different plan, price, provider, or currency.
    const existingMatches =
      row.userId === userId &&
      row.provider === provider &&
      row.planTier === input.planTier &&
      row.amountMinorUnits === input.amountMinorUnits &&
      row.currency.toUpperCase() === currency;
    if (!existingMatches) throw new Error('PAYMENT_IDEMPOTENCY_KEY_REUSED');

    return row;
  }

  async attachCheckoutSession(
    orderId: string,
    session: { readonly providerCheckoutId: string; readonly checkoutUrl: string; readonly expiresAtUnixMs: number },
  ): Promise<PaymentOrderRecord> {
    const normalizedId = requireBoundedString(orderId, 8, 128, 'PAYMENT_ORDER_ID_INVALID');
    const checkoutId = requireBoundedString(session.providerCheckoutId, 1, 160, 'PAYMENT_CHECKOUT_ID_INVALID');
    let checkoutUrl: URL;
    try {
      checkoutUrl = new URL(session.checkoutUrl);
    } catch {
      throw new Error('PAYMENT_CHECKOUT_URL_INVALID');
    }
    if (
      checkoutUrl.protocol !== 'https:' ||
      !checkoutUrl.hostname ||
      checkoutUrl.username.length > 0 ||
      checkoutUrl.password.length > 0 ||
      !Number.isSafeInteger(session.expiresAtUnixMs) ||
      session.expiresAtUnixMs <= Date.now()
    ) {
      throw new Error('PAYMENT_CHECKOUT_SESSION_INVALID');
    }

    const update = await this.db.prepare(`
      UPDATE payment_orders
      SET provider_checkout_id = ?, updated_at = CURRENT_TIMESTAMP
      WHERE order_id = ? AND status = 'PENDING'
        AND (provider_checkout_id IS NULL OR provider_checkout_id = ?)
    `).bind(checkoutId, normalizedId, checkoutId).run();
    assertD1Success(update);
    const order = await this.getOrder(normalizedId);
    if (!order || order.providerCheckoutId !== checkoutId) {
      throw new Error('PAYMENT_CHECKOUT_SESSION_CONFLICT');
    }
    return order;
  }

  async getOrder(orderId: string): Promise<PaymentOrderRecord | null> {
    const normalizedId = requireBoundedString(orderId, 8, 128, 'PAYMENT_ORDER_ID_INVALID');
    return this.db.prepare(ORDER_SELECT).bind(normalizedId).first<PaymentOrderRecord>();
  }

  async processVerifiedEvent(
    event: VerifiedProviderPaymentEvent,
    payloadSha256: string,
    nowIso: string,
    policy: PaymentEntitlementPolicy,
  ): Promise<ProcessVerifiedPaymentResult> {
    if (event.eventType === 'PAYMENT_REFUNDED') {
      // Refund/dispute semantics must be explicitly designed before entitlements
      // can be revoked. Fail closed rather than guessing partial/full refund policy.
      throw new Error('PAYMENT_REFUND_POLICY_NOT_CONFIGURED');
    }
    if (!/^[a-f0-9]{64}$/i.test(payloadSha256)) throw new Error('PAYMENT_PAYLOAD_DIGEST_INVALID');
    if (Number.isNaN(Date.parse(nowIso))) throw new Error('PAYMENT_TIMESTAMP_INVALID');
    const processedAt = new Date(nowIso).toISOString();
    const providerId = requireBoundedString(event.provider, 2, 32, 'PAYMENT_PROVIDER_ID_INVALID').toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{1,31}$/.test(providerId)) throw new Error('PAYMENT_PROVIDER_ID_INVALID');
    const providerEventId = requireBoundedString(event.providerEventId, 1, 200, 'PAYMENT_EVENT_ID_INVALID');
    requireBoundedString(event.providerPaymentId, 1, 200, 'PAYMENT_PROVIDER_PAYMENT_ID_INVALID');

    const order = await this.getOrder(event.merchantOrderId);
    if (!order) throw new Error('PAYMENT_ORDER_NOT_FOUND');
    assertPaymentEventMatchesOrder(event, {
      orderId: order.orderId,
      provider: order.provider,
      amountMinorUnits: order.amountMinorUnits,
      currency: order.currency,
      providerCheckoutId: order.providerCheckoutId ?? undefined,
    });

    const periodSeconds = event.eventType === 'PAYMENT_SUCCEEDED'
      ? validatePeriodSeconds(policy.periodSecondsByPlan[order.planTier])
      : 0;
    const subscriptionId = `sub_${order.orderId}`;

    const statements: D1PreparedStatement[] = [
      this.db.prepare(`
        INSERT INTO payment_webhook_events (
          provider, provider_event_id, payload_sha256, processing_status, received_at
        ) VALUES (?, ?, ?, 'RECEIVED', ?)
        ON CONFLICT(provider, provider_event_id) DO NOTHING
      `).bind(providerId, event.providerEventId, payloadSha256.toLowerCase(), processedAt),

      this.db.prepare(`
        UPDATE payment_orders
        SET status = 'EXPIRED', updated_at = ?
        WHERE order_id = ? AND status = 'PENDING'
          AND expires_at IS NOT NULL AND expires_at <= ?
          AND EXISTS (
            SELECT 1 FROM payment_webhook_events
            WHERE provider = ? AND provider_event_id = ? AND processing_status = 'RECEIVED'
          )
      `).bind(processedAt, order.orderId, processedAt, providerId, event.providerEventId),

      this.db.prepare(event.eventType === 'PAYMENT_SUCCEEDED' ? `
        UPDATE payment_orders
        SET status = 'PAID', updated_at = ?
        WHERE order_id = ? AND status = 'PENDING'
          AND (expires_at IS NULL OR expires_at > ?)
          AND EXISTS (
            SELECT 1 FROM payment_webhook_events
            WHERE provider = ? AND provider_event_id = ? AND processing_status = 'RECEIVED'
          )
      ` : `
        UPDATE payment_orders
        SET status = 'FAILED', updated_at = ?
        WHERE order_id = ? AND status = 'PENDING'
          AND (expires_at IS NULL OR expires_at > ?)
          AND EXISTS (
            SELECT 1 FROM payment_webhook_events
            WHERE provider = ? AND provider_event_id = ? AND processing_status = 'RECEIVED'
          )
      `).bind(processedAt, order.orderId, processedAt, providerId, event.providerEventId),
    ];

    if (event.eventType === 'PAYMENT_SUCCEEDED') {
      statements.push(this.db.prepare(`
        INSERT INTO subscriptions (
          subscription_id, user_id, plan_tier, status,
          current_period_start, current_period_end, created_at
        )
        SELECT
          ?, o.user_id, o.plan_tier, 'ACTIVE',
          COALESCE((
            SELECT MAX(s.current_period_end)
            FROM subscriptions s
            WHERE s.user_id = o.user_id
              AND s.status = 'ACTIVE'
              AND s.current_period_end > ?
          ), ?),
          strftime('%Y-%m-%dT%H:%M:%fZ', COALESCE((
            SELECT MAX(s.current_period_end)
            FROM subscriptions s
            WHERE s.user_id = o.user_id
              AND s.status = 'ACTIVE'
              AND s.current_period_end > ?
          ), ?), '+' || ? || ' seconds'),
          ?
        FROM payment_orders o
        WHERE o.order_id = ? AND o.status = 'PAID'
          AND EXISTS (
            SELECT 1 FROM payment_webhook_events
            WHERE provider = ? AND provider_event_id = ? AND processing_status = 'RECEIVED'
          )
        ON CONFLICT(subscription_id) DO NOTHING
      `).bind(
        subscriptionId, processedAt, processedAt, processedAt, processedAt, periodSeconds,
        processedAt, order.orderId, providerId, event.providerEventId,
      ));
    }

    statements.push(this.db.prepare(`
      UPDATE payment_webhook_events
      SET processing_status = CASE
            WHEN EXISTS (
              SELECT 1 FROM payment_orders o
              WHERE o.order_id = ?
                AND ((? = 'PAYMENT_SUCCEEDED' AND o.status = 'PAID')
                  OR (? = 'PAYMENT_FAILED' AND o.status = 'FAILED'))
            ) THEN 'APPLIED'
            ELSE 'REJECTED'
          END,
          processed_at = ?
      WHERE provider = ? AND provider_event_id = ? AND processing_status = 'RECEIVED'
    `).bind(
      order.orderId, event.eventType, event.eventType, processedAt,
      providerId, event.providerEventId,
    ));

    const results = await this.db.batch(statements);
    for (const result of results) assertD1Success(result);

    if ((results[0]?.meta?.changes ?? 0) === 0) {
      return { outcome: 'DUPLICATE', orderId: order.orderId };
    }

    const eventRow = await this.db.prepare(`
      SELECT processing_status AS processingStatus
      FROM payment_webhook_events
      WHERE provider = ? AND provider_event_id = ?
    `).bind(providerId, event.providerEventId)
      .first<{ processingStatus: 'RECEIVED' | 'APPLIED' | 'REJECTED' }>();

    if (eventRow?.processingStatus !== 'APPLIED') {
      return { outcome: 'REJECTED', orderId: order.orderId };
    }
    return {
      outcome: 'APPLIED',
      orderId: order.orderId,
      orderStatus: event.eventType === 'PAYMENT_SUCCEEDED' ? 'PAID' : 'FAILED',
    };
  }
}
