/**
 * Provider-neutral payment boundary for AudioCode's future Cloudflare Platform Worker.
 *
 * This module deliberately contains no gateway implementation. A provider adapter
 * must be added only after the owner selects a provider and its official webhook
 * verification contract is reviewed.
 */

export type PaymentPlanTier = 'PRO_MONTHLY' | 'PRO_ANNUAL' | 'STUDIO_ENTERPRISE';

export type VerifiedPaymentEventType =
  | 'PAYMENT_SUCCEEDED'
  | 'PAYMENT_FAILED'
  | 'PAYMENT_REFUNDED';

export interface PaymentOrderForProvider {
  /** Server-generated immutable order ID; never accept a browser-generated value as authority. */
  readonly orderId: string;
  readonly provider: string;
  readonly planTier: PaymentPlanTier;
  readonly amountMinorUnits: number;
  readonly currency: string;
  readonly description: string;
  readonly successReturnUrl: string;
  readonly cancelReturnUrl: string;
  /** Set only when reconciling an order after checkout creation. */
  readonly providerCheckoutId?: string;
}

export interface ProviderCheckoutSession {
  readonly providerCheckoutId: string;
  readonly checkoutUrl: string;
  readonly expiresAtUnixMs: number;
}

export interface VerifiedProviderPaymentEvent {
  readonly provider: string;
  /** Stable provider event ID used for webhook idempotency. */
  readonly providerEventId: string;
  readonly eventType: VerifiedPaymentEventType;
  /** Must resolve to an existing server-created payment order. */
  readonly merchantOrderId: string;
  readonly providerPaymentId: string;
  /** Present when the provider event carries the original checkout-session reference. */
  readonly providerCheckoutId?: string;
  readonly amountMinorUnits: number;
  readonly currency: string;
  readonly occurredAtUnixMs: number;
}

export interface PaymentProvider {
  /** Stable internal provider key, e.g. a future adapter's canonical identifier. */
  readonly id: string;

  createCheckout(order: PaymentOrderForProvider): Promise<ProviderCheckoutSession>;

  /**
   * Verify the provider's signature against the exact raw request bytes before
   * parsing/normalizing the payload. Reject invalid signatures, stale timestamps,
   * malformed events and unsupported event types. Never trust parsed JSON alone.
   */
  verifyWebhook(input: {
    readonly rawBody: Uint8Array;
    readonly headers: Headers;
    readonly receivedAtUnixMs: number;
  }): Promise<VerifiedProviderPaymentEvent>;
}

export class PaymentProviderRegistry {
  private readonly providers = new Map<string, PaymentProvider>();

  register(provider: PaymentProvider): void {
    const id = provider.id.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{1,31}$/.test(id)) {
      throw new Error('PAYMENT_PROVIDER_ID_INVALID');
    }
    if (this.providers.has(id)) {
      throw new Error('PAYMENT_PROVIDER_ALREADY_REGISTERED');
    }
    this.providers.set(id, provider);
  }

  get(id: string): PaymentProvider {
    const provider = this.providers.get(id.trim().toLowerCase());
    if (!provider) throw new Error('PAYMENT_PROVIDER_NOT_CONFIGURED');
    return provider;
  }

  listIds(): readonly string[] {
    return Object.freeze([...this.providers.keys()].sort());
  }
}

/**
 * Reconcile a cryptographically verified provider event against the immutable
 * server-side order snapshot. Provider payloads never set userId, plan, price,
 * currency, or entitlement expiry.
 */
export function assertPaymentEventMatchesOrder(
  event: VerifiedProviderPaymentEvent,
  order: Pick<PaymentOrderForProvider, 'orderId' | 'provider' | 'amountMinorUnits' | 'currency' | 'providerCheckoutId'>,
): void {
  if (
    !event ||
    typeof event.provider !== 'string' ||
    event.provider.trim().toLowerCase() !== order.provider.trim().toLowerCase() ||
    (event.eventType !== 'PAYMENT_SUCCEEDED' &&
      event.eventType !== 'PAYMENT_FAILED' &&
      event.eventType !== 'PAYMENT_REFUNDED') ||
    typeof event.providerEventId !== 'string' ||
    event.providerEventId.trim().length === 0 ||
    typeof event.merchantOrderId !== 'string' ||
    event.merchantOrderId !== order.orderId ||
    typeof event.providerPaymentId !== 'string' ||
    event.providerPaymentId.trim().length === 0 ||
    (order.providerCheckoutId != null &&
      event.providerCheckoutId !== order.providerCheckoutId) ||
    !Number.isSafeInteger(order.amountMinorUnits) ||
    order.amountMinorUnits <= 0 ||
    !Number.isSafeInteger(event.amountMinorUnits) ||
    event.amountMinorUnits !== order.amountMinorUnits ||
    typeof event.currency !== 'string' ||
    event.currency.trim().toUpperCase() !== order.currency.trim().toUpperCase() ||
    !Number.isSafeInteger(event.occurredAtUnixMs) ||
    event.occurredAtUnixMs <= 0
  ) {
    throw new Error('PAYMENT_EVENT_ORDER_MISMATCH');
  }
}
