/**
 * AC-09-006: Checkout + Webhook HTTP handlers over D1PaymentLedger + Sandbox provider.
 */

import { D1PaymentLedger, type D1Database, type PaymentEntitlementPolicy } from './d1-payment-ledger';
import { SandboxHmacPaymentProvider } from './sandbox-hmac-provider';
import { assertPaymentEventMatchesOrder } from './provider-contract';

const DEFAULT_ENTITLEMENT: PaymentEntitlementPolicy = {
  periodSecondsByPlan: {
    PRO_MONTHLY: 30 * 24 * 3600,
    PRO_ANNUAL: 365 * 24 * 3600,
    STUDIO_ENTERPRISE: 365 * 24 * 3600,
  },
};

export interface PaymentHttpEnv {
  readonly DB: D1Database;
  readonly PAYMENT_WEBHOOK_SECRET: string;
}

export async function handleCreateCheckout(params: {
  readonly env: PaymentHttpEnv;
  readonly userId: string;
  readonly body: {
    readonly planTier: 'PRO_MONTHLY' | 'PRO_ANNUAL' | 'STUDIO_ENTERPRISE';
    readonly amountMinorUnits: number;
    readonly currency: string;
    readonly idempotencyKey: string;
  };
}): Promise<Response> {
  const ledger = new D1PaymentLedger(params.env.DB);
  const provider = new SandboxHmacPaymentProvider(params.env.PAYMENT_WEBHOOK_SECRET);
  const orderId = `ord_${crypto.randomUUID().replace(/-/g, '').slice(0, 24)}`;
  const expiresAt = new Date(Date.now() + 30 * 60_000).toISOString();
  const order = await ledger.createPendingOrder({
    userId: params.userId,
    orderId,
    provider: provider.id,
    planTier: params.body.planTier,
    amountMinorUnits: params.body.amountMinorUnits,
    currency: params.body.currency,
    idempotencyKey: params.body.idempotencyKey,
    expiresAt,
  });
  const session = await provider.createCheckout({
    orderId: order.orderId,
    provider: provider.id,
    planTier: order.planTier,
    amountMinorUnits: order.amountMinorUnits,
    currency: order.currency,
    description: `Avapardaz ${order.planTier}`,
    successReturnUrl: 'https://studio.local/billing/success',
    cancelReturnUrl: 'https://studio.local/billing/cancel',
  });
  const attached = await ledger.attachCheckoutSession(order.orderId, session);
  return Response.json({
    ok: true,
    order: attached,
    checkout: session,
  });
}

export async function handlePaymentWebhook(params: {
  readonly env: PaymentHttpEnv;
  readonly rawBody: Uint8Array;
  readonly headers: Headers;
}): Promise<Response> {
  const provider = new SandboxHmacPaymentProvider(params.env.PAYMENT_WEBHOOK_SECRET);
  const ledger = new D1PaymentLedger(params.env.DB);
  let event;
  try {
    event = await provider.verifyWebhook({
      rawBody: params.rawBody,
      headers: params.headers,
      receivedAtUnixMs: Date.now(),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return Response.json({ ok: false, error: msg }, { status: 401 });
  }

  const order = await ledger.getOrder(event.merchantOrderId);
  if (!order) {
    return Response.json({ ok: false, error: 'PAYMENT_ORDER_NOT_FOUND' }, { status: 404 });
  }
  try {
    assertPaymentEventMatchesOrder(event, {
      orderId: order.orderId,
      provider: order.provider,
      amountMinorUnits: order.amountMinorUnits,
      currency: order.currency,
      providerCheckoutId: order.providerCheckoutId ?? undefined,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return Response.json({ ok: false, error: msg }, { status: 409 });
  }

  const payloadSha256 = await (await import('./d1-payment-ledger')).sha256Hex(params.rawBody);
  const result = await ledger.processVerifiedEvent(
    event,
    payloadSha256,
    new Date().toISOString(),
    DEFAULT_ENTITLEMENT,
  );
  return Response.json({ ok: true, result });
}
