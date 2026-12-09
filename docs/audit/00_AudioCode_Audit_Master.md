# AudioCode Audit Master — Progress Ledger

**مخزن:** `bijanbijane/Audiocode`  
**مرجع تخصصی مرحلهٔ ۰۱:** `01_GitHub_Repository_and_Branches.md`  
**یادداشت:** فایل مادر کامل خارج از این کلون آپلود نشده بود؛ این ledger فقط وضعیت Discovery و پیشرفت اصلاح‌های کد را ثبت می‌کند.

## Discovery — تثبیت وضعیت مخزن (Cloud, 2026-12-09)

| مورد | مقدار مشاهده‌شده | حکم |
|---|---|---|
| Live default branch | `main` | تأیید |
| Live HEAD `main` | `14f6bb6ef3a944e851fca23a43c18109394a9912` | یک commit جلوتر از baseline ممیزی `08647715...` |
| Live branches | `main`, `fix/browser-asr-missing-model-preflight` (`401eaa8...`) | ۲ شاخه |
| Open PRs | ۰ | تأیید |
| Cloud clone HEAD | برابر `origin/main` (`14f6bb6...`) | AUD-01-001 برای این محیط بسته شد |
| Fetch refspec (cloud) | `+refs/heads/*:refs/remotes/origin/*` | AUD-01-002 برای این محیط بسته شد |
| حذف/ادغام/force-push | انجام نشد | رعایت اصل ایمنی |

### یافته‌های AUD-01 که در این محیط قابل بستن نبودند

- AUD-01-003 / AUD-01-004 / AUD-01-005: متعلق به clone مک و worktreeهای محلی کاربر هستند؛ در کلون کلود موجود نیستند و بدون snapshot محلی دست نخورده‌اند.
- AUD-01-R2-003: **closed-with-workaround** — علت تأیید شد: annotation گیت‌هاب Actions می‌گوید jobs به‌خاطر failed account payments / spending limit start نمی‌شوند (`The job was not started because recent account payments have failed or your spending limit needs to be increased.`). تا رفع billing، جایگزین محلی: `node scripts/verify-handoff-workflow-security.mjs && node scripts/verify-actions-pinned.mjs` (جزئیات: `scripts/verify-ci-billing-workaround.md`).

## Remediation progress

| Finding | اقدام کد | وضعیت | شواهد |
|---|---|---|---|
| AUD-01-R2-002 | حذف `contents/write` و `pull-requests/write` از handoff؛ `persist-credentials: false`؛ allowlist میزبان bundle | اصلاح‌شده در شاخهٔ کاری | `.github/workflows/avp-engine02-03-handoff-import.yml` + `scripts/verify-handoff-workflow-security.mjs` |
| AUD-01-R2-009 | تغییر نام job از «open a draft PR» به verify/import/check | اصلاح‌شده | همان workflow |
| AUD-01-R2-003 | ثبت blocker billing Actions و جایگزین verify محلی | closed-with-workaround | `scripts/verify-ci-billing-workaround.md` |
| AUD-01-R2-010 | pin همهٔ `uses: …@vN` به SHA کامل در تمام workflowها | اصلاح‌شده | `scripts/verify-actions-pinned.mjs` |
| AUD-01-R2-013 | حذف branchهای تاریخی از triggerهای push/PR | اصلاح‌شده | فقط `main` (+ اختیاری `fix/browser-asr-missing-model-preflight`) |

## Phase B — AC-02 architecture remediation

**Commit بستهٔ حیاتی:** `dc5e8e02403d710ea6a469a839b6780048f15539` روی `cursor/audit-handoff-workflow-hardening-f277`  
**Verify:** `npx tsx --test src/hamta/AsrToHamtaEvidenceHandoff.test.ts src/asr-core/AuthoritativeAsrPathBoundary.test.ts` + `npx tsc --noEmit` + HamtaBenchmarkSuite (pass)

| Finding | اقدام کد | وضعیت | شواهد |
|---|---|---|---|
| AC-02-003 | handoff شواهد فریم ASR→HAMTA + wire worker→Studio | اصلاح‌شده | `AsrToHamtaEvidenceHandoff.ts`, worker/client, `BrowserOnnxAsrRuntimeAdapter`, App · `dc5e8e0` |
| AC-02-004 | provenance واقعی (`ASR_FRAME_LOGPROBS` / `USER_LOADED_CTC`)؛ ممنوعیت ساخت از ysLogProbs | اصلاح‌شده | همان + `rejectYsLogProbsAsCtcFrames` · `dc5e8e0` |
| AC-02-005 | CTC بدون materialize کامل PCM + VAD پنجره‌ای | اصلاح‌شده | `HamtaAlignmentEngine` + Studio bounded path · `dc5e8e0` |
| AC-02-001 | مرز مسیر authoritative ASR | شروع معنادار | `AuthoritativeAsrPathBoundary.ts` · `dc5e8e0` |
| AC-02-002 | استخراج orchestration هم‌ترازی از App | شروع معنادار | `studio/applyHamtaToAsrTokens.ts` · `dc5e8e0` |
| AC-02-006 | شکستن بخشی از composition سرور | شروع معنادار | `SandboxStudioAccessMiddleware.ts` · `dc5e8e0` |

## Next (خارج از این نوبت)

1. رفع billing / spending limit گیت‌هاب تا Actions دوباره jobها را start کند.
2. Snapshot کار منتشرنشده روی مک (backup / Momentic / debug worktree).
3. سیاست branch protection از مسیر UI/دسترسی مجاز.
4. دوخت CTC چندپنجره‌ای برای فایل‌های بلند (فعلاً فقط single-window auto-handoff).
