# AUD-01-R2-003 — CI billing blocker (closed-with-workaround)

## Status

**closed-with-workaround**

GitHub Actions annotations report that jobs do not start because account payments
have failed or the spending limit needs to be increased:

> The job was not started because recent account payments have failed or your
> spending limit needs to be increased.

Remote CI on `main` therefore cannot be used as the primary verifier until
billing/spending limits are restored on the GitHub account/org.

## Local reproduction / security gate substitute

Until Actions runners accept jobs again, validate the AUD-01 workflow hardening
locally:

```bash
node scripts/verify-handoff-workflow-security.mjs && node scripts/verify-actions-pinned.mjs
```

Expected: both scripts exit 0 and print OK messages.
