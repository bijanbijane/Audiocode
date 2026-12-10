/**
 * AC-09-006: Sandbox HMAC payment provider adapter (executable offline).
 */

import type {
  PaymentOrderForProvider,
  PaymentProvider,
  ProviderCheckoutSession,
  VerifiedProviderPaymentEvent,
} from './provider-contract';

function toHex(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function hmacSha256Hex(secret: string, message: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const copy = new Uint8Array(message.byteLength);
  copy.set(message);
  const sig = await crypto.subtle.sign('HMAC', key, copy);
  return toHex(sig);
}

export class SandboxHmacPaymentProvider implements PaymentProvider {
  readonly id = 'sandbox-hmac';

  constructor(private readonly webhookSecret: string) {
    if (!webhookSecret || webhookSecret.length < 16) {
      throw new Error('SANDBOX_WEBHOOK_SECRET_INVALID');
    }
  }

  async createCheckout(order: PaymentOrderForProvider): Promise<ProviderCheckoutSession> {
    const providerCheckoutId = `chk_${order.orderId}`;
    return {
      providerCheckoutId,
      checkoutUrl: `https://sandbox.local/checkout/${providerCheckoutId}?order=${encodeURIComponent(order.orderId)}`,
      expiresAtUnixMs: Date.now() + 30 * 60_000,
    };
  }

  async verifyWebhook(input: {
    readonly rawBody: Uint8Array;
    readonly headers: Headers;
    readonly receivedAtUnixMs: number;
  }): Promise<VerifiedProviderPaymentEvent> {
    const signature = input.headers.get('x-sandbox-signature') ?? '';
    const expected = await hmacSha256Hex(this.webhookSecret, input.rawBody);
    if (!signature || signature.toLowerCase() !== expected.toLowerCase()) {
      throw new Error('PAYMENT_WEBHOOK_SIGNATURE_INVALID');
    }
    const parsed = JSON.parse(new TextDecoder().decode(input.rawBody)) as Record<string, unknown>;
    const eventType = String(parsed.eventType ?? '');
    if (
      eventType !== 'PAYMENT_SUCCEEDED' &&
      eventType !== 'PAYMENT_FAILED' &&
      eventType !== 'PAYMENT_REFUNDED'
    ) {
      throw new Error('PAYMENT_WEBHOOK_EVENT_UNSUPPORTED');
    }
    const amountMinorUnits = Number(parsed.amountMinorUnits);
    if (!Number.isSafeInteger(amountMinorUnits) || amountMinorUnits <= 0) {
      throw new Error('PAYMENT_WEBHOOK_AMOUNT_INVALID');
    }
    return {
      provider: this.id,
      providerEventId: String(parsed.providerEventId ?? ''),
      eventType,
      merchantOrderId: String(parsed.merchantOrderId ?? ''),
      providerPaymentId: String(parsed.providerPaymentId ?? ''),
      providerCheckoutId: parsed.providerCheckoutId
        ? String(parsed.providerCheckoutId)
        : undefined,
      amountMinorUnits,
      currency: String(parsed.currency ?? 'IRR').toUpperCase(),
      occurredAtUnixMs: Number(parsed.occurredAtUnixMs ?? input.receivedAtUnixMs),
    };
  }

  /** Test helper: sign a webhook body. */
  async sign(rawBody: Uint8Array): Promise<string> {
    return hmacSha256Hex(this.webhookSecret, rawBody);
  }
}
