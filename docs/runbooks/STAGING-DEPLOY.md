# Staging Deploy Runbook (AC-11-010)

## Official path

1. Prefer GitHub Actions: `.github/workflows/audiocode-staging-deploy.yml` (`workflow_dispatch`) with Environment **`staging`**.
2. Credential: `CLOUDFLARE_API_TOKEN` **name only** in GitHub Environment secrets (least privilege: Workers Scripts Edit + D1 read for smoke). Never commit token values. Never paste OAuth browser tokens into the repository.
3. Pipeline order: install frozen → typecheck → contract tests → `build:cloudflare` → wrangler **dry-run** → smoke existing Staging (read-only) → require token → deploy backend → smoke → deploy frontend.
4. Provenance: build must embed `gitSha` / `lockfileDigest` (AC-11-001). Deploy annotation from `node scripts/wrangler-deploy-annotation.mjs dist-cloudflare/release-manifest.json`.
5. Approval: GitHub Environment protection rules should require a reviewer before deploy steps that need the token.

## Fail-closed without credential

If `CLOUDFLARE_API_TOKEN` is absent, the workflow must fail at the dedicated credential gate **after** dry-run/contracts succeed. That still proves CI reproducibility; live deploy resumes after secret is installed in the Environment.

## Local OAuth

Local Wrangler OAuth is an emergency break-glass only. Record the commit SHA and buildId in the ops log; do not treat it as the primary path.
