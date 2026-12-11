# HAMTA CTC handoff — Merge + Staging deploy plan (awaiting approval)

**Status:** READY FOR APPROVAL — do **not** execute until explicit user approval.  
**Production:** out of scope; do not deploy Production configs.

---

## Exact source commit (feature branch tip after this slice)

Merge candidate branch: `cursor/hamta-precision-e70d`  
At approval time: `git fetch origin && git rev-parse origin/cursor/hamta-precision-e70d` (do not merge a stale local tip).

Functional validation SHA: `24c8579f4cd20c8219ee419c854dffcbd4689992` (`fix(hamta): prove FastConformer CTC WORD_LEVEL and session capability`)  
Base handoff fix: `92386b045c49823b1c028488be8c19a3af802251`

## Current `main` HEAD (fetched)

`df85f7df32b94f7d85fef97ad03817b4c9edebe2` — `fix(e2e): harden Studio chromium gates after hub-first Studio open`

## Exact Staging resources

| Resource | Value |
|---|---|
| Frontend Worker | `audiocode-frontend-staging` |
| Frontend URL | https://audiocode-frontend-staging.bijanbijane-1.workers.dev |
| Frontend config | `cloudflare/frontend/wrangler.staging.toml` |
| Backend Worker | `audiocode-backend-staging` |
| Backend URL | https://audiocode-backend-staging.bijanbijane-1.workers.dev |
| Backend config | `cloudflare/backend/wrangler.staging.toml` |
| D1 | `audiocode-staging-db` (`bdfee758-d69a-4242-99bf-c27b283396b6`) |
| Deploy automation | `.github/workflows/audiocode-staging-deploy.yml` on **push to `main`** |
| Freshness check | `node scripts/check-staging-freshness.mjs --expected <mainSha> --deployed <manifest.gitSha>` |

Last documented live Staging SHA (may lag): see `cloudflare/STAGING.md` (previously `90ba43a…` / tip notes). Re-verify `/healthz` + `release-manifest.json` after deploy.

**Do not use** Production `wrangler.toml` files.

---

## Build and test evidence (this agent run)

| Gate | Result |
|---|---|
| Real Shenava FC → CTC → HAMTA `WORD_LEVEL` + Studio delete/undo | **PASS** |
| Fallback multi-window / Sherpa / missing / invalid CTC | **PASS** |
| Session vs product capability (`supportsWordTimestamps` stays false) | **PASS** |
| Related unit suite (handoff, studio, word deletion, precision cut, …) | **PASS** (56/56) |
| `npm run typecheck` | **PASS** |
| `npm run build` (Vite) | **PASS** |
| `npm run build:cloudflare` + browser bundle guard | **PASS** |
| Human-gold 99% Persian corpus | **BLOCKED** (no independent gold set) |

## Expected behavior after Staging deploy

1. Product onboarding still states word timestamps are **not** a production guarantee (`supportsWordTimestamps: false`).
2. Browser FastConformer **single-window** jobs that emit verified `ASR_FRAME_LOGPROBS` feed primary HAMTA → session `WORD_LEVEL` with acoustic sample/flick bounds; honesty notice attributes **ASR CTC handoff**.
3. Multi-window FC, Native Sherpa, missing/invalid CTC stay **segment-level** (no fabricated frames).
4. Studio: word select/playback cut, soft-delete, neighbor preservation, undo/redo continue to use timed tokens when WORD_LEVEL.

## Merge procedure (only after approval)

```bash
# On an approved machine with GitHub access:
git fetch origin
git checkout main
git pull origin main
git merge --no-ff cursor/hamta-precision-e70d -m "Merge HAMTA CTC handoff + session capability (Staging)"
# Resolve conflicts if any; re-run typecheck + focused hamta/studio tests
git push origin main
```

Pushing `main` triggers Staging deploy workflow. Confirm:

1. Workflow success for frontend + backend staging Workers.
2. `GET` frontend `/healthz` and backend `/healthz`.
3. `release-manifest.json` `gitSha` === new `main` tip (`check-staging-freshness.mjs`).
4. Optional: headed Studio smoke — single-window FC → WORD_LEVEL honesty; multi-window → segment honesty.

## Rollback procedure

1. **Git:** `git revert -m 1 <mergeCommit>` on `main` and push (or hard-reset only if explicitly approved and no others have pulled).
2. **Workers:** re-deploy previous known-good Staging versions via wrangler/GitHub Actions from prior `main` SHA; do **not** touch Production Workers.
3. **D1:** this slice does not require new migrations; no DB rollback expected. If a future migration ships, restore from Staging backup policy before schema changes.
4. Verify freshness gate against rolled-back SHA; confirm `/healthz`.

## Explicit stops

- No merge / no Staging deploy until the user approves this plan.
- No Production deploy.
- No claim of human-gold 99% qualification.
