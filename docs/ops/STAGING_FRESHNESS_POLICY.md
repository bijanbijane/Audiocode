# Staging Freshness Policy (AUD-14 / AC-14-013)

## Separation of concerns

| Layer | Meaning | Must not be confused with |
|---|---|---|
| **Source audited** | Git commit SHA under review on `main` or an approved release-candidate branch | A deployed Worker |
| **Artifact deployed** | Build/Worker version actually running on Staging (must embed `gitSha` in `release-manifest.json`) | Current `main` tip |
| **Production deployed** | Unverified in AUD-14; out of scope unless a Production hostname is proven | Staging |

**Rule:** Staging must never be cited as proof that current-main SEO is correct unless the
deployed Staging `gitSha` equals the exact current-main SHA **or** an explicitly approved
release-candidate SHA listed in `docs/ops/staging-freshness-allowlist.json`.

## Policy

1. Maximum allowed divergence: **0 commits** unless the SHA is on the allowlist as an RC.
2. CI/check: `node scripts/check-staging-freshness.mjs` compares fixture/deployed manifest
   `gitSha` against expected policy SHA and fails when stale.
3. Until a fresh Staging deploy matching current-main (or an approved RC) exists, reports must
   state: **policy+gate ready; Staging does not prove current-main SEO**.

## Runbook

1. Build frontend for Staging with provenance (`gitSha`, lock digest) in `release-manifest.json`.
2. Deploy only `audiocode-frontend-staging` (never Production configs).
3. Fetch `https://<staging>/release-manifest.json` and run the freshness check against
   `origin/main` SHA (or approved RC).
4. Record source audited ≠ artifact deployed ≠ Production separately in the deploy note.
