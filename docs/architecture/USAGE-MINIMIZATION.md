# Usage Minimization & Retention (AC-10-011)

## Separation

- **Billing/entitlement aggregates** use allowlisted fields only (`event_type`, `quantity`, `duration_ms`, `app_version`, `platform`, `idempotency_key`).
- **Product analytics** is a separate path and requires explicit consent. Persisted opt-out (`avapardaz.usage.analytics.optOut`) blocks analytics egress.

## Denylist

Never include on the default billing path: project/audio/transcript identifiers, file paths/names, speaker/utterance ids, hypotheses, or corrections.

## Retention

Usage events are retained for **90 days**. Cleanup/expiry is enforceable via `isUsageEventExpired` and scheduled purge of aged rows.
