# AudioCode Payment Provider Boundary

Status: provider-neutral foundation only. No payment provider is selected or enabled.

## Scope

This layer prepares the payment integration without coupling AudioCode to a gateway. The future Cloudflare Platform Worker will own checkout creation, webhook verification, payment reconciliation, and subscription entitlement changes. The browser only receives a provider-hosted checkout URL and may display the return result; it is never authoritative for payment state.

The TypeScript contract is in `provider-contract.ts`. It defines the adapter boundary and a strict reconciliation check. It intentionally contains no provider SDK, credentials, live endpoint, or default gateway. The existing Fastify `/api/v1/payments/webhook` handler is legacy generic HMAC code, not a selected provider adapter; do not treat it as a production-ready provider integration or expose it as the future Worker webhook route.

## Required lifecycle

1. The authenticated user requests a plan using a server-owned plan/price catalog.
2. The backend creates a `PENDING` `payment_orders` row with a server-generated order ID and a unique per-user idempotency key. Amount, currency, plan, and user ownership are immutable order facts.
3. The selected adapter creates a provider checkout session from that order. Only the provider checkout ID and validated HTTPS checkout URL are persisted/returned.
4. A browser return URL is informational only. It must never activate a subscription.
5. The provider webhook is read as raw bytes. The adapter verifies the provider's documented signature scheme, timestamp/replay window, and event shape before returning a normalized verified event.
6. The platform resolves the event's merchant order ID to the existing order and checks provider, checkout/payment reference, exact amount, and currency against stored values. Client-supplied user, plan, amount, price, or expiry values are never accepted as authority.
7. In one D1 transactional batch, the platform claims the unique `(provider, provider_event_id)`, transitions the order, and creates/extends the subscription from the stored order and server-side plan policy. A duplicate event is a no-op.
8. Refunds/reversals must reference the original order/payment and apply an explicit full/partial-refund policy. They must not cancel every subscription belonging to a user.

## Invariants

- The provider ID is a stable internal identifier, not an arbitrary value from the request body.
- Provider secrets and signing keys exist only as Worker secrets; never in Vite variables, source files, logs, or D1.
- Verify signatures over the exact raw body bytes required by the provider. Do not sign/verify re-serialized JSON.
- Enforce provider-specific timestamp tolerance and replay protection where supported.
- Use constant-time signature comparison where the provider scheme requires a shared-secret MAC.
- Persist only event ID, payload SHA-256, processing outcome, timestamps, and the minimum provider references required for reconciliation. Do not store raw webhook payloads.
- Enforce exact amount/currency/order matching. Use integer minor units; never floating-point money.
- Make event ingestion and entitlement mutation atomic and idempotent.
- Never infer subscription duration from browser input or an untrusted provider event. Use a server-owned plan catalog and an explicit renewal/extension policy.
- Reject unsupported event types and unknown providers with fail-closed responses.
- Keep audio, transcripts, project files, model assets, render output, and local filesystem paths outside this service.

## Existing D1 mapping

- `payment_orders`: internal order, user ownership, provider, checkout reference, plan, amount, currency, status, idempotency key, expiry.
- `payment_webhook_events`: unique provider event identity, payload digest, processing state, receipt/processing timestamps.
- `subscriptions`: entitlement state, period start/end.
- `offline_license_leases`: existing signed offline entitlement lifecycle; a payment event must not bypass the existing Ed25519 trust-root/key-version contract.

The existing D1 schema is sufficient for the initial provider-neutral order and webhook ledger. Do not add provider-specific columns or apply a production migration until a concrete provider contract demonstrates the need.

## Activation gates

The following remain intentionally disabled until provider selection and implementation:

- Provider adapter and official SDK/API integration.
- Checkout creation endpoint.
- Provider webhook endpoint and signature verification.
- Refund/dispute handling and reconciliation jobs.
- Live price catalog and currency/region policy.
- Production provider secrets and live transactions.

A provider selection must establish supported merchant country, settlement currency, subscription/recurring support (if needed), refund/dispute semantics, webhook signature/retry behavior, API availability, and test/sandbox facilities. No provider-specific behavior is assumed by this foundation.
