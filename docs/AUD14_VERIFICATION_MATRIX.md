# AUD-14 Verification Matrix

**Path 002:** **B** (App-only / no organic acquisition site — ADR-014)  
**Effect on 005/006/007:** CSR app shell OK as non-indexable; OG image + JSON-LD **N/A** under Path B.

Base: `origin/main` · Branch: `cursor/aud-14-seo-visibility-601f`

| ID | Path(A/B/N/A) | Red check | Fix files | Test/command | Result | Acceptance proof |
|---|---|---|---|---|---|---|
| 013 | policy | stale SHA fails | `Aud14StagingFreshness.ts`, `scripts/check-staging-freshness.mjs`, `docs/ops/STAGING_FRESHNESS_POLICY.md` | `npm run test:seo` | PASS | stale ≠ current-main; no SEO prove claim |
| 014 | provenance | missing gitSha fails | `Aud14ReleaseManifestProvenance.ts`, `vite.config.ts` | same | PASS | gitSha + lock digest + manifestDigest |
| 012 | parity | matrix mismatch fails | `Aud14RouteContracts.ts` | same | PASS | same-SHA classifier parity |
| 002 | **B** | public allowlist empty | `ADR-014-…`, `Aud14SeoPolicy.ts` | same | PASS | Path B ADR + empty sitemap URLs |
| 004 | noindex | app routes noindex | `index.html`, Worker `X-Robots-Tag` | same | PASS | meta + header noindex |
| 010 | allowlist | public allowlist `[]` | `Aud14SeoPolicy.ts` | same | PASS | only empty public allowlist |
| 001 | discovery | robots/sitemap ≠ HTML | `public/robots.txt`, `public/sitemap.xml`, CF Worker | same + vitest CF | PASS | text/plain + application/xml |
| 008 | 404 | unknown → 404/not-found | Worker, `studioRouter`, `App.tsx`, `server.ts` | same | PASS | HTTP 404 or client not-found |
| 003 | meta | unique Path B copy | `index.html` | same | PASS | title/description/canonical/robots |
| 005 | B | ADR + noscript H1 | ADR-014, `index.html` | same | PASS | non-indexable CSR + noscript |
| 009 | claims | Audition-first/BLOCKED | `index.html`, `manifest.webmanifest` | same | PASS | copy aligned to README |
| 006 | **N/A (B)** | ADR N/A | ADR-014 | same | PASS | no public share page claimed |
| 007 | **N/A (B)** | ADR N/A | ADR-014 | same | PASS | no fabricated schema |
| 011 | e2e | suite gated | `e2e/seo-crawler-contracts.pw.ts`, `test:seo` / `test:e2e:seo` | `npm run test:seo` | PASS | crawler asserts + package scripts |

Commands:

```bash
npm run test:seo
# optional Playwright (needs browser):
npm run test:e2e:seo
```
