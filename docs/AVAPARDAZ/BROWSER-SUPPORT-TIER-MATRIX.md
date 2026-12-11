# Browser Support-Tier Matrix (AC-08-008)

**Document version:** 2026-12-10  
**Commit SHA:** see `scripts/check-browser-capability-matrix.mjs` / git HEAD at verification  
**Product:** Avapardaz AudioCode Studio (local-first)

## Support tiers

| Tier | Meaning |
| --- | --- |
| `implemented` | Code paths exist in repo |
| `installable` | Dependencies present (`package.json`) |
| `runtime-ready` | Dev/prod server can serve required assets |
| `inference-verified` | Automated or recorded local inference evidence |
| `release-qualified` | Smoke + matrix gate satisfied for release |

## Committed browser targets

| Browser | Tier commitment | Automated smoke | Physical-device gate |
| --- | --- | --- | --- |
| Chromium Desktop | `release-qualified` target | Playwright project `chromium-desktop` — **REQUIRED** | Optional |
| Firefox Desktop | `runtime-ready` when Playwright Firefox available | Playwright project `firefox-desktop` when browser binary present; else **NOT RUN** | Checklist below |
| WebKit / Safari Desktop | `implemented` / physical qualification | Playwright project `webkit-desktop` when binary present; else **NOT RUN** | **REQUIRED** before claiming Safari support |
| Mobile Safari / iOS | not release-qualified | none | **REQUIRED** / status **NOT RUN** until hardware lab |

## Smoke coverage (minimum)

Each automated smoke must assert:

1. Storage capability probe (OPFS or memory fallback)
2. Dedicated Worker constructible
3. WebAssembly instantiate smoke
4. Audio decode path (`AudioContext` / fixture decode)
5. Local request lifecycle (`/api/v1/asr-core/health` or equivalent)

## Physical-device gate checklist (Safari / WebKit)

Status: **NOT RUN** (no Safari runner in this CI image)

- [ ] Cold load studio shell
- [ ] OPFS or documented fallback
- [ ] Service Worker `/sw.js` register (prod)
- [ ] `/ort/` ORT asset load with integrity
- [ ] Short-clip local inference after model verify

Until this gate is **PASS**, do **not** advertise Safari as release-qualified.
