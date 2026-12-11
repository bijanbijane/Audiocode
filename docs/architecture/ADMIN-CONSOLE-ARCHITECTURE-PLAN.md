# طرح معماری و برنامه اجرایی پنل مدیریت AudioCode

- وضعیت: **DESIGN PROPOSAL — NOT IMPLEMENTED**
- تاریخ: 2026-12-11
- مبنای بررسی: `main` در SHA `e6d0f0add809b7c387aefc94555a364e2580c87b`
- دامنه تصمیم مالک: `FULL`
- جهت طراحی: `ENTERPRISE`
- مدل اختیار: `DELEGATED`
- تغییر کد، schema، migration، تنظیمات Cloudflare یا deployment در این سند انجام نشده است.

## 1. خلاصه تصمیم‌های محصول

پنل مدیریت باید یک **Admin Control Center مستقل** برای اداره کل AudioCode باشد؛ نه ادامه یا تغییر نام Developer Platform Portal.

دامنه محصول شامل این حوزه‌هاست:

1. داشبورد و سلامت کل سامانه
2. مدیریت حساب کاربران و دسترسی‌ها
3. پلن‌ها، اشتراک‌ها، سفارش‌ها و پرداخت‌ها
4. Analytics و قیف استفاده از محصول
5. موتور تبدیل صوت به متن SHAHAB و شاخص‌های سلامت آن
6. امنیت، حریم خصوصی، نشست‌ها و رخدادها
7. زیرساخت، سرویس‌ها، صف‌ها و ظرفیت
8. پشتیبانی و رسیدگی به درخواست‌ها
9. تنظیمات مدیریتی، feature flags و سیاست‌های مصرف
10. Audit Log و مرکز رخدادها

پنل باید فارسی و انگلیسی، RTL/LTR، واکنش‌گرا، دسترس‌پذیر و مبتنی بر طراحی Enterprise باشد. اعداد، زمان، واحد پول و timezone باید با locale و تنظیمات گزارش سازگار باشند.

## 2. وضعیت فعلی مخزن و شواهد

### 2.1 موارد موجود در main

- `src/components/DeveloperPlatformPortalModal.tsx`: پورتال توسعه‌دهندگان با امکانات سازمان، پروژه، API key، مصرف، billing، webhook و region.
- `src/platform/PlatformControlPlaneHttpRouter.ts` و `PlatformControlPlaneGateway.ts`: Control Plane سازمانی با عملیات مجازشده از طریق `authorizePlatformOperation()`.
- `src/security/AuthorizationPolicyEngine.ts` و `src/platform/PlatformContractsAndSchemas.ts`: نقش‌های سازمانی نظیر `OWNER`, `ADMIN`, `BILLING_ADMIN`, `ANALYST`, `VIEWER`, `SECURITY_AUDITOR`.
- `cloudflare/backend/src/index.ts`: Worker هویت/احراز هویت و APIهای فعلی محدود؛ مسیرهای ناشناخته 404 می‌شوند.
- `cloudflare/migrations/0001_platform_core.sql`: جداول پایه کاربران، اشتراک، سفارش پرداخت، رویداد پرداخت، device seats، license leases، usage events و error reports.
- `docs/architecture/api-route-ownership-inventory.md`: مالکیت فعلی routeها و مرزهای انتقال runtime.

### 2.2 شکاف‌های معماری مشاهده‌شده

- پورتال توسعه‌دهندگان معادل پنل مدیریت سراسری محصول نیست.
- نقش‌های سازمانی فعلی، نقش‌های مدیریتی سراسری AudioCode نیستند؛ دامنه و tenant آن‌ها متفاوت است.
- در main فعلی، مسیر و ماژول کامل Admin Console و APIهای کامل مدیریت سراسری کاربران وجود ندارد.
- مدل فعلی D1 در migration پایه، فهرست نقش‌های مدیریتی تفصیلی و membership چند Super Admin را تعریف نمی‌کند.
- در مستندات Cloudflare، Fastify/PostgreSQL و Cloudflare Worker مرزهای جداگانه دارند؛ Worker نباید بدون بررسی قرارداد، جایگزین API فعلی شود.
- عملیات مدیریتی حساس در برخی سرویس‌های موجود از secret header استفاده می‌کنند؛ این الگو نباید به الگوی عمومی احراز هویت پنل تبدیل شود.

### 2.3 شاخه Analytics

شاخه `cursor/analytics-a1-workers-d1-cbcd` در زمان بررسی با main واگرا بود: یک commit جلوتر و دو commit عقب‌تر. آن شاخه شامل A1 Analytics، `users.role = USER | ADMIN`، migrationهای 0005/0006 و صفحه `AdminAnalyticsPage` است.

این محتوا در main حاضر نیست و نباید به‌عنوان قابلیت مستقرشده یا یکپارچه‌شده تلقی شود. همچنین مدل ساده USER/ADMIN به‌تنهایی نیاز جدید مالک برای چند Super Admin و تفکیک مسئولیت‌های مدیریتی را پوشش نمی‌دهد. قبل از پیاده‌سازی باید آن شاخه با main تطبیق داده شود؛ cherry-pick یا merge کورکورانه مجاز نیست.

## 3. اصول معماری الزام‌آور

1. **Backend authorization is authoritative:** مخفی‌کردن دکمه یا route در Frontend کنترل دسترسی محسوب نمی‌شود.
2. **Separate system RBAC from organization RBAC:** عضویت سازمانی هرگز به‌تنهایی مجوز مدیریت کل محصول ایجاد نمی‌کند.
3. **One identity, separate administrative grants:** هویت کاربر از سامانه حساب موجود استفاده می‌کند؛ امتیاز مدیریتی در membership مستقل و قابل حسابرسی نگهداری می‌شود.
4. **Least privilege and deny by default:** هر endpoint و هر mutation مجوز مشخص و آزمون منفی دارد.
5. **No client-trusted role claims:** نقش و وضعیت مدیر در هر درخواست حساس از منبع معتبر سمت سرور خوانده می‌شود؛ JWT صرفاً هویت و اعتبار نشست را اثبات می‌کند.
6. **Tenant isolation:** مدیر پشتیبانی یا تحلیلگر فقط داده‌های مجاز را می‌بیند؛ دسترسی cross-tenant صریح، محدود و audit‌شده است.
7. **No audio/transcript ingestion into admin analytics:** محتوای صوت، transcript، فایل پروژه، مدل و مسیر فایل محلی وارد D1/Analytics یا گزارش مدیریتی نمی‌شود.
8. **Read-only operational visibility by default:** پایش زیرساخت و موتور شهاب ابتدا فقط خواندنی است. عملیات تغییر زیرساخت، کلید، DNS، deployment و migration از پنل عمومی مجاز نیست.
9. **Audited privileged actions:** هر عملیات حساس باید actor، target، action، reason، request ID، زمان، نتیجه و before/after امن را ثبت کند؛ اسرار و داده محتوایی نباید در log قرار گیرد.
10. **No fake metrics:** داده ناموجود با مقدار صفر اشتباه نشود؛ UI باید `UNAVAILABLE`, `STALE`, `PARTIAL` و `NO DATA` را از صفر واقعی جدا کند.

## 4. مدل نقش مدیریتی سراسری (پیشنهاد)

نقش‌های سراسری از `OrganizationRole` مستقل باشند.

| System role | اختیارات پیشنهادی |
|---|---|
| `SUPER_ADMIN` | مدیریت کل سامانه، انتساب نقش‌های مدیریتی و سیاست‌های سراسری |
| `ADMIN` | مدیریت روزمره کاربران و عملیات محصول در محدوده مجوزهای واگذارشده |
| `BILLING_ADMIN` | اشتراک، سفارش، پرداخت، صورتحساب و reconciliation |
| `SUPPORT_ADMIN` | پرونده پشتیبانی و مشاهده حداقلی اطلاعات حساب |
| `ANALYST` | گزارش‌های تجمیعی و ناشناس‌سازی‌شده، بدون mutation |
| `SECURITY_AUDITOR` | مشاهده رخدادهای امنیتی و audit؛ بدون تغییر نقش یا حذف سوابق |
| `OPS_ADMIN` | مشاهده سلامت سرویس و عملیات مجاز غیرتخریبی؛ تغییرات زیرساختی پرخطر خارج از پنل |

### 4.1 Delegated Super Admin

- چند حساب می‌توانند هم‌زمان `SUPER_ADMIN` باشند.
- ایجاد اولین Super Admin از فرایند bootstrap کنترل‌شده و خارج از مسیر عمومی ثبت‌نام انجام می‌شود.
- افزودن یا لغو Super Admin باید دارای تأیید دو نفره از Super Adminهای فعال باشد؛ bootstrap اولیه و بازیابی اضطراری runbook مستقل دارند.
- هیچ مدیر نباید بتواند آخرین Super Admin فعال را حذف یا تنزل دهد.
- تغییر نقش، تعلیق مدیر، تغییر MFA و بازیابی دسترسی، رخداد امنیتی با ثبت دلیل و audit غیرقابل‌ویرایش ایجاد می‌کند.
- دسترسی مدیریتی باید دارای MFA و نشست کوتاه‌عمر باشد؛ برای عملیات حساس step-up authentication لازم است.
- مجوزهای نقش‌ها به capabilityهای کوچک و نسخه‌دار نگاشت شوند؛ نقش به‌تنهایی مجوز مبهم و کلی ایجاد نکند.

**نکته تصمیمی:** ADR قبلی Analytics با `USER | ADMIN` برای A1 قابل استفاده است، اما برای delegated system RBAC کافی نیست. قبل از schema/code باید ADR تکمیلی یا superseding برای مدل چندنقشی سراسری تصویب شود. این سند آن تغییر را صرفاً پیشنهاد می‌کند و migration را مجاز نمی‌کند.

## 5. معماری منطقی پیشنهادی

```text
Browser
  |
  +-- /admin/*  -> Admin Console (React, isolated route/layout)
  |                  |
  |                  +-- AdminApiClient (same-origin, typed contracts)
  |
  +-- /api/v1/admin/* -> Authenticated Admin API boundary
                           |
                           +-- Identity/session validation
                           +-- System RBAC + capability check
                           +-- Step-up / MFA for sensitive actions
                           +-- Tenant/data-scope enforcement
                           +-- Audit event writer
                           |
                           +-- Account & subscription read models
                           +-- Analytics read models
                           +-- Shahab operational telemetry (metadata only)
                           +-- Security & audit queries
                           +-- Support and incident workflows
                           +-- Infrastructure health adapters (read-only)
                           |
                           +-- Existing authoritative services / D1 / PostgreSQL
```

### مرزبندی runtime

- رابط Admin فقط از API هم‌مبدأ و قراردادهای تایپ‌شده استفاده کند.
- مرورگر مستقیماً به D1/PostgreSQL وصل نشود.
- هیچ Cloudflare API token، signing key، payment secret یا admin master secret در bundle مرورگر قرار نگیرد.
- ابتدا مالکیت هر داده و API در `api-route-ownership-inventory.md` مشخص شود.
- APIهای Fastify/PostgreSQL و Worker/D1 تا زمان اثبات parity و تصویب مهاجرت، دو مسیر مستقل باقی بمانند.
- برای دسترسی داخلی Workerها از Service Binding و مجوز حداقلی استفاده شود؛ از proxy عمومی یا origin قابل‌کنترل توسط client استفاده نشود.
- موتور SHAHAB و پردازش صوت همچنان local-first باقی بمانند؛ Admin Console فقط telemetry عملیاتی حداقلی و تجمیعی را ببیند.

## 6. ساختار ناوبری و صفحات

| بخش | صفحات/قابلیت‌ها | داده و محدودیت |
|---|---|---|
| Overview | KPI، روندها، وضعیت سرویس‌ها، هشدارهای باز | فقط داده معتبر و زمان آخرین به‌روزرسانی |
| Users | جست‌وجو، پروفایل، وضعیت، نشست‌ها، مصرف | PII حداقلی، pagination، دسترسی scope-based |
| Subscriptions & Billing | پلن، entitlement، سفارش، پرداخت، refund، reconciliation | فقط منبع مالی authoritative؛ تغییرات با تأیید و idempotency |
| Analytics | acquisition، activation، retention، funnel، feature usage | aggregate، privacy-preserving، بدون audio/transcript |
| SHAHAB | readiness، نسخه مدل، latency، error rate، queue، runtime compatibility | metadata؛ بدون دریافت محتوای صوت یا transcript |
| Security | نشست‌ها، MFA، ورود مشکوک، rate limit، رخدادها | دسترسی محدود و audit کامل |
| Infrastructure | Frontend/Backend/DB health، capacity، stale dependencies | در فاز اول read-only؛ بدون deploy/DNS/secret mutation |
| Support | تیکت، وضعیت رسیدگی، یادداشت داخلی | حداقل‌سازی داده و دسترسی محدود |
| Admin Access | مدیران، نقش‌ها، درخواست واگذاری، MFA | فقط SUPER_ADMIN با تأیید چندمرحله‌ای |
| Audit & Incidents | timeline، actor، target، reason، outcome، incident lifecycle | append-only، retention مشخص، export کنترل‌شده |
| Settings | policy، quota، feature flags، localization | تغییرات پرخطر خارج از فاز اول |

## 7. API contract پیشنهادی (طرح؛ هنوز route واقعی نیست)

همه endpointها نسخه‌دار، دارای schema validation، pagination، rate limit و error envelope ثابت باشند.

### Read APIs

- `GET /api/v1/admin/overview`
- `GET /api/v1/admin/users`
- `GET /api/v1/admin/users/{userId}`
- `GET /api/v1/admin/users/{userId}/activity`
- `GET /api/v1/admin/billing/summary`
- `GET /api/v1/admin/subscriptions`
- `GET /api/v1/admin/payments`
- `GET /api/v1/admin/analytics/traffic`
- `GET /api/v1/admin/analytics/funnel`
- `GET /api/v1/admin/shahab/health`
- `GET /api/v1/admin/infrastructure/health`
- `GET /api/v1/admin/security/events`
- `GET /api/v1/admin/audit-events`
- `GET /api/v1/admin/access/memberships`

### Mutations — only after explicit feature/API approval

- `POST /api/v1/admin/users/{userId}/suspend`
- `POST /api/v1/admin/users/{userId}/reinstate`
- `POST /api/v1/admin/users/{userId}/quota-adjustments`
- `POST /api/v1/admin/subscriptions/{subscriptionId}/actions`
- `POST /api/v1/admin/access/grant-requests`
- `POST /api/v1/admin/access/grant-requests/{requestId}/approve`
- `POST /api/v1/admin/access/grant-requests/{requestId}/reject`

حذف دائمی حساب، دستکاری ledger، refund واقعی، تغییر کلیدهای امضا، deployment، DNS، تغییر Production و migration تخریبی جزو عملیات عادی پنل نیستند و مجوز مستقل و operation-specific می‌خواهند.

## 8. مدل داده پیشنهادی (بدون migration)

مدل نهایی باید پس از بررسی دقیق D1 و PostgreSQL و مالکیت داده تعیین شود. موجودیت‌های مفهومی:

- `system_admin_memberships`: user_id، system_role، status، granted_by، granted_at، expires_at، revoked_at
- `admin_grant_requests`: درخواست نقش حساس، درخواست‌کننده، تأییدکنندگان، وضعیت، دلیل و زمان‌ها
- `admin_audit_events`: actor، capability، action، target، reason، request_id، outcome، timestamp و metadata پاک‌سازی‌شده
- `admin_sessions/security_events`: ارجاع به شناسه نشست/رخداد؛ بدون ذخیره token خام
- `admin_incidents`: شدت، مالک رسیدگی، وضعیت، timeline و پیوند به رخدادها
- `analytics_daily_rollups`: داده تجمیعی با تعریف دقیق distinct users و timezone

قواعد داده:
- نقش پیش‌فرض کاربر عادی است؛ هیچ ارتقای دسترسی از طریق client یا claim قابل‌اعتماد نیست.
- شناسه کاربر و وضعیت حساب از identity store authoritative خوانده می‌شود.
- رویدادهای مالی و ledger دوباره‌سازی یا کپی نمی‌شوند؛ فقط read model کنترل‌شده ساخته می‌شود.
- audit باید append-only باشد؛ اصلاح/حذف آن فقط از فرایند retention مستقل و کنترل‌شده.
- برای آمار یکتا از تعریف deduplication و window روشن استفاده شود؛ تعداد event به‌عنوان تعداد user نمایش داده نشود.

## 9. امنیت، حریم خصوصی و عملیات

- MFA اجباری برای تمام مدیران؛ step-up برای تغییر نقش، suspend، billing mutation و export.
- CSRF protection در صورت استفاده از cookie session؛ Secure/HttpOnly/SameSite و origin checks.
- اگر bearer token استفاده می‌شود، در URL، localStorage، log یا telemetry ذخیره نشود؛ lifecycle و revocation روشن باشد.
- محدودیت نشست، انقضا، logout/revocation و بررسی وضعیت حساب در هر درخواست حساس.
- rate limiting و lockout/risk signal برای مسیرهای ورود و mutation.
- idempotency key برای عملیات مالی و mutationهای قابل‌تکرار.
- دلیل اجباری برای عملیات حساس؛ تأیید دو نفره برای Super Admin grant/revoke.
- خروجی‌های CSV و گزارش‌ها دارای scope، audit، redaction و محدودیت حجم باشند.
- لاگ‌ها نباید token، secret، raw email غیرضروری، transcript، audio، stack trace حساس یا filesystem path داشته باشند.
- خطای dependency یا database باید fail closed باشد؛ UI نباید خطا را به مقدار صفر یا موفقیت تبدیل کند.
- سلامت SHAHAB بر اساس readiness و inference evidence واقعی گزارش شود؛ وجود فایل مدل یا manifest به‌تنهایی readiness نیست.

## 10. برنامه اجرایی مرحله‌ای

### Phase 0 — Architecture & source reconciliation

- تطبیق شاخه Analytics با main و استخراج commitهای قابل‌استفاده، بدون merge کور.
- بررسی دقیق identity، D1/PostgreSQL ownership، route map، payment ledger و audit persistence.
- ثبت ADR مدل System RBAC چند Super Admin و مدل تأیید دو نفره.
- تعیین منبع حقیقت هر KPI و data dictionary.
- خروجی: ADRها، route inventory، threat model، migration plan و test matrix.

### Phase 1 — Admin shell + access foundation

- route/layout مستقل `/admin` و جداسازی از Developer Portal.
- احراز هویت مدیر، MFA، session lifecycle و system RBAC.
- AdminApiClient، error handling، loading/empty/stale states.
- Audit writer و authorization middleware.
- داشبورد فقط خواندنی با داده‌های معتبر.
- Gate: USER همیشه 403، مدیر فاقد capability همیشه 403، نشست نامعتبر 401، tenant boundary آزمون‌شده.

### Phase 2 — User operations

- فهرست کاربران، search/filter/pagination، پرونده حساب، مصرف و اشتراک.
- suspend/reinstate با reason، idempotency، audit و اطلاع‌رسانی.
- بدون hard delete؛ بدون تغییر مستقیم DB از UI.
- Gate: ownership/scope، concurrency، duplicate request و audit tests.

### Phase 3 — Billing & subscriptions

- read model از ledger authoritative، وضعیت پرداخت و reconciliation.
- سپس عملیات محدود و مجاز اشتراک با تأیید، idempotency و آزمون سازگاری.
- فعال‌سازی checkout/refund منوط به provider contract و مجوز جداگانه.
- Gate: ledger invariants، webhook replay، duplicate settlement و negative authorization.

### Phase 4 — Analytics + SHAHAB operations

- تکمیل Analytics مصوب و تعریف صحیح DAU/WAU/MAU و funnel.
- اصلاح privacy scrub و جلوگیری از ذخیره payload حساس در DLQ.
- پایش موتور شهاب با telemetry حداقلی و صحت سنجی readiness.
- Gate: privacy tests، dedup tests، aggregate correctness و نبود داده صوت/متن در storage.

### Phase 5 — Security, support & infrastructure

- Security center، support workflows، incident management و health adapters.
- زیرساخت در ابتدا read-only.
- عملیات تغییر زیرساخت، deployment، secrets و DNS خارج از این فاز و نیازمند approval مستقل.
- Gate: privilege separation، audit completeness، incident recovery و operational runbooks.

## 11. ماتریس پذیرش (Definition of Done)

| حوزه | معیار پذیرش |
|---|---|
| Access | MFA، session expiry/revocation، deny-by-default، capability checks |
| Delegation | چند Super Admin، دو تأییدکننده، جلوگیری از حذف آخرین Super Admin |
| Tenant isolation | هیچ دسترسی cross-tenant ناخواسته |
| Users | search/pagination، وضعیت authoritative، suspend/reinstate audit‌شده |
| Billing | تطبیق read model با ledger، idempotency و عدم دستکاری منبع مالی |
| Analytics | distinct-user صحیح، privacy scrub، صفر محتوای صوت/متن |
| SHAHAB | فقط telemetry معتبر، readiness واقعی، تفکیک local inference از cloud metadata |
| Audit | append-only، actor/target/reason/outcome، بدون secret/PII غیرضروری |
| UI | فارسی/انگلیسی، RTL/LTR، keyboard accessibility، responsive، empty/error/stale |
| Runtime | مسیرهای Frontend/Backend واقعی، API contract tests و Staging smoke |
| Release | exact-SHA CI، provenance و rollback plan؛ Production فقط با مجوز جداگانه |

## 12. ریسک‌ها و تصمیم‌های باز

1. **System RBAC vs AP-D2:** مدل دوحالته USER/ADMIN در شاخه Analytics با نیاز چند Super Admin و delegated capabilities یکسان نیست؛ ADR تکمیلی لازم است.
2. **Identity source:** باید مشخص شود هویت عملیاتی Admin Console در کوتاه‌مدت از Worker/D1 یا Fastify/PostgreSQL سرو می‌شود؛ دو منبع هویت موازی ایجاد نشود.
3. **Billing authority:** منبع قطعی entitlement و payment ledger باید برای هر محیط مشخص شود.
4. **Audit durability:** audit فعلی Control Plane در حافظه `PlatformControlPlaneEngine` به‌تنهایی برای audit سراسری و durable کافی نیست.
5. **Telemetry privacy:** قرارداد event و DLQ شاخه Analytics نیازمند بررسی و اصلاح قبل از استفاده عملیاتی است.
6. **Production state:** هیچ بخش این سند مجوز migration، Worker deployment، تغییر secret، DNS، Production یا تغییر داده زنده نیست.

## 13. محدودیت مجوز این سند

این سند فقط طرح معماری و برنامه اجرا را ثبت می‌کند.

**مجاز در این مرحله:** بررسی کد و قراردادها، تدوین ADR و مستندات، طراحی API و test matrix.

**خارج از مجوز فعلی:** تغییر فایل‌های اجرایی، schema یا migration؛ merge شاخه Analytics؛ تغییر نقش مدیر در D1؛ اتصال/تغییر secret؛ اعمال تغییر در Staging/Production؛ deploy؛ حذف یا تغییر داده زنده.

هر مرحله پیاده‌سازی باید با دامنه، معیار پذیرش و مجوز مستقل خود آغاز شود. تأیید این طرح به معنی تأیید خودکار عملیات پرخطر یا انتشار نیست.
