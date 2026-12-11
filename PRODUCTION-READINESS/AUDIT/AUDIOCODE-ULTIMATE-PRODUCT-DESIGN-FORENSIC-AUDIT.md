# AUDIOCODE — ULTIMATE PRODUCT DESIGN FORENSIC AUDIT
## ممیزی فورنزیک محصول، تجربه کاربر و بازسازی مستقل محصول

**Audit ID:** AUDIOCODE-ULTIMATE-PRODUCT-DESIGN-2026-12-11  
**Audit date:** 2026-12-11  
**Audit mode:** Strictly read-only / evidence-governed  
**Repository:** https://github.com/bijanbijane/Audiocode  
**Canonical report directory:** PRODUCTION-READINESS/AUDIT/  
**Final status:** **PARTIALLY COMPLETED**

> **محدوده اعتبار:** این گزارش بر پایه بررسی مستقیم مخزن محلی تأییدشده، پاسخ‌های HTTP محیط Staging، کد Worker و تنظیمات خواندنی Cloudflare، و مستندات رسمی محصولات مرجع تهیه شده است. اتصال مرورگر در این نشست به Context مرورگر کاربر برقرار نشد؛ بنابراین هیچ Screenshot، مشاهده DOM، آزمون تعاملی، آزمون اندازه‌نمایش یا اجرای واقعی در Adobe Audition انجام نشده است. تحلیل بصری/UX در جاهایی که به JSX/CSS متکی است، تحلیل ایستا است و نباید به‌عنوان مشاهده قطعی Render واقعی تلقی شود.

---

# 1 — Executive Summary

## 1.1 حکم مدیریتی

AudioCode از نظر فنی یک «تبدیل صوت به متن» ساده نیست؛ مخزن فعلی مجموعه‌ای از موتور پردازش گفتار محلی، مدل‌ها و چرخه عمر آن‌ها، ویرایش متن زمان‌دار، تدوین موج صوت، مدیریت پروژه، رندر و خروجی، افزونه Adobe Audition، Native Companion و Web Studio است.

اما **مخزن فعلی بزرگ‌تر از یک تجربه محصول یکپارچه است**. دو سطح محصول با اهداف متفاوت دیده می‌شوند:

1. **هدف اصلی تجاری اعلام‌شده در README:** افزونه Adobe Audition مبتنی بر CEP، همراه با Native Companion محلی.
2. **سطح وب فعلی:** Web Studio مستقل روی Cloudflare Staging؛ README آن را محصول ثانویه/دنباله‌ای می‌داند و آماده‌بودن آن برای انتشار مستقل را تأیید نمی‌کند.

بنابراین معیار طراحی باید «یک هسته وظیفه‌ای، چند پوسته متناسب با میزبان» باشد، نه دو محصول با گردش کارهای مستقل و رفتارهای ناسازگار.

## 1.2 یافته‌های مهم

- محیط Web Staging پاسخ HTTP سالم دارد؛ ریشه، مسیرهای Projects/Studio و Health endpointها پاسخ می‌دهند. این موضوع به‌تنهایی سلامت React runtime یا تعاملات را اثبات نمی‌کند.
- مسیر پیش‌فرض Native Companion در Web Studio با Backend مستقرشده سازگار نیست: GET به /api/v2/companion/health در Staging پاسخ 404 NOT_FOUND می‌دهد. مسیر جایگزین loopback نیز با CSP فعلی Web Staging مجاز نیست. این نقص اتصال Companion در Web Studio را مختل می‌کند؛ **به معنی ازکارافتادن کل ASR نیست**، زیرا مسیر مستقل Browser/WASM در کد وجود دارد.
- کد واردکردن فایل، سیاست حافظه، اعتبارسنجی Manifest و حفظ تراکنشی پروژه قبلی از نظر طراحی پیاده‌سازی، نقاط قوت مهمی هستند.
- مسیر ASR جاری حالت Cloud را صریحاً رد می‌کند و از مسیرهای محلی Browser ONNX/WASM و Native Companion استفاده می‌کند. ادعاهای قدیمی‌تر درباره Cloud fallback یا متن جایگزین ساختگی را نباید بدون بررسی مجدد به نسخه جاری نسبت داد.
- در افزونه CEP، خطای موقت Polling پردازش می‌تواند شناسه Job قبلی را در State نگه دارد، در حالی که دکمه Cancel غیرفعال و Start دوباره فعال می‌شود. این یک نقص واقعی در قابلیت بازیابی گردش کار است.
- در Studio اصلی، Toolbar متن و ساختار چندپنجره‌ای، قابلیت‌های پیشرفته زیادی را در معرض دید قرار می‌دهد. این الگو برای کاربران حرفه‌ای ارزشمند است، اما برای جریان پیش‌فرض کاربر تازه‌وارد نیازمند Progressive Disclosure جدی‌تر است.
- یک تقسیم‌کننده قابل تغییر اندازه در Studio فقط تعامل Mouse/Pointer دارد و مسیر صفحه‌کلید برای تغییر اندازه آن در کد بررسی‌شده مشاهده نشد.
- Backend Worker در Cloudflare Logging غیرفعال دارد و Tracing نیز برای هر دو Worker خاموش است؛ در نتیجه تشخیص علت خطاهای عملیاتی از این سطح محدود است.
- دو Shell کامپوننتی DesktopAudioStudioApp و MobileCompanionWorkspace در مسیرهای کشف‌شده به اپ اصلی متصل نیستند؛ نباید آن‌ها را صفحات قابل دسترس فعلی محسوب کرد.

## 1.3 شمارش یافته‌ها

| شدت | تعداد | تفسیر |
|---|---:|---|
| P0 | 0 | در شواهد بررسی‌شده شکست بحرانی یا خطر قطعی P0 تأیید نشد. |
| P1 | 1 | یک مسیر مهم Companion در Web Staging عملاً به 404 می‌رسد. |
| P2 | 5 | مشکلات جدی بازیابی، دسترس‌پذیری، وضوح تجربه و مشاهده‌پذیری. |
| P3 | 6 | بدهی طراحی/معماری/مستندات و ناسازگاری‌های غیرمسدودکننده. |
| P4 | 0 | در این ممیزی Issue اختیاری مجزا ثبت نشد. |

## 1.4 امتیاز موقت کیفیت

این امتیاز، **امتیاز بلوغ طراحی بر مبنای شواهد ایستا** است؛ نتیجه تست کاربر، زمان تکمیل وظیفه یا امتیاز UX آزمایشگاهی نیست.

| معیار | وزن | امتیاز موقت از 10 | دلیل اصلی |
|---|---:|---:|---|
| Simplicity & Cognitive Clarity | 30% | 5.0 | ابزارهای زیاد و سطح پیشرفته پرتراکم در گردش کار اصلی |
| Task Efficiency | 25% | 6.0 | مسیر اصلی قابل تشخیص است؛ شکست Companion و تراکم گام‌ها از انسجام می‌کاهند |
| Usability & Learnability | 20% | 5.5 | مدل کارکردی متنوع و قدرتمند؛ بار یادگیری بالا و شواهد کاربر واقعی ناقص |
| Interaction & Workflow Speed | 10% | 6.0 | پردازش محلی و Progress/Cancel در کد طراحی شده‌اند؛ نقص بازیابی CEP وجود دارد |
| Accessibility & Compatibility | 10% | 6.0 | تلاش قابل توجه برای RTL، Responsive و Reduced Motion؛ شکاف‌های صفحه‌کلید و ARIA باقی است |
| Visual Quality & Consistency | 5% | 6.5 | توکن‌های نسبتاً منسجم وب؛ پوسته CEP از Design System وب جداست و Render واقعی بررسی نشده |
| **Weighted total** | **100%** | **5.625/10 ≈ 56/100** | **موقت و کم‌اطمینان** |

این امتیاز نباید نقص Companion یا محدودیت انتشار تجاری را پنهان کند. نبود P0 در این گزارش به معنی نبود ریسک در بخش‌های تست‌نشده نیست.

## 1.5 حکم طراحی

**REBUILD در سطح معماری اطلاعات و گردش کار؛ REDESIGN در سطح Shell و صفحه‌های اصلی؛ RETAIN در سطح موتورهای محلی، حفاظت داده، منطق تراکنشی Import و هسته زمانی/صوتی؛ REMOVE از Shell عمومی برای صفحات آزمایشگاهی و Shellهای مرده تا زمان تعیین تکلیف.**

---

# 2 — Audit Scope & Environment

## 2.1 Baseline مخزن

| مورد | نتیجه |
|---|---|
| Remote Commander | دستگاه MacBook-Air.local آنلاین و پاسخ‌گو بود |
| مسیر محلی | /Users/Home/Documents/Projects/Audiocode |
| Root واقعی | با git rev-parse --show-toplevel تأیید شد |
| Remote | https://github.com/bijanbijane/Audiocode.git |
| Branch | main |
| HEAD | ca6c5a0cd3242c583ae3d9c78b8ce5fd44371ede |
| Tracking | main...origin/main |
| Tracked modifications در Baseline | در خروجی git status تغییری ثبت نشده بود |
| Untracked موجود در Baseline | .agents/, .claude/, .cursor/, AGENTS.md, CLAUDE.md |
| Git diff | در Baseline تغییر Tracked مشاهده نشد |
| دستورالعمل‌ها | AGENTS.md و CLAUDE.md خوانده شدند |

فایل‌ها و پوشه‌های Untracked پیش از شروع وجود داشتند و بخشی از وضعیت کاربر محسوب می‌شوند؛ در هیچ مرحله‌ای حذف، جابه‌جا، بازنویسی یا Stage نشدند.

## 2.2 کشف پوشه مرجع گزارش‌ها

مسیر PRODUCTION-READINESS/AUDIT/ به‌عنوان محل مرجع گزارش ممیزی انتخاب شد، زیرا:

- پوشه با نام مشخص AUDIT در ساختار مخزن وجود داشت.
- فایل ARCHITECTURE-TRUTH-REPORT.md و فهرست سیستمی SYSTEM-INVENTORY.json در آن قرار داشتند.
- تاریخچه Git برای گزارش معماری، ثبت قبلی در همین پوشه را تأیید کرد.
- گزارش‌های docs/AVAPARDAZ/ و docs/engineering/ بیشتر گزارش‌های تخصصی فاز/زیرسامانه‌اند، نه پوشه یکتای گزارش‌های عمومی Audit.

فایل مقصد پیش از نوشتن بررسی و نبود برخورد نام تأیید شد.

## 2.3 محیط‌های بررسی‌شده

| محیط | URL | نتیجه |
|---|---|---|
| Frontend Staging | https://audiocode-frontend-staging.bijanbijane-1.workers.dev/ | HTTP 200، HTML پوسته SPA |
| Frontend /projects | همان دامنه + /projects | HTTP 200، همان پوسته SPA |
| Frontend /studio | همان دامنه + /studio | HTTP 200، همان پوسته SPA |
| Frontend /healthz | همان دامنه + /healthz | HTTP 200، لایونس Frontend |
| Backend Staging | https://audiocode-backend-staging.bijanbijane-1.workers.dev/healthz | HTTP 200، Readiness سالم و Database connected |
| Frontend Crypto Public Key | /api/v1/crypto/public-key | HTTP 200 |
| Auth Me بدون Credential | /api/v1/auth/me | HTTP 401؛ رفتار Guard قابل انتظار |
| Shahab Runtime Status | /api/shahab/runtime-status | HTTP 404 روی Worker |
| Companion Default Health | /api/v2/companion/health | HTTP 404 NOT_FOUND |

**Production:** در منابع قابل مشاهده این نشست، Worker/Domain تولیدی AudioCode با اطمینان شناسایی نشد. این عبارت به معنی اثبات نبود Production در همه حساب‌ها یا همه DNSها نیست.

## 2.4 منابع Cloudflare

منابع خواندنی بررسی‌شده:

- Workerهای audiocode-frontend-staging و audiocode-backend-staging.
- Deployment/Version فعال و Service Binding بین Frontend و Backend.
- D1 دیتابیس Staging، فقط Schema Catalog از sqlite_master.
- فهرست D1 حساب و فراداده تعداد جدول‌ها.
- فهرست Pages، KV، Durable Objects و R2.
- Worker Diagram و Bindingهای گزارش‌شده.
- تنظیمات Frontend و Backend از فایل‌های wrangler.staging.toml.
- وضعیت Logs/Traces در Diagram.

هیچ Secret، Token، Cookie، Credential، رکورد شخصی یا محتوای کاربر خوانده یا در گزارش درج نشد.

## 2.5 ابزار و محدودیت

- Remote Commander برای Git، فهرست فایل، خواندن کد و درخواست HTTP از دستگاه کاربر.
- Cloudflare connector فقط خواندنی و برای GET/Schema query.
- Browser connector در این نشست به Context مرورگر کاربر متصل نشد؛ در نتیجه تحلیل بصری مستقیم ممکن نبود.
- اجرای Build، Test Suite، Migration، Deployment، Browser Automation و Adobe Host در این مرحله انجام نشد.
- هیچ فایل Screenshot یا خروجی جانبی ساخته نشد.

---

# 3 — Product Inventory

## 3.1 تعریف محصول بر مبنای منابع فعلی

نام مخزن AudioCode است؛ نام محصول در بسیاری از UIها و کدها AVAPARDAZ/آواپرداز است. README، افزونه Adobe Audition را هدف تجاری اصلی معرفی می‌کند و Web Studio مستقل را محصول ثانویه/دنباله‌ای می‌داند. این تفکیک باید در صفحه معرفی، ناوبری، مستندات و Roadmap حفظ شود.

## 3.2 Routeهای وب کشف‌شده از کد

Router در src/utils/studioRouter.ts دو View اصلی و شش مسیر Lab تعریف می‌کند.

| خانواده | Route یا الگوی Route | هدف | وضعیت شناسایی |
|---|---|---|---|
| پروژه‌ها | / و /projects | فهرست/شروع پروژه | در Router و App دیده شد؛ HTTP shell پاسخ 200 |
| استودیو | /studio | Workspace تدوین | در Router و App دیده شد؛ HTTP shell پاسخ 200 |
| استودیو با شناسه | /studio/:projectId | بازکردن پروژه مشخص | در Router دیده شد؛ اجرای تعاملی انجام نشد |
| Shahab Lab | /lab/shahab | ابزار/آزمایش موتور گفتار | در Router/Lab Router |
| Processing Graph | /lab/graph | نمودار پردازش | در Router/Lab Router |
| Storage Lab | /lab/storage | ابزار Storage Broker | در Router/Lab Router |
| ASR Research | /lab/research | تحقیقات ASR | در Router/Lab Router |
| Security Lab | /lab/security | ابزار امنیتی | در Router/Lab Router |
| Developer Portal | /lab/portal | پورتال توسعه‌دهنده | در Router/Lab Router |

**شمار Route family:** 8 خانواده منطقی (2 مسیر اصلی + 6 Lab)، به‌علاوه Routeهای alias، شناسه‌دار و حالت‌های سازگاری. تعداد فوق شمار صفحات Renderشده نیست؛ از Router و importها استنتاج شده است.

## 3.3 کامپوننت‌های اصلی کشف‌شده

| بخش | مسیر/کامپوننت | وظیفه |
|---|---|---|
| Bootstrap | src/main.tsx | React root، ErrorBoundary، PlatformAuthShell و StudioRootBootstrapper |
| Root App | src/App.tsx | اتصال Hub، Workspace، Lab، Transport و Modalها |
| Project Hub | src/components/ProjectsHubView.tsx | ساخت، بازگشایی، جستجو و فیلتر پروژه |
| Header | src/components/HeaderNav.tsx | ناوبری، وضعیت و ابزارهای Shell |
| Workbench | src/studio/StudioMainWorkspace.tsx | موج صوت، Transcript و پنل‌های اطراف |
| Timeline | src/components/WaveformCanvas.tsx | بوم صوت، Playhead، انتخاب و Zoom |
| Transcript | src/components/TranscriptPanel.tsx | متن زمان‌دار و ابزارهای ویرایش |
| Suggestions | src/components/SuggestionsPanel.tsx | پیشنهادهای تدوین و بازبینی |
| Modal Host | src/studio/StudioModalsHost.tsx | New Project، Settings، Export، Shortcuts و Lifecycle |
| Lab Router | src/studio/StudioLabRouterView.tsx | صفحات Lab داخلی |
| Local ASR | src/asr-core/* و src/workflow/* | موتورهای محلی و هماهنگی پردازش |
| Import | src/workflow/AudioImportCoordinator.ts | ورود و تأیید فایل صوتی |
| Native Companion | src/host-bridge/companion/* | IPC محلی و ادغام میزبان |
| CEP | packages/audition-cep-plugin/* | پنل Adobe Audition |

## 3.4 افزونه Adobe Audition

در packages/audition-cep-plugin/ این ساختار تأیید شد:

- CSXS/manifest.xml
- client/index.html
- client/app.js
- client/styles.css
- jsx/auditionHost.jsx
- Installer/Uninstaller برای macOS و Windows
- scripts/package-plugin.mjs

Manifest، Host ID=AUDT و بازه نسخه [24.0,99.9]، CEP Runtime 11.0، پنل 440×760 و Min Size برابر 360×520 را تعریف می‌کند. این‌ها شواهد تنظیمات/کد هستند، نه اثبات نصب موفق یا اجرای زنده در Adobe Audition.

چهار Tab تعریف‌شده در UI:

1. رونویسی
2. ویرایشگر متن
3. خروجی زیرنویس
4. تنظیمات

## 3.5 قابلیت‌های محصول از روی مسیرهای واقعی کد

- ورود فایل صوتی و ایجاد Project.
- Drag & Drop در Project Hub.
- بازکردن Sample Audio.
- نگهداری فایل و PCM در Storage/Memory Broker.
- Local ASR با Browser ONNX/WASM یا Native Companion.
- نصب/راستی‌آزمایی مدل در Browser Storage.
- ساخت Transcript و Tokenهای زمان‌دار.
- جستجو و انتخاب متن.
- ویرایش و حذف Token، Undo/Redo و Timeline History.
- Suggestions برای تپق، تکرار، مکث یا رویدادهای تدوین.
- موج صوت چندترکی و کنترل Playhead/Zoom.
- Export و Render صوت.
- تنظیمات Workspace و Runtime.
- Labهای توسعه/تحقیق/امنیت/Storage/Graph.
- Adobe CEP Integration برای Audio Document و Companion.

---

# 4 — User Task Inventory

وظایف زیر از APIها، Handlerها، کامپوننت‌ها و مستندات استخراج شده‌اند. هیچ‌کدام با کاربر واقعی در Browser اجرا نشده‌اند.

| ID | وظیفه | نقطه شروع | نتیجه مورد انتظار | شواهد منبع |
|---|---|---|---|---|
| T-01 | ایجاد پروژه با فایل جدید | Projects Hub | Project و Asset معتبر | ProjectsHubView, handleCreateHubProject |
| T-02 | ورود فایل به پروژه باز | Studio / File input | جایگزینی ایمن Source بدون از دست‌رفتن پروژه قبلی در خطا | App.tsx:4752+, AudioImportCoordinator |
| T-03 | اجرای رونویسی فارسی | Transcript/ASR action | Tokenهای زمان‌دار | handleRunPersianAsr |
| T-04 | نصب/راستی‌آزمایی مدل | ASR readiness | مدل محلی معتبر در OPFS | installShenavaRizehInBrowser |
| T-05 | جستجو و اصلاح Transcript | Transcript Panel | متن اصلاح‌شده و History قابل بازگشت | TranscriptPanel, Timeline History |
| T-06 | بازبینی پیشنهادهای تدوین | Suggestions Panel | قبول/رد تصمیم و تغییرات ثبت‌شده | SuggestionsPanel |
| T-07 | انتخاب/تدوین در Waveform | Waveform Canvas | محدوده دقیق و تغییرات غیرمخرب | WaveformCanvas, StudioMainWorkspace |
| T-08 | Export صوت/متن | Export Modal / Transcript Tools | فایل خروجی صحیح | RenderExportModal, Export actions |
| T-09 | مدیریت پروژه‌های قبلی | Projects Hub | جستجو، بازگشایی و بازیابی پروژه | ProjectsHubView, handleOpenHubProject |
| T-10 | اتصال و اجرای Companion | CEP/Web Studio | Job محلی قابل لغو و بازیابی | CompanionWebClient, CEP app.js |
| T-11 | بازگشت به Job در حال اجرا در CEP | CEP initialization | اتصال مجدد به Job قبلی | tryReconnectPersistedJob |
| T-12 | پیکربندی تنظیمات/مدل | Settings/Lifecycle | ترجیح Runtime/Storage معتبر | SettingsCenterModal, Lifecycle components |

## 4.1 مسیر فعلی ورود و پردازش صوت

از کد:

1. انتخاب یا Drag & Drop فایل.
2. جلوگیری از Import هم‌زمان دوباره.
3. اعتبارسنجی فایل خالی و سقف 256 MiB در Handler وب.
4. بررسی Broker و آماده‌بودن Storage.
5. Ingest و ثبت Chunkها.
6. اعتبارسنجی Manifest و Asset.
7. جایگزینی Session فقط پس از موفقیت کامل.
8. راه‌اندازی یا انتخاب Runtime محلی.
9. اجرای ASR، تولید Tokenهای زمان‌دار.
10. بازبینی، تدوین و Export.

این جریان از نظر حفاظت داده و جلوگیری از جایگزینی ناقص، تصمیم‌های مهندسی مطلوبی دارد. مسئله طراحی، تعداد منوها و قرارگیری کنترل‌ها در زمان مناسب است، نه حذف این ضمانت‌ها.

## 4.2 اصطکاک‌های بالقوه

- کاربر جدید با واژگان داخلی مانند OPFS، Companion، Runtime، Model Lifecycle، Forced Align و EDL در صورت نمایش زودهنگام روبه‌رو می‌شود.
- نصب خودکار مدل در اولین اجرای ASR می‌تواند تأخیر و مصرف ذخیره‌سازی ایجاد کند؛ اندازه و محل نگهداری باید پیشاپیش شفاف باشد.
- در Web Studio، مسیر Companion پیش‌فرض به 404 ختم می‌شود؛ باید پیش از نمایش آن کنترل، سلامت واقعی Endpoint تعیین شود.
- در CEP، شکست Polling بازیابی Job را ناقص می‌کند.
- کاربر برای شروع کار نباید مجبور باشد بین ابزارهای آزمایشگاهی یا مدل‌های توسعه تصمیم بگیرد.

---

# 5 — Current Product Architecture

## 5.1 معماری اجرایی وب

src/main.tsx این زنجیره را ایجاد می‌کند:

StrictMode → ErrorBoundary → PlatformAuthShell → StudioRootBootstrapper → App

App.tsx نقطه اتصال فعلی Root است. در کد فعال، ProjectsHubView، HeaderNav، StudioMainWorkspace، StudioLabRouterView، AuditionTransportBar و StudioModalsHost به هم متصل شده‌اند.

## 5.2 معماری ASR

کد جاری دو مسیر محلی اصلی را نشان می‌دهد:

- **Browser:** BrowserOnnxAsrRuntimeAdapter، Web Worker، ONNX Runtime Web، WASM/SIMD، OPFS Model Storage، Memory Budget و Timeouts.
- **Native:** NativeCompanionAsrRuntimeAdapter از طریق Companion محلی.

UnifiedLocalAsrWorkflowService انتخاب Runtime و اجرای Job را هماهنگ می‌کند. در handleRunPersianAsr، حالت CLOUD به‌عنوان Unconfigured رد می‌شود؛ پارامتر requestedCloudMode:false و preference:AUTO_LOCAL به Workflow فرستاده می‌شود. در این مسیر، انتقال Audio به سرویس ASR ابری مشاهده نشد.

SHAHAB/Zipformer مسیر جداگانه‌ای است که فقط در صورت آماده‌بودن وضعیت محلی و فعال‌بودن Feature Flag آزمایشی وارد شاخه اختصاصی می‌شود.

## 5.3 معماری Import

AudioImportCoordinator یک هماهنگ‌کننده مستقل برای Import دارد. این ماژول:

- وضعیت Broker را قبل از تصمیم‌گیری بررسی می‌کند.
- در صورت شکست Init، Persistence را موفق فرض نمی‌کند.
- در نبود OPFS، حالت Memory-only را صریح نگه می‌دارد.
- Manifest و Asset را پس از Ingest تأیید می‌کند.
- در خطای پس از Import، Resource Lease را Dispose می‌کند.

این منطق باید RETAIN شود و در بازطراحی تجربه به زبان ساده به کاربر توضیح داده شود.

## 5.4 معماری CEP

CEP به‌جای استفاده از Web Studio، یک HTML/CSS/JS مستقل دارد. app.js با Companion از طریق HTTP loopback و Handshake رمزنگاری‌شده صحبت می‌کند و ExtendScript Host اطلاعات سند فعال Audition را می‌خواند.

این استقلال برای محدودیت پنل میزبان طبیعی است؛ بااین‌حال، باید از یک State/Workflow Contract مشترک استفاده کند تا رفتار Import، Job، Transcript و Export میان Web و CEP دوگانه نشود.

## 5.5 تمرکز بیش از حد مسئولیت در App

src/App.tsx حدود 6,153 خط است و در کنار Shell، منطق‌هایی چون Project Lifecycle، Import، ASR، Model Installation، Selection، History، Persistence، Error Handling، تنظیمات و Modalها را هماهنگ می‌کند.

این مشاهده به‌تنهایی اثبات وجود Bug نیست، اما هزینه تغییر و فهم جریان کار را بالا می‌برد و خطر Regression را در بازسازی زیاد می‌کند. پیشنهاد، شکستن آن بر اساس Use Caseها و Domain boundary است، نه ساخت ده‌ها Abstraction بی‌فایده.

## 5.6 سطوح مرده یا غیرمتصل

DesktopAudioStudioApp.tsx و MobileCompanionWorkspace.tsx در جست‌وجوی Referenceهای غیرتستی فقط در فایل‌های خود و Testهای متناظر یافت شدند. src/main.tsx اپ اصلی را با App راه‌اندازی می‌کند. بنابراین این دو را UI قابل دسترس جاری محسوب نمی‌کنیم؛ حذف آن‌ها نیز بدون تحلیل تاریخچه و قصد محصول نباید در این مرحله انجام شود.

---

# 6 — Visual Audit

## 6.1 آنچه از کد و CSS اثبات شد

وب‌اپ یک Design Token System در src/index.css دارد:

- Font family فارسی/لاتین: Vazirmatn با فایل‌های محلی؛
- Font Mono: JetBrains Mono؛
- رنگ سطح روشن: #F5F6F8 و White؛
- متن اصلی: #141C24؛
- متن ثانویه: #424E5B؛
- رنگ Brand/Accent: #0F766E؛
- Surface آکوستیک Waveform: #0D1520؛
- مقیاس فاصله 4، 8، 12، 16، 20 و 24 پیکسل؛
- ارتفاع Header برابر 48px و Transport برابر 56px؛
- اندازه متن Transcript برابر 15.5px با Line-height حدود 2.05؛
- Layering برای Shell، Canvas، Waveform و Floating surfaces؛
- Z-index مرکزی و Reduced Motion.

این‌ها نشانه وجود یک سیستم بصری آگاهانه‌اند. بااین‌حال، به علت نبود مرورگر قابل کنترل، کیفیت نهایی ترکیب‌بندی، خوانایی واقعی، Contrast همه حالت‌ها و شکست Layout را تأیید نمی‌کنیم.

## 6.2 ارزیابی بصری ایستا

| سطح | مشاهده از Source | حکم |
|---|---|---|
| Projects Hub | Empty state و ورودی مستقیم فایل، سپس Toolbar جستجو/فیلتر/مرتب‌سازی/نمای Grid/Table | محتوای شروع مفید؛ در فهرست‌های کوچک گزینه‌های زیادی دارد |
| Header Studio | برند، زبان، Theme، Account، Shortcuts، Settings، وضعیت Offline/PWA و کنترل‌های جانبی | نیازمند کاهش Chrome دائمی |
| Main Workbench | سه ناحیه: فایل‌ها/افکت‌ها، Waveform+Transcript، Suggestions | قدرتمند؛ برای کاربر جدید تراکم بالا |
| Transcript Header | جستجو، حالت Word، لایه متن، مکث، ابزار پیشرفته، ASR | کنترل زیاد در سطحی که باید متن را سریع قابل‌ویرایش کند |
| Lab | شش صفحه تخصصی/توسعه‌ای | مناسب مسیر داخلی؛ نامناسب برای ناوبری مصرف‌کننده |
| CEP | رنگ‌بندی تیره مستقل و چهار Tab | کوچک و محدود؛ Design Token مشترک با وب در Source فعلی آشکار نیست |

## 6.3 پیشنهاد بصری

- در پروژه خالی، تنها یک اقدام اصلی «انتخاب فایل صوتی» و یک مسیر ثانویه «آزمایش با نمونه» باقی بماند.
- در پروژه‌های موجود، نوار اول فقط «جستجو»، «پروژه جدید» و Sort پیش‌فرض را نشان دهد؛ فیلترهای پیچیده و Table/Grid به نیاز واقعی یا منوی View منتقل شوند.
- در Studio، عنوان سند، وضعیت پردازش و اقدام اصلی در Header؛ بقیه تنظیمات در Contextual Toolbar.
- Transcript و Waveform باید دو نمایش هم‌زمان از یک مدل Selection واحد باقی بمانند، نه دو پنل با Stateهای متناقض.
- پیشنهادها در سطح اول فقط «تعداد + خلاصه + بازبینی بعدی» نشان داده شوند؛ توضیحات و جزئیات DSP در سطح دوم.
- رنگ Status نباید تنها شیوه انتقال وضعیت باشد؛ متن و Icon نیز لازم‌اند.

---

# 7 — UX & Cognitive Audit

## 7.1 مشکل اصلی: ساختار ابزارمحور به‌جای وظیفه‌محور

در کد، کاربر می‌تواند با چندین سطح اصطلاح و قابلیت مواجه شود: Transcript Layer، Word Navigation/Edit Mode، Pause Markers، Forced Align، Script Diff، Chapters & Lexicon، Persian Linguistics، EDL، Subtitle Export و ASR Model lifecycle.

هر قابلیت می‌تواند ارزش واقعی داشته باشد، اما حضور هم‌زمان آن‌ها در Toolbar یک وظیفه ساده را به مسئله «یادگیری نقشه ابزارها» تبدیل می‌کند.

**Recommendation:** ساختار محصول باید به مراحل کار تعریف‌شده کاربر تبدیل شود: واردکردن صوت، رونویسی، بازبینی/تدوین، خروجی. ابزارهای پیشرفته فقط در Context همان مرحله ظاهر شوند.

## 7.2 اصطلاحات داخلی

کلمات فنی مانند OPFS، WASM، Companion، CPU Threads، Runtime Target، Model Descriptor، Forced Align، Script Diff و EDL در پنل اصلی نباید جای نام وظیفه را بگیرند.

| اصطلاح فنی | متن اصلی پیشنهادی | متن توضیحی در Advanced |
|---|---|---|
| Companion | موتور محلی دستگاه | جزئیات اتصال/نسخه در عیب‌یابی |
| OPFS | فضای امن محلی برنامه | نام API در مستندات فنی |
| WASM/ONNX | موتور پردازش مرورگر | جزئیات Runtime در پنل فنی |
| Forced Align | هم‌ترازی متن با صدا | نام فنی در Tooltip |
| Script Diff | مقایسه با متن مرجع | نام فنی در توضیح دوم |
| Lifecycle | وضعیت مدل و فضای محلی | جزئیات State Machine مخفی از مسیر عادی |

## 7.3 تفکیک کاربر جدید و حرفه‌ای

- حالت پیش‌فرض: یک کار اصلی، یک اقدام واضح، حداقل کنترل.
- حالت حرفه‌ای: Multi-track، DSP، Script Diff، Align، Marker و کنترل‌های ظریف، در صورت درخواست کاربر.
- این دو نباید به دو محصول مجزا تبدیل شوند؛ حالت حرفه‌ای باید همان Workflow را گسترش دهد.

## 7.4 حفظ قابلیت‌های حرفه‌ای

سادگی نباید موجب حذف دقت تدوین شود. حفظ موارد زیر ضروری است:

- Timecode/word-level timing؛
- Non-destructive edit و Undo/Redo؛
- Sample-accurate timeline؛
- Multi-track در Workflowهای واجد نیاز؛
- Audio processing/export با کنترل‌های حرفه‌ای؛
- Source identity و جلوگیری از اعمال نتیجه Job روی سند اشتباه؛
- Original source و history قابل بازیابی.

---

# 8 — Interaction Audit

## 8.1 نقاط قوت پیاده‌سازی مشاهده‌شده

- Import در زمان عملیات هم‌زمان دوباره شروع نمی‌شود.
- در صورت خطای Import، Session قبلی پیش از Commit جایگزین نمی‌شود.
- Asset و Manifest بررسی می‌شوند.
- Jobهای ASR دارای AbortSignal و Progress callback هستند.
- Browser Adapter دارای Timeout برای Worker/Inference است.
- مسیر Cloud ASR صریحاً رد می‌شود.
- در CEP، Source identity سند Audition برای جلوگیری از اعمال نتیجه Job روی سند تغییرکرده بررسی می‌شود.
- Transcriptها از طریق textContent/DOM construction ساخته می‌شوند؛ استفاده مستقیم از transcript untrusted در innerHTML مشاهده نشد.

## 8.2 شکاف‌های تعاملی

- شکست Polling در CEP State مربوط به Job را پاک نمی‌کند و Cancel را غیرفعال می‌کند.
- Divider قابل تغییر اندازه Studio فقط Mouse/Pointer دارد.
- در CEP، Tablist از نظر ARIA ناقص است؛ Tab/TabPanel association و Arrow-key navigation در کد مشاهده‌شده وجود ندارد.
- Search/Replace در CEP فقط Placeholder دارند و Textareaهای Segment نیز Name قابل مشاهده/صریح ندارند.
- در Web Staging، اتصال Default Companion به 404 می‌رسد.
- رفتار واقعی Loading، Focus، Hover، Disabled، Success و Error در مرورگر دیده نشد؛ بنابراین از روی CSS/Handler فقط وجود برخی Stateها تأیید می‌شود، نه کیفیت Feedback.

## 8.3 مدل تعاملی پیشنهادی

1. همه اقدام‌های ویرایشی باید Action transaction داشته باشند.
2. همه عملیات طولانی باید Progress + Cancel + Recovery state داشته باشند.
3. Retry باید Job جدیدی نسازد مگر آنکه Job قبلی Terminal شده باشد یا کاربر صریحاً تصمیم دیگری بگیرد.
4. Selection باید منبع واحد مشترک برای Waveform، Transcript و Suggestions داشته باشد.
5. هر پیشنهاد هوشمند باید Preview و Accept/Reject صریح داشته باشد.
6. حذف یا تغییر چند Token باید Undo واضح داشته باشد.
7. خطای تکنیکی باید به «چه اتفاقی افتاد / آیا فایل امن است / چه اقدام بعدی انجام شود» ترجمه شود.

---

# 9 — Responsive & Accessibility Audit

## 9.1 Responsive منبع‌محور

src/studio/layoutUtils.ts این Tierها را تعریف می‌کند:

| Tier | Breakpoint |
|---|---|
| Mobile | تا 767px |
| Tablet | 768–1023px |
| Desktop | از 1024px |
| Expanded rail | از 1280px |

در Mobile حالت تک‌پنجره/Tab-based دیده می‌شود؛ در Tablet دو پنجره؛ در Desktop ساختار سه‌پنجره‌ای. در عرض‌های زیر 1280px، Left Rail می‌تواند Collapse شود.

**این‌ها فقط قواعد Source هستند.** هیچ Screenshot یا Render در عرض‌های 360، 390، 768، 1024، 1280 و 1440 ثبت نشد؛ Overflow یا کیفیت واقعی Layout در این عرض‌ها تأیید نشده است.

## 9.2 نشانه‌های مثبت دسترس‌پذیری

- Fontهای محلی برای فارسی/لاتین در وب؛
- استفاده از dir="rtl" و bdi در بخش‌های متن/عدد؛
- Skip link در Design System؛
- Reduced Motion؛
- Touch targetهای 44px برای محیط Touch در بخشی از CSS؛
- Waveform Canvas دارای role="slider"، tabIndex=0، aria-valuemin/max/now/valuetext و KeyDown handler؛
- بسیاری از دکمه‌های Transcript دارای Accessible Label هستند.

## 9.3 یافته‌های منفی

- Divider با role="separator" و aria-orientation="horizontal" دارای Drag است، اما در کد بررسی‌شده Tab stop، Key handler و مقدار ARIA برای اندازه‌اش وجود ندارد.
- CEP Tablist فاقد رابطه روشن aria-controls/tabpanel در Markup مشاهده‌شده است و رویدادهای Tab صرفاً Click-based هستند.
- فیلد Search و Replace در CEP فقط Placeholder دارند.
- Textarea هر Segment در CEP Label صریح/قابل اتصال ندارد.
- اندازه متن CEP در بسیاری از کلاس‌ها 10–13px است؛ در پنل محدود میزبان، خوانایی باید واقعاً آزمایش شود.
- styles.css افزونه CEP از خانواده Vazirmatn نام می‌برد، اما Font Face یا فایل Font هم‌مسیر در پوشه Plugin فهرست‌شده مشاهده نشد؛ در نتیجه ممکن است به Fallback وابسته شود.

## 9.4 فارسی/RTL

الگوی پیشنهادی:

- Direction را در سطح محتوای فارسی اعمال کن، نه به‌صورت کورکورانه روی تمام اجزای فنی.
- مسیر فایل، ID، Hash، Timecode، نرخ نمونه‌برداری و شناسه Job را در bdi dir="ltr" نمایش بده.
- زمان و عدد فنی در محور Waveform باید جهت زمانی صریح و یکسان داشته باشد؛ آینه‌کردن ناخواسته محور زمان ممنوع.
- متن ترکیبی فارسی/انگلیسی باید با dir="auto" یا bdi محافظت شود.
- آیکون‌های Back/Forward باید بر اساس معنا و نه صرفاً چرخش CSS تعیین شوند.
- در خروجی Transcript، متن UTF-8 و زمان‌گذاری مستقل از جهت صفحه حفظ شود.

## 9.5 وضعیت WCAG

به دلیل فقدان Render و Screen Reader test، انطباق WCAG 2.2 AA تأیید نمی‌شود. شواهد منبع از تلاش برای Keyboard/RTL/Reduced Motion حمایت می‌کنند، اما Findings شماره 003 و 004 و تست‌های عملی باقی‌مانده مانع اعلام Conformance هستند.

---

# 10 — Technical & Runtime Findings

## 10.1 Frontend Staging

HTTP 200 برای پوسته SPA و Health endpoint مشاهده شد. پاسخ /healthz خود را Frontend Liveness معرفی می‌کند و به‌صراحت می‌گوید Backend Readiness را ادعا نمی‌کند. این تفکیک درست است.

## 10.2 Backend Staging

Backend /healthz پاسخ HEALTHY و Database connected داده است. این فقط Readiness Probe است و صحت تمام APIها، Auth، License یا Companion را اثبات نمی‌کند.

/api/v1/auth/me در درخواست بدون Credential، HTTP 401 پاسخ داد؛ این رفتار به‌تنهایی نقص نیست و نشانه اعمال Guard است.

## 10.3 Companion Routing

- کد Default: /api/v2/companion
- Client Health request: {baseUrl}/health
- Web Worker همه /api/* را به Backend Binding می‌فرستد.
- Backend فعلی Routeهای V1 برای Auth، License، Usage، Error Reporting و Health دارد؛ Routeهای /api/v2/companion/* را ندارد.
- درخواست مستقیم /api/v2/companion/health در Staging: 404 NOT_FOUND.
- Endpoint جایگزین Loopback در کد وجود دارد: http://127.0.0.1:47291/api/v2/companion.
- CSP واقعی Web Staging دارای connect-src 'self' است؛ بنابراین اتصال Cross-Origin به Loopback نیز از Web Origin مجاز نیست.

این زنجیره، علت P1 مربوط به Web Companion را با اطمینان بالا پشتیبانی می‌کند. این مورد برای CEP یکسان نیست؛ CEP HTML CSP جداگانه دارد و Loopback را مجاز می‌کند.

## 10.4 Shahab Runtime Probe

src/asr-core/ShahabLocalHttpClient.ts مسیر /api/shahab/runtime-status را درخواست می‌کند. این مسیر در Worker Staging پاسخ 404 می‌دهد. از آنجا که کد Browser ONNX مسیر دیگری دارد، این 404 لزوماً کل ASR را متوقف نمی‌کند؛ ولی شاخه Probe/SHahab در محیط Web باید محیط‌محور و شفاف شود.

## 10.5 D1 Schema

فهرست API برای audiocode-staging-db مقدار num_tables=0 گزارش کرد، ولی Query صرفاً خواندنی sqlite_master تعداد 25 جدول کاربردی نشان داد (به‌علاوه یک جدول داخلی Cloudflare). بنابراین مقدار فراداده فهرست با Schema Catalog تطابق نداشت. هیچ رکورد کاربری خوانده نشد. این تناقض به‌عنوان نقص مشاهده‌پذیری/Metadata ثبت شده، نه خرابی Schema.

جدول‌های کاربردی مشاهده‌شده:
account_profiles, admin_audit_events, admin_grant_requests, admin_incidents, analytics_daily_rollups, auth_lifecycle_tokens, device_seats, d1_migrations, error_reports, notification_preferences, notifications, offline_license_leases, payment_orders, payment_webhook_events, referral_attributions, referral_codes, referral_reward_ledger, revoked_jtis, schema_migrations, subscriptions, support_cases, support_messages, system_admin_memberships, usage_events, users.

## 10.6 Cloudflare Bindings و Observability

- Frontend Worker دارای ASSETS و Service Binding به Backend است.
- Backend Worker دارای D1 Binding و چهار Rate Limiter برای Auth، Usage، Error و License است.
- Pages Project برای AudioCode در فهرست قابل دسترسی مشاهده نشد.
- R2 در حساب قابل دسترسی فعال/قابل فهرست نبود؛ پاسخ حساب به‌عنوان R2 disabled/403 بازگشت. در معماری فعلی، عدم استفاده از Cloud Object Storage برای Audio می‌تواند با اصل local-only همسو باشد و در این گزارش به‌تنهایی نقص محصول محسوب نمی‌شود.
- KV و Durable Objects اختصاص‌یافته به AudioCode در فهرست مشاهده‌شده پیدا نشدند.
- Frontend Worker Logging فعال؛ Backend Worker Logging غیرفعال؛ Tracing برای هر دو غیرفعال.

## 10.7 Audio Workflow و Model

کد Handler ورودی وب، سقف 256 MiB و پسوندهای متداول صوتی را بررسی می‌کند. مسیر Import به‌صورت Fail-Closed Manifest و Lease را کنترل کرده و Session فعال را فقط پس از Ingest معتبر جایگزین می‌کند.

Browser ONNX Runtime به Web Worker و WASM وابسته است؛ وجود آن در Source به معنی پشتیبانی عملی روی همه دستگاه‌ها/مرورگرها نیست. Model install/OPFS/Memory Budget نیز در کد وجود دارد ولی با سخت‌افزار، Storage quota و مرورگر هدف باید واقعاً Qualified شود.

---

# 11 — Complete Issues Registry

## AUDIT-001 — Companion در Web Staging به Endpoint ناموجود متصل می‌شود

- **Severity:** P1
- **Category:** Runtime Integration / Product Workflow
- **Page/Route:** Studio / ASR runtime readiness
- **Exact Location:** src/host-bridge/companion/CompanionDiagnostics.ts:22–23; src/host-bridge/companion/CompanionWebClient.ts:390+; cloudflare/frontend/src/index.ts; cloudflare/backend/src/index.ts:587–632
- **User Task:** اجرای ASR از طریق Native Companion در Web Studio
- **Observed Behavior:** درخواست GET به /api/v2/companion/health در Frontend Staging پاسخ 404 NOT_FOUND داد.
- **Expected Behavior:** Endpoint پیش‌فرض باید پیش از نمایش Ready/Unavailable، واقعاً به Companion متصل شود یا به‌عنوان Unsupported در این محیط پنهان/غیرفعال شود.
- **Reproduction Steps:** بازکردن URL Staging؛ ارسال GET به /api/v2/companion/health؛ مشاهده 404.
- **Evidence:** EVID-006، EVID-007، EVID-008، EVID-009.
- **Root Cause:** Frontend، /api/* را به Backend می‌فرستد؛ Backend Routeهای V1 دارد و مسیر Companion V2 را پیاده‌سازی نمی‌کند. Loopback جایگزین نیز با CSP connect-src 'self' Web Staging مجاز نیست.
- **Root Cause Confidence:** HIGH — منبع کد + درخواست زنده + CSP زنده.
- **User Impact:** Web Studio نمی‌تواند از این مسیر به Native Companion متصل شود؛ ممکن است کاربر وضعیت خطا ببیند یا به Browser runtime محدود شود.
- **Proposed Decision:** REDESIGN integration boundary؛ RETAIN local-only privacy invariant.
- **Detailed Recommendation:** یک قرارداد صریح برای محیط‌های Web/CEP تعریف شود. Web Studio ابتدا Local Companion را از مسیر قابل اعتماد و مجاز کشف کند؛ اگر اتصال ممکن نیست، وضعیت دقیق «این میزبان از Companion پشتیبانی نمی‌کند» و مسیر Browser Local را نشان دهد. مسیر Companion هرگز از طریق Worker ابری به‌عنوان مقصد انتقال Audio استفاده نشود. مسیر CSP و Local IPC فقط پس از طراحی امنیت Origin تغییر کند.
- **Acceptance Criteria:** تست زنده Health/Handshake/IPC در میزبان پشتیبانی‌شده؛ درخواست Audio فقط به loopback/same-origin امن؛ CSP دقیقاً با معماری تأییدشده منطبق؛ هیچ ارسال Audio به Cloudflare Backend؛ Staging در نبود Companion پیام صادقانه نشان دهد.
- **Dependencies:** تصمیم پلتفرم Web، Native Companion، CSP و IPC.
- **Risks:** بازکردن بی‌قید Cross-Origin به localhost می‌تواند سطح حمله Localhost/CSRF را افزایش دهد؛ نباید با افزودن گسترده wildcard حل شود.

## AUDIT-002 — شکست Polling در CEP، Job قبلی را در State یتیم می‌گذارد

- **Severity:** P2
- **Category:** Interaction / Reliability / Recovery
- **Page/Route:** CEP — رونویسی
- **Exact Location:** packages/audition-cep-plugin/client/app.js:713–785
- **User Task:** ادامه یا لغو Job پس از قطع موقت ارتباط Companion
- **Observed Behavior:** در catch مربوط به Polling، Start دوباره فعال و Cancel غیرفعال می‌شود، اما state.activeJobId پاک یا Terminal نمی‌شود و persistActiveJob() نیز برای پاک‌کردن آن فراخوانی نمی‌شود. Polling بعدی هم از همان شاخه Error خودکار زمان‌بندی نمی‌شود.
- **Expected Behavior:** قطع ارتباط باید وضعیت «در حال بازیابی»/«اتصال از دست رفت» را نشان دهد؛ Job قبلی باید قابل Reconnect یا Cancel باقی بماند و Job تازه بدون تعیین تکلیف قبلی آغاز نشود.
- **Reproduction Steps:** اجرای Job؛ شبیه‌سازی قطع ارتباط Companion در فاصله Polling؛ مشاهده Error؛ بررسی وضعیت دکمه‌ها و شناسه Job.
- **Evidence:** EVID-010.
- **Root Cause:** شاخه خطای Polling UI را Reset می‌کند، اما State و Persistence شناسه Job را Sync نمی‌کند.
- **Root Cause Confidence:** HIGH در سطح Static Code Analysis؛ اجرا در CEP انجام نشد.
- **User Impact:** Job ممکن است در Companion فعال بماند، اما پنل امکان Cancel آن را از UI از دست بدهد؛ تلاش مجدد می‌تواند با Job قبلی تداخل پیدا کند.
- **Proposed Decision:** REDESIGN recovery state machine.
- **Detailed Recommendation:** حالت‌های مستقل CONNECTED, POLLING, CONNECTION_LOST, RECONNECTING, CANCEL_PENDING, COMPLETED, FAILED تعریف شوند. تا زمان Reconnect یا Cancel نهایی، شناسه Job حفظ و Start جدید قفل بماند. Backoff محدود و دکمه Retry واضح داشته باشد.
- **Acceptance Criteria:** قطع شبکه، Resume، Cancel، Restart CEP، و پاسخ دیرهنگام Job در تست خودکار پوشش داده شوند؛ Job یتیم ایجاد نشود؛ State UI با Remote Job همگام باشد.
- **Dependencies:** Companion Job lifecycle و Persistence.
- **Risks:** Retry بدون Idempotency ممکن است چند Job برای یک Source ایجاد کند.

## AUDIT-003 — تقسیم‌کننده اندازه Workspace برای صفحه‌کلید قابل استفاده نیست

- **Severity:** P2
- **Category:** Accessibility / Interaction
- **Page/Route:** Studio Workbench
- **Exact Location:** src/studio/StudioMainWorkspace.tsx:112–121
- **User Task:** تغییر نسبت ارتفاع Waveform و Transcript
- **Observed Behavior:** div دارای role=separator و Drag با onMouseDown است، اما در قطعه بررسی‌شده Tab stop، KeyDown، aria-valuemin/max/now یا الگوی Keyboard Resize وجود ندارد.
- **Expected Behavior:** کاربر فقط با صفحه‌کلید نیز بتواند Split را Focus و اندازه را کم/زیاد کند؛ مقدار جدید به Screen Reader اعلام شود.
- **Reproduction Steps:** از Keyboard-only وارد Studio شده و به ترتیب Focus عناصر برسید؛ مسیر Focus/Resize برای Separator بررسی شود.
- **Evidence:** EVID-011.
- **Root Cause:** Split Sash به‌صورت Drag handle ماوس پیاده‌سازی شده و مدل تعاملی ARIA برای Separator کامل نیست.
- **Root Cause Confidence:** HIGH در Source؛ اجرای واقعی Browser انجام نشد.
- **User Impact:** کاربران Keyboard-only یا برخی فناوری‌های کمکی ممکن است نتوانند نسبت Workspace را تغییر دهند.
- **Proposed Decision:** REDESIGN.
- **Detailed Recommendation:** الگوی WAI-ARIA Window Splitter/Separator، tabIndex=0، Arrow keys، Home/End، مقدارهای ARIA و Focus ring اضافه شود؛ برای Touch نیز Handle واضح و اندازه قابل لمس.
- **Acceptance Criteria:** Split با Arrow keys تغییر کند؛ مقدار در Screen Reader اعلام شود؛ Double-click Reset حفظ شود؛ رفتار RTL و Reduced Motion نیز قابل آزمون باشد.
- **Dependencies:** Layout state و Keyboard Shortcut policy.
- **Risks:** تغییر ناخواسته Focus یا تداخل با Shortcutهای Timeline؛ باید با Event scope محدود شود.

## AUDIT-004 — Tablist افزونه CEP و کنترل‌های متن Name/Relationship کامل ندارند

- **Severity:** P2
- **Category:** Accessibility / RTL / Interaction
- **Page/Route:** CEP — Editor و تب‌های بالایی
- **Exact Location:** packages/audition-cep-plugin/client/index.html:22–26,92–98; packages/audition-cep-plugin/client/app.js:419–510,864–879
- **User Task:** حرکت بین تب‌ها و جستجو/جایگزینی/ویرایش متن
- **Observed Behavior:** Tab buttons دارای role=tab و aria-selected هستند؛ در Markup مشاهده‌شده aria-controls و role=tabpanel/aria-labelledby وجود ندارد. Handlerها Click-based هستند و Arrow-key roving navigation دیده نشد. Search/Replace فقط Placeholder دارند و Textareaهای ساخته‌شده برای Segment Label صریح ندارند.
- **Expected Behavior:** رابطه Tab و Panel شفاف باشد؛ Tablist از Arrow/Home/End پشتیبانی کند؛ Search، Replace و هر Segment دارای Accessible Name واقعی باشند.
- **Reproduction Steps:** خواندن Markup/Handler؛ اجرای Keyboard و Screen Reader در CEP پس از در دسترس قرارگرفتن Adobe.
- **Evidence:** EVID-012.
- **Root Cause:** قرارداد دسترس‌پذیری ARIA در پوسته مستقل CEP با الگوی کامل Tab/TabPanel و Labelها تکمیل نشده است.
- **Root Cause Confidence:** HIGH در Source؛ تأیید Screen Reader pending.
- **User Impact:** کاربران Screen Reader ممکن است ارتباط Tab/Panel یا نام کنترل‌های ویرایش را درست دریافت نکنند.
- **Proposed Decision:** REDESIGN.
- **Detailed Recommendation:** هر Tab یک id ثابت و aria-controls؛ هر Panel دارای role=tabpanel، aria-labelledby و tabIndex مناسب؛ Arrow/Home/End؛ Label برای Search/Replace و Textareaها با نام Segment/Timecode.
- **Acceptance Criteria:** تست Accessibility Tree، Keyboard-only و NVDA/VoiceOver در محیط پشتیبانی‌شده؛ هیچ کنترل متنی بدون Name باقی نماند.
- **Dependencies:** CEP UI markup و event handling.
- **Risks:** تغییر Tab focus model ممکن است Shortcutهای میزبان را تحت‌تأثیر قرار دهد؛ باید در Host QA بررسی شود.

## AUDIT-005 — Backend Worker Logging خاموش است و Tracing در هر دو Worker فعال نیست

- **Severity:** P2
- **Category:** Observability / Runtime Recovery
- **Page/Route:** Cloudflare Staging / API
- **Exact Location:** Cloudflare Worker configuration for audiocode-backend-staging and audiocode-frontend-staging
- **User Task:** تشخیص خطای احراز هویت، License، Usage و اتصال سرویس
- **Observed Behavior:** Cloudflare Diagram، Backend Logging را غیرفعال، Frontend Logging را فعال و Tracing را برای هر دو غیرفعال نشان داد.
- **Expected Behavior:** لاگ‌های ساختاریافته، Correlation ID و Trace/metrics حداقلی برای خطاهای غیرحساس در مسیرهای حساس وجود داشته باشد.
- **Reproduction Steps:** خواندن وضعیت Worker Diagram/Configuration.
- **Evidence:** EVID-013.
- **Root Cause:** پیکربندی Logging/Tracing در محیط مشاهده‌شده ناقص است.
- **Root Cause Confidence:** HIGH برای وضعیت Config؛ اثر زمانی بر Incident واقعی مشاهده نشده.
- **User Impact:** تشخیص سریع علت شکست API و مسیر Recovery دشوارتر می‌شود؛ زمان حل مشکل ممکن است بالا برود.
- **Proposed Decision:** REDESIGN observability, not UI.
- **Detailed Recommendation:** Logging محدود، ساختاریافته و بدون داده صوتی/متن حساس؛ correlation id بین Frontend/Backend؛ Trace نمونه‌برداری‌شده؛ Retention و دسترسی مبتنی بر نقش.
- **Acceptance Criteria:** برای هر API شکست‌خورده، Trace قابل تطبیق و Error Code بدون PII وجود داشته باشد؛ Audio payload، transcript، token، cookie و secret هرگز Log نشود.
- **Dependencies:** Cloudflare account policy، privacy retention.
- **Risks:** Logging بیش از حد ممکن است داده حساس یا هزینه عملیاتی ایجاد کند.

## AUDIT-006 — بار شناختی زیاد در Toolbar اصلی Transcript

- **Severity:** P2
- **Category:** UX / Cognitive Load / Task Architecture
- **Page/Route:** Studio → Transcript Panel
- **Exact Location:** src/components/TranscriptPanel.tsx — Toolbar شامل Word interaction mode، Transcript layer، Pause markers، Advanced tools و ASR trigger
- **User Task:** خواندن و اصلاح رونویسی
- **Observed Behavior:** چند Segment/Toggle و عملیات پیشرفته در ناحیه اصلی ابزار متن قابل مشاهده هستند؛ ابزارهای هم‌ترازی، Script Diff، Lexicon، EDL و Subtitle Export نیز در Advanced Tools قرار دارند.
- **Expected Behavior:** در مسیر پیش‌فرض، کاربر فقط عملیات متن/اصلاح ضروری و وضعیت رونویسی را ببیند؛ ابزارهای تخصصی در Context مرتبط ظاهر شوند.
- **Reproduction Steps:** تحلیل ساختار JSX و کنترل‌های ساخته‌شده در Toolbar.
- **Evidence:** EVID-014.
- **Root Cause:** قابلیت‌های حرفه‌ای در یک سطح مشترک با عملیات پایه ارائه شده‌اند.
- **Root Cause Confidence:** MEDIUM — مشاهده Source قطعی است؛ اثر بر کاربر واقعی بدون Usability test اثبات نشده.
- **User Impact:** کاربر تازه‌وارد باید قبل از انجام وظیفه، معنای چند Mode را یاد بگیرد؛ احتمال خطای انتخاب Mode و کاهش وضوح.
- **Proposed Decision:** REDESIGN و Progressive Disclosure؛ هیچ قابلیت ضروری حذف نشود.
- **Detailed Recommendation:** نگه‌داشتن جستجو، متن، کنترل Play/ASR، Undo و ویرایش مستقیم در سطح اول؛ لایه‌ها، Pause markers و ابزارهای تخصصی فقط در منوی «ابزارهای بیشتر»؛ EDL/Align/Script Diff فقط در Context نیاز.
- **Acceptance Criteria:** کاربر تازه‌وارد بتواند بدون فهم اصطلاحات فنی، فایل را رونویسی و یک اشتباه متنی را اصلاح کند؛ ابزار حرفه‌ای با حداکثر دو تعامل قابل دسترس باشد؛ Task success در مطالعه کاربردپذیری اندازه‌گیری شود.
- **Dependencies:** User research و تصمیم درباره Beginner/Advanced mode.
- **Risks:** مخفی‌کردن بیش از حد ابزارهای حرفه‌ای؛ Shortcutها و Command Search باید حفظ شوند.

## AUDIT-007 — Shahab Runtime Status در Web Staging به 404 می‌رسد

- **Severity:** P3
- **Category:** Runtime / Feature Gating
- **Page/Route:** Studio ASR readiness
- **Exact Location:** src/asr-core/ShahabLocalHttpClient.ts:413; Worker /api/shahab/runtime-status
- **User Task:** نمایش وضعیت SHAHAB Runtime
- **Observed Behavior:** درخواست GET به /api/shahab/runtime-status در Frontend Staging 404 بازمی‌گرداند.
- **Expected Behavior:** Probe فقط در میزبان دارای Local Runtime انجام شود یا برای Web Host به شکل Unsupported/Not Installed مدل‌سازی شود.
- **Reproduction Steps:** GET به مسیر مذکور در Staging.
- **Evidence:** EVID-005.
- **Root Cause:** Endpoint مربوط به Local Runtime در Cloudflare Worker پیاده‌سازی نشده؛ Web app همچنان آن را درخواست می‌کند.
- **Root Cause Confidence:** HIGH در مورد 404؛ علت دقیق Feature Gate نیازمند اجرای Browser است.
- **User Impact:** خطای اضافی در Network/Diagnostics و وضعیت مبهم؛ Browser ONNX همچنان می‌تواند مسیر مستقلی داشته باشد.
- **Proposed Decision:** REDESIGN Feature Gate.
- **Detailed Recommendation:** تشخیص Host capability را پیش از درخواست انجام بده؛ در Browser-only deployment، Probe محلی حذف یا با Status غیرخطا جایگزین شود.
- **Acceptance Criteria:** هیچ 404 تکرارشونده برای Capability غیرقابل دسترس؛ Status صادقانه و مستقل از Browser ONNX.
- **Dependencies:** Host capability contract.
- **Risks:** حذف Probe بدون حفظ تشخیص نسخه Native می‌تواند تشخیص خطای CEP را ضعیف کند.

## AUDIT-008 — Shellهای Desktop و Mobile در مسیر فعال استفاده نمی‌شوند

- **Severity:** P3
- **Category:** Architecture / Design System / Maintainability
- **Page/Route:** UI Shells
- **Exact Location:** src/ui/desktop/DesktopAudioStudioApp.tsx; src/ui/mobile/MobileCompanionWorkspace.tsx; src/main.tsx
- **User Task:** تشخیص UI واقعی هر Platform
- **Observed Behavior:** Referenceهای Production برای این کامپوننت‌ها در جست‌وجوی Source پیدا نشد؛ Root فعلی App را به Bootstrapper می‌دهد.
- **Expected Behavior:** یک Shell فعال برای هر سطح محصول مشخص باشد؛ UIهای غیرمتصل یا حذف شوند یا رسماً به‌عنوان Prototype/Archive برچسب بخورند.
- **Reproduction Steps:** جست‌وجوی Reference در src؛ بررسی src/main.tsx.
- **Evidence:** EVID-015.
- **Root Cause:** Shellهای جایگزین در مخزن باقی مانده‌اند اما Root فعال آن‌ها را Mount نمی‌کند.
- **Root Cause Confidence:** HIGH برای مسیرهای استاتیک بررسی‌شده؛ Dynamic import در کل پروژه به‌طور Exhaustive نفی نشده است.
- **User Impact:** خطر اختلاف رفتار، نگهداری دو الگوی UX و تصور اشتباه درباره امکانات Mobile/Desktop.
- **Proposed Decision:** REMOVE یا ARCHIVE پس از تأیید Product Owner؛ نه حذف فوری.
- **Detailed Recommendation:** تصمیم صریح بگیر که کدام Shell پشتیبانی می‌شود؛ مسیرهای غیرقابل دسترسی را از Roadmap عمومی خارج کن یا به Build مجزای آینده منتقل کن.
- **Acceptance Criteria:** هر UI production دقیقاً یک Mount/Route و Test معتبر داشته باشد؛ Prototypeها از Bundle/Navigation عمومی خارج باشند.
- **Dependencies:** Platform roadmap.
- **Risks:** ممکن است Shellهای بدون Reference برای Host آینده برنامه‌ریزی شده باشند؛ قبل از حذف باید مالکیت روشن شود.

## AUDIT-009 — مستندات Package Manager با وضعیت واقعی Lockfile ناسازگار است

- **Severity:** P3
- **Category:** Engineering UX / Release Readiness
- **Page/Route:** Repository documentation
- **Exact Location:** README.md around package-manager/lockfile section; root package-lock.json and bun.lock
- **User Task:** نصب محیط توسعه و اجرای ممیزی امنیت زنجیره تأمین
- **Observed Behavior:** README ادعا می‌کند فقط bun.lock وجود دارد و root package-lock.json وجود ندارد؛ هر دو فایل در Working Tree و Git tracked بودند.
- **Expected Behavior:** سیاست Package Manager و lockfile واحد/صریح باشد و README دقیقاً با Repository همگام بماند.
- **Reproduction Steps:** بررسی git ls-files package-lock.json bun.lock و متن README.
- **Evidence:** EVID-016.
- **Root Cause:** متن مستندات پس از ورود/بازگشت lockfile به‌روز نشده یا سیاست چند Package Manager تعیین تکلیف نشده است.
- **Root Cause Confidence:** HIGH برای اختلاف متن و فایل؛ دلیل ایجاد lockfile تأیید نشده.
- **User Impact:** نصب‌های متفاوت، دو نسخه رزولوشن Dependency و ابهام در Supply-chain audit.
- **Proposed Decision:** REDESIGN documentation/toolchain policy.
- **Detailed Recommendation:** یک Package Manager رسمی انتخاب؛ CI آن را enforce؛ فقط Lockfile مجاز را نگه‌دار؛ دستورالعمل npm/bun و اسکریپت‌های داخلی را شفاف مستند کن.
- **Acceptance Criteria:** Lockfile policy با CI و README همخوان باشد؛ نصب Clean از صفر Deterministic باشد.
- **Dependencies:** Build/CI owners.
- **Risks:** حذف اشتباه Lockfile ممکن است Workflow برخی اسکریپت‌های npm/npx را بشکند.

## AUDIT-010 — مستندات Staging از Deployment فعلی عقب‌ترند

- **Severity:** P3
- **Category:** Operational Documentation
- **Page/Route:** Cloudflare Staging
- **Exact Location:** cloudflare/STAGING.md; cloudflare/frontend/README.md
- **User Task:** فهم وضعیت واقعی محیط برای توسعه و QA
- **Observed Behavior:** متن مستندات وضعیت تأییدشده قبلی را حوالی 2026-12-04/2026-12-03 نشان می‌دهد، در حالی که Deploymentهای Worker در 2026-12-11 به‌روزرسانی شده‌اند.
- **Expected Behavior:** هر Deployment جدید باید وضعیت شناسه/زمان/تست محیط را در سند مرجع به‌روز کند.
- **Reproduction Steps:** مقایسه تاریخ و متن فایل‌ها با Deployment زمان‌دار Cloudflare.
- **Evidence:** EVID-017.
- **Root Cause:** سند وضعیت عملیاتی با چرخه انتشار Sync نشده است.
- **Root Cause Confidence:** HIGH برای تفاوت تاریخ؛ علت فرآیندی فرضیه است.
- **User Impact:** QA ممکن است بر اساس Commit یا تست قدیمی نتیجه‌گیری کند.
- **Proposed Decision:** REDESIGN Release documentation.
- **Detailed Recommendation:** Staging report باید Generated/Reviewed timestamp، Worker version، Git SHA، Browser test matrix و Known gaps داشته باشد؛ اسناد قدیمی با نشان Historical نگه داشته شوند.
- **Acceptance Criteria:** وضعیت سند با Deployment جاری همخوان؛ هر تست دارای محیط/Commit/تاریخ.
- **Dependencies:** Release workflow.
- **Risks:** اتوماسیون ناقص می‌تواند مجدداً سند منسوخ تولید کند.

## AUDIT-011 — App.tsx نقطه تمرکز بیش از حد منطق‌های متفاوت است

- **Severity:** P3
- **Category:** Architecture / Maintainability / Regression Risk
- **Page/Route:** Root App / Studio
- **Exact Location:** src/App.tsx (~6,153 lines); HeaderNav.tsx, TranscriptPanel.tsx, SettingsCenterModal.tsx
- **User Task:** تغییر و توسعه وظایف اصلی بدون Regression
- **Observed Behavior:** Root App Handlerهای Project، Import، ASR، Model Install، Edit، History، Persistence، Export state و routing را کنار هم هماهنگ می‌کند.
- **Expected Behavior:** مرزهای Use Case و Domain State روشن باشند؛ Root فقط صفحه‌ها و جریان‌ها را Compose کند.
- **Reproduction Steps:** شمارش خطوط و بررسی Handlerها/Importها/Render tree.
- **Evidence:** EVID-018.
- **Root Cause:** رشد تدریجی یک Root Controller در کنار چند کامپوننت/Modal بزرگ.
- **Root Cause Confidence:** HIGH برای تمرکز کد؛ اثر Regression هنوز اندازه‌گیری نشده.
- **User Impact:** ریسک غیرمستقیم؛ تغییر یک قابلیت می‌تواند State چند وظیفه را تحت‌تأثیر قرار دهد.
- **Proposed Decision:** REBUILD orchestration boundary به‌صورت تدریجی؛ نه بازنویسی کل Engine.
- **Detailed Recommendation:** Domain service برای Project/Import/ASR/Editing/Export؛ Hook/Controllerهای کوچک با Contract؛ Root Shell فاقد منطق بیزینسی. هسته DSP/ASR و قراردادها حفظ شوند.
- **Acceptance Criteria:** هر Use Case مستقل Unit/Integration test داشته باشد؛ Root فقط جریان را Compose کند؛ هیچ State مشترکی دو Source of Truth نداشته باشد.
- **Dependencies:** Test coverage و Architecture boundary.
- **Risks:** Refactor بزرگ و زودهنگام می‌تواند Regression ایجاد کند؛ Vertical slice و رفتار برابر الزامی است.

## AUDIT-012 — D1 list metadata تعداد جدول‌ها را صفر نشان می‌دهد، Schema دارای جدول است

- **Severity:** P3
- **Category:** Cloudflare Metadata / Evidence Integrity
- **Page/Route:** Cloudflare D1
- **Exact Location:** audiocode-staging-db account listing vs sqlite_master
- **User Task:** شناخت Schema و وضعیت واقعی محیط
- **Observed Behavior:** فهرست D1 مقدار num_tables=0 را گزارش می‌کند، ولی Query روی sqlite_master تعداد 25 جدول کاربردی نشان می‌دهد.
- **Expected Behavior:** Metadata listing و Schema Catalog باید سازگار یا اختلاف آن قابل توضیح باشد.
- **Reproduction Steps:** مقایسه D1 list metadata با SELECT روی sqlite_master.
- **Evidence:** EVID-019.
- **Root Cause:** ROOT CAUSE UNVERIFIED — احتمالاً فیلد فهرست قدیمی/ناقص یا نحوه گزارش Metadata.
- **Root Cause Confidence:** LOW برای علت؛ HIGH برای اختلاف مشاهده‌شده.
- **User Impact:** گزارش‌های مدیریتی/ممیزی ممکن است Schema را خالی جلوه دهند.
- **Proposed Decision:** RETAIN D1 schema; investigate metadata reporting.
- **Detailed Recommendation:** Metadata را با API معتبر/داشبورد تطبیق؛ در اسناد Audit، Schema Query را مرجع تعداد جدول‌های واقعی قرار بده.
- **Acceptance Criteria:** تعداد جدول‌ها و Migrationها در دو نمای قابل اتکا سازگار شوند یا تفاوت مستند شود.
- **Dependencies:** Cloudflare D1 metadata semantics.
- **Risks:** تغییر Schema برای رفع یک مشکل صرفاً نمایشی ممنوع است مگر Root Cause ثابت شود.

---

# 12 — Ideal Product Blueprint

## 12.1 اصل محصول ایده‌آل

AudioCode باید یک کار را به‌صورت استثنایی خوب انجام دهد:

**تبدیل فایل گفتار به Transcript دقیق و قابل بازبینی، اصلاح تدوین‌شده و خروجی قابل اتکا — با پردازش محلی و کنترل کامل بر فایل اصلی.**

هر قابلیت دیگری باید به این زنجیره کمک کند، نه اینکه یک مقصد جدید در ناوبری بسازد.

## 12.2 معماری اطلاعات هدف

~~~text
AudioCode
├── Projects
│   ├── New Project
│   └── Recent Projects
├── Project Workspace
│   ├── 1. Source
│   ├── 2. Transcribe
│   ├── 3. Review & Edit
│   └── 4. Export
└── Settings
    ├── Privacy & Local Processing
    ├── Model & Storage
    ├── Language & Accessibility
    └── Diagnostics (Advanced)
~~~

**حذف از ناوبری عمومی:** Labها، Research، Data Factory/Model Factory، Security Lab، Developer Portal و Processing Graph. این ابزارها در صورت نیاز توسعه‌دهندگان باید در Build داخلی یا پنل Advanced Diagnostics و با مجوز مناسب باقی بمانند.

## 12.3 Navigation هدف

- ناوبری Home فقط «پروژه‌ها» و «تنظیمات».
- هنگام بازشدن پروژه، ناوبری پروژه با چهار مرحله ثابت.
- Stage فعلی همیشه در عنوان و Status مشخص.
- Back همیشه کاربر را به مرحله قبل برگرداند و State ذخیره‌شده را حفظ کند.
- کاربر نباید برای انجام Export از صفحه اصلی Lab یا پنل‌های مدیریتی عبور کند.
- در CEP، چهار Tab فعلی به یک پنل وظیفه‌محور با Header کوچک و 3 مرحله Source/Review/Export تبدیل شوند؛ تنظیمات عمومی در آیکون Settings، نه Tab هم‌وزن وظیفه اصلی.

## 12.4 Ideal Interaction Model

- One primary action per screen.
- One shared Project state.
- یک Timeline/Transcript Selection واحد.
- Progress/Cancel/Resume در همه Jobهای طولانی.
- Undo برای همه تغییرات قابل برگشت.
- Original Source همیشه محفوظ.
- هیچ پیشنهاد هوشمندی بدون Preview و Accept/Reject اعمال نشود.
- بدون Audio Upload به Cloud؛ وضعیت محلی‌بودن پردازش باید قبل و در طول Job قابل فهم باشد.

## 12.5 Ideal Error Recovery

هر خطا باید پنج سؤال را جواب دهد:

1. چه عملی شکست خورد؟
2. آیا Original Audio و Project حفظ شده‌اند؟
3. آیا Job هنوز در حال اجراست؟
4. بهترین اقدام بعدی چیست؟
5. آیا Retry داده/Job تکراری می‌سازد؟

نمونه پیام:
«اتصال به موتور محلی قطع شد. فایل صوتی و پروژه شما حفظ شده‌اند. پردازش قبلی هنوز تعیین تکلیف نشده؛ ابتدا اتصال را بازیابی یا آن را لغو کنید.»

---

# 13 — Ideal Page Specifications

## 13.1 صفحه Projects

- **هدف:** شروع پروژه یا ادامه پروژه قبلی.
- **کاربران:** همه کاربران.
- **وظیفه اصلی:** انتخاب فایل جدید یا بازگشت به آخرین پروژه.
- **محتوای ضروری:** دکمه «پروژه جدید»، فهرست اخیر، نام پروژه، Source filename و آخرین وضعیت.
- **اجزای اصلی:** Dropzone ساده در حالت Empty؛ Search فقط زمانی که تعداد پروژه از آستانه قابل تعریف بیشتر شد.
- **اجزای قابل حذف از سطح اول:** فیلترهای Status متعدد، انتخاب Grid/Table، Sort متعدد، نمایش Metadata غیرضروری.
- **Layout:** Header کوتاه، یک CTA، Recent list ساده.
- **تعامل:** بازکردن پروژه با Click/Enter؛ حذف پروژه با تأیید روشن و امکان Recovery در صورت پشتیبانی.
- **States:** Loading، Empty، Error، Recent Projects، No Search Results، Corrupt Item.
- **Mobile:** یک ستون، ناحیه انتخاب فایل و لیست اخیر.
- **RTL:** نام فایل و Metadata در bdi؛ اعداد با سیاست Locale.
- **وابستگی فنی:** Project Library، Import coordinator.
- **Acceptance:** ساخت پروژه جدید از Empty state حداکثر با یک اقدام اصلی؛ خطای Load، پروژه موجود را پنهان یا حذف نکند.

## 13.2 مرحله Source / Import

- **هدف:** دریافت فایل و تأیید منبع.
- **کاربر:** Editor/Creator.
- **وظیفه:** انتخاب فایل، فهم محدودیت‌ها، شروع Import.
- **محتوا:** نام، فرمت، اندازه، مدت پس از Decode، محل نگهداری محلی و وضعیت Persistence.
- **اجزای اصلی:** Drop/select، Progress، Cancel.
- **قابل حذف:** انتخاب چند مسیر فنی برای Storage یا Broker.
- **Layout:** یک Drop area؛ بعد از انتخاب، نمایش Summary و یک CTA «ادامه به رونویسی».
- **States:** Selected، Validating، Importing، Cancelling، Ready، Failed، Memory-only fallback.
- **Mobile:** File picker و Progress تمام‌عرض.
- **RTL:** File name/path در LTR isolation.
- **Dependencies:** AudioImportCoordinator، OPFS، MemoryBudgetManager.
- **Acceptance:** فایل خالی/بدفرمت/بیش‌ازحد مجاز، پروژه قبلی را تغییر ندهد؛ کاربر از حالت Persistent/Temporary مطلع شود.

## 13.3 مرحله Transcribe

- **هدف:** تولید متن زمان‌دار با مدل محلی.
- **کاربر:** همه کاربران؛ تنظیم مدل در حالت Advanced.
- **وظیفه:** آغاز پردازش با تنظیمات پیش‌فرض مطمئن.
- **محتوا:** زبان تشخیص، مدل فعال، حجم دانلود لازم، مقصد محلی ذخیره‌سازی و حریم خصوصی.
- **اجزای اصلی:** یک دکمه رونویسی، مدل/وضعیت، Progress، Cancel.
- **قابل حذف:** نام Runtime، ONNX Opset، تعداد Thread و جزئیات معماری از مسیر اصلی.
- **Layout:** خلاصه Source در بالا؛ وضعیت موتور؛ یک CTA در پایین/بالا.
- **States:** Checking، Model Download Consent، Downloading، Ready، Transcribing، Paused/Cancelled، Completed، Failed.
- **Mobile:** نمایش Progress و امکان Cancel با Touch target مناسب.
- **RTL:** درصدها، اندازه MB و زبان با bdi.
- **Dependencies:** Browser ONNX یا Native Companion.
- **Acceptance:** هیچ‌گاه «آفلاین» ادعا نشود مگر مدل محلی موجود و مسیر بدون Cloud تأیید شده باشد؛ حجم دانلود و مقصد ذخیره پیش از نصب نشان داده شود؛ خطا به مسیر جایگزین Local هدایت شود.

## 13.4 صفحه Review & Edit

- **هدف:** اصلاح متن و صوت در یک فضای همگام.
- **کاربر:** مبتدی تا حرفه‌ای.
- **وظیفه:** مرور متن، شنیدن محل، حذف/اصلاح کلمه و تصمیم‌گیری درباره پیشنهادها.
- **محتوای ضروری:** Transcript، Waveform، Play/Pause، Search، Undo، Save status، Suggestions count.
- **اجزای اصلی:** Transcript و Waveform به‌عنوان دو نمای یک Timeline واحد؛ یک Inspector Contextual.
- **قابل حذف از سطح اول:** Layer modes، Pause markers، Lexicon، Forced Align، Script Diff، EDL و ابزارهای DSP غیرمرتبط با Selection جاری.
- **Layout:** Desktop دو سطح اصلی؛ Timeline در نوار پایین/میانی و Transcript در صفحه؛ Inspector راست فقط هنگام انتخاب/نیاز. سه Pane فقط برای کاربر Professional و نمایشگر کافی.
- **تعامل:** انتخاب واژه روی متن، Playhead را به آن زمان می‌برد؛ انتخاب محدوده Waveform، متن مرتبط را Highlight می‌کند؛ Accept/Reject پیشنهاد باید Undo-able باشد.
- **States:** Transcript empty, Processing, Ready, Edited, Dirty, Saving, Saved, Conflict, Read-only.
- **Mobile:** Transcript/Review اولویت؛ Timeline controls ساده و بدون ابزار DSP متراکم.
- **RTL:** متن فارسی RTL؛ زمان/Track metadata LTR؛ محور زمانی هرگز ناخواسته Mirror نشود.
- **Dependencies:** Token model، History manager، audio transport.
- **Acceptance:** یک Source of Truth برای Selection، عدم از دست‌رفتن ویرایش در Refresh/Job failure، Undo دقیق، Playback sync قابل تأیید.

## 13.5 صفحه Export

- **هدف:** خروجی مطمئن با کمترین تصمیم.
- **کاربر:** همه.
- **وظیفه:** خروجی گرفتن از Audio و Transcript.
- **محتوای ضروری:** فرمت پیش‌فرض، مسیر خروجی، خلاصه کیفیت/مدت و نتیجه Export.
- **اجزای اصلی:** انتخاب Audio یا Transcript output؛ CTA روشن؛ Progress و Cancel.
- **قابل حذف از سطح اول:** تنظیمات تخصصی Sample Rate، RF64، Limiter، Crossfade، Normalization و متادیتا.
- **Layout:** گزینه‌های معمول در سطح اول؛ Advanced settings در یک گروه Collapse.
- **تعامل:** Preview تنظیمات؛ شروع Export؛ نمایش مسیر/نام فایل و Open action.
- **States:** Ready، Rendering، Failed، Cancelled، Completed.
- **Mobile:** Export preset و مقصد ذخیره ساده.
- **RTL:** نام فایل و زمان‌بندی LTR isolation.
- **Dependencies:** Render/Export pipeline.
- **Acceptance:** خروجی قابل Decode باشد؛ نام/فرمت/مدت/مسیر درست گزارش شود؛ شکست، فایل ناقص را به‌عنوان Complete معرفی نکند.

## 13.6 Settings

- **هدف:** تنظیم رفتار پایدار برنامه، نه پیکربندی هر Job.
- **کاربر:** همه؛ Advanced برای حرفه‌ای‌ها.
- **محتوای ضروری:** Privacy/Local processing، Model/Storage، Language، Appearance، Accessibility.
- **قابل حذف:** داشبورد فنی و جزئیات Runtime از صفحه Settings عادی.
- **Layout:** فهرست کوتاه دسته‌بندی با توضیح تک‌خطی؛ Advanced Diagnostics داخل بخش جدا.
- **تعامل:** Save status و Reset مستقل.
- **States:** Default، Modified، Saving، Error، Reset confirmation.
- **Mobile/RTL:** یک ستون، Focus order پایدار.
- **Dependencies:** Preferences/Lifecycle.
- **Acceptance:** تغییر تنظیمات هرگز Project/Audio را ناخواسته تغییر ندهد؛ تنظیم محلی/خصوصی با عبارت روشن نشان داده شود.

---

# 14 — Ideal User Flows

## 14.1 First-time user

1. Projects را باز می‌کند.
2. «پروژه جدید» یا Drop Audio را انتخاب می‌کند.
3. فایل Validate و Import می‌شود.
4. یک پیام ساده نشان می‌دهد: «فایل آماده است؛ برای ساخت متن ادامه دهید».
5. کاربر «شروع رونویسی» را می‌زند.
6. اگر مدل نصب نیست، اندازه دانلود و ذخیره‌سازی محلی توضیح داده می‌شود؛ کاربر تأیید می‌کند.
7. متن زمان‌دار آماده می‌شود.
8. کاربر در Transcript خطاها را اصلاح و Preview صوتی می‌کند.
9. «خروجی گرفتن» را می‌زند و Preset پیش‌فرض را می‌پذیرد.
10. نتیجه و مسیر فایل نشان داده می‌شود.

## 14.2 Existing user

1. پروژه اخیر در Home انتخاب می‌شود.
2. برنامه مستقیماً Workspace را باز می‌کند.
3. آخرین State/Revision بازیابی می‌شود.
4. کاربر بدون Wizard چندمرحله‌ای دوباره، تدوین را ادامه می‌دهد.
5. تغییرات Auto-save یا Save status آشکار است.

## 14.3 پیشنهاد تدوین هوشمند

1. موتور پیشنهادها را تولید می‌کند.
2. تعداد و نوع خلاصه می‌شود.
3. کاربر یک پیشنهاد را انتخاب می‌کند.
4. محدوده صوتی و متن مربوط Preview می‌شود.
5. کاربر Accept یا Reject می‌کند.
6. Commit در History ثبت می‌شود.
7. Undo فوراً در دسترس است.

## 14.4 خطای مدل یا Runtime

1. وضعیت مدل/موتور بررسی می‌شود.
2. خطا به زبان ساده اعلام می‌شود.
3. Original audio و Project سالم باقی می‌ماند.
4. Retry فقط پس از تعیین تکلیف Job قبلی انجام می‌شود.
5. اگر Companion موجود نیست، Browser local runtime پیشنهاد می‌شود؛ اگر آن هم آماده نیست، اقدام بعدی روشن ارائه می‌شود.
6. هیچ انتقال ابری خاموش یا ضمنی انجام نمی‌شود.

## 14.5 CEP / Adobe Audition

1. افزونه سند فعال Audition را می‌خواند.
2. Source identity و محدوده انتخاب را نمایش می‌دهد.
3. کاربر «رونویسی انتخاب» یا «رونویسی کل فایل» را انتخاب می‌کند.
4. Audio به Companion محلی و در Chunkهای محدود منتقل می‌شود.
5. Job قابل Cancel و Reconnect است.
6. نتیجه با Source identity جاری مقایسه می‌شود.
7. کاربر Transcript را بازبینی می‌کند.
8. خروجی/Marker/متن فقط بعد از تأیید کاربر به Host اعمال می‌شود.

---

# 15 — Keep / Redesign / Remove / Rebuild Matrix

| عنصر فعلی | حکم | دلیل و تصمیم هدف |
|---|---|---|
| AudioImportCoordinator و Manifest verification | **RETAIN** | حفاظت تراکنشی و منطق Fail-Closed ارزش بنیادی دارد |
| Browser local ONNX/WASM runtime | **RETAIN** | مسیر مستقل محلی و جایگزین Companion |
| Native Companion + secure IPC | **RETAIN / REDESIGN integration** | حفظ حریم خصوصی؛ رفع mismatch اتصال Web |
| Token timing / Waveform / History | **RETAIN** | هسته اصلی تدوین |
| Projects Hub | **REDESIGN** | یک CTA اصلی، Recent list، حذف Filter/Grid اضافی از سطح اول |
| سه‌پنجره‌ای بودن Studio | **REDESIGN** | دو نمای اصلی + Inspector وابسته؛ سه Pane برای Pro |
| Transcript toolbar | **REDESIGN** | Progressive Disclosure |
| Suggestions Panel | **REDESIGN** | نمایش مختصر و Contextual Preview |
| Export Modal | **REDESIGN** | Preset پیش‌فرض و Advanced به‌صورت Collapse |
| HeaderNav عمومی | **REDESIGN** | کاهش Chrome و تعداد ابزارهای دائمی |
| Lab routes عمومی | **REMOVE from user navigation** | ابزارهای داخلی، نه وظیفه اصلی مشتری |
| DesktopAudioStudioApp | **REMOVE/ARCHIVE after owner decision** | در Root فعال نیست؛ احتمال Shell موازی |
| MobileCompanionWorkspace | **REMOVE/ARCHIVE after owner decision** | در مسیر Root فعال نیست؛ به‌عنوان موبایل قابل انتشار فرض نشود |
| CEP چهار Tab | **REDESIGN** | مراحل Source/Review/Export؛ Settings ثانویه |
| Local-only policy | **RETAIN** | اصل محصول و حریم خصوصی |
| Advanced DSP / EDL / Align | **RETAIN, move to contextual Advanced** | ارزش حرفه‌ای؛ از سطح اصلی دور شود |
| App.tsx monolith | **REBUILD orchestration boundary** | تقسیم Use Caseها؛ موتورهای پایدار بازنویسی نشوند |
| Backend Worker routing | **REDESIGN only after privacy architecture** | مسیر Companion V2 فعلاً به 404 می‌رسد |
| Cloudflare R2/Audio Storage | **REMOVE from default architecture unless a verified requirement appears** | اصل پردازش محلی؛ عدم وجود R2 به‌تنهایی نقص نیست |

---

# 16 — Design System Blueprint

## 16.1 Typography

- فارسی و عربی: Vazirmatn self-hosted.
- لاتین عمومی: Vazirmatn یا System Sans با تست Code-switching.
- زمان، sample rate، ID، عدد دقیق: JetBrains Mono.
- متن Transcript: 15–16px؛ Line-height 1.7–2.0.
- متن توضیحی عادی: حداقل 13–14px در Desktop و 14–16px در Mobile؛ متون 10–11px فقط Metadata کم‌اهمیت.
- متن خطا و اقدام: حداقل 13px و با Contrast مناسب.

## 16.2 Color

- حفظ خانواده Neutral روشن + Deep Audio Canvas.
- Accent سبز/فیروزه‌ای موجود فقط برای Action/Selection فعال.
- رنگ Status همراه متن و Icon؛ نه صرفاً رنگ.
- Dark mode باید Contrast و Stateها را جداگانه پوشش دهد.
- هیچ رنگی صرفاً به دلیل سلیقه نباید به‌عنوان AA تأیید شود؛ محاسبه Contrast و تست واقعی در تمام ترکیب‌ها لازم است.

## 16.3 Spacing / Layout

- Base unit: 4px.
- فاصله‌های پرتکرار: 8/12/16/24px.
- Content max width در صفحه Projects؛ Studio تمام عرض با حداقل عرض مفید برای Waveform/Transcript.
- Header و Transport sticky فقط وقتی واقعاً عملیات حیاتی را در دسترس نگه دارند.
- Pane splitter قابل Keyboard و Touch باشد.

## 16.4 Buttons

- یک Primary action در هر View.
- Secondary برای اقدام مکمل.
- Tertiary/Ghost برای ابزارهای نادر.
- Destructive تنها در Context، با Undo یا Confirmation.
- Desktop hit target حداقل WCAG 2.2 AA target size و فاصله کافی؛ Mobile حداقل 44×44px به‌عنوان Target داخلی محصول.
- حالت Disabled باید دلیل قابل فهم داشته باشد، نه فقط opacity.

## 16.5 Forms

- Label صریح و Persistent.
- Placeholder فقط مثال، نه جایگزین Label.
- Validation نزدیک فیلد و خلاصه خطا در فرم.
- جهت ورودی بر اساس نوع داده؛ dir=auto برای متن آزاد و LTR برای مسیر/Hash/Time.
- Submit تکراری جلوگیری شود و وضعیت Pending نشان داده شود.

## 16.6 Navigation / Dialogs

- دو سطح اصلی: Projects و Workspace؛ تنظیمات عمومی ثانویه.
- Dialog فقط برای تصمیم واقعی یا تنظیم محدود؛ Wizard چندصفحه‌ای برای کار ساده نساز.
- هر Dialog باید Focus trap، Escape behavior، Focus return و Label واضح داشته باشد.
- Lab/Diagnostics در Navigation عمومی نباشد.

## 16.7 States

تمام اجزای حیاتی باید Default, Hover, Focus, Active, Disabled, Loading, Empty, Error, Success, Cancelled, Read-only, Conflict را با Feedback مستقل تعریف کنند.

## 16.8 RTL

از margin-inline, padding-inline, inset-inline, text-align:start/end و bdi استفاده شود. محور زمان، فایل‌نام، شناسه‌ها، عدد فنی و Speaker labels باید با قرارداد جهت مستقل تعریف شوند.

---

# 17 — Competitive Benchmark

این مقایسه بر مبنای صفحات رسمی قابل دسترسی تا 2026-12-11 است. هدف، اقتباس الگو است نه کپی UI.

| مرجع | الگوی بررسی‌شده | ارزش برای AudioCode | قابل اقتباس | نامناسب برای کپی |
|---|---|---|---|---|
| Descript | ویرایش رسانه از طریق متن؛ Transcript زمان‌دار و حذف Filler با امکان Review | نزدیک‌ترین الگوی Task-first بین متن و صدا | Transcript به‌عنوان سطح اصلی تدوین؛ Preview تصمیم‌های حذف؛ Undo/Review | اتکای کامل به مدل Cloud یا افزودن ابزارهای تولید ویدئو/محتوا که هدف AudioCode نیست |
| Otter | Playback همگام با متن، جستجو، Timecode و Speaker labels | پیوند Playback/Transcript را برای درک و اصلاح سریع تقویت می‌کند | Highlight کلمه در پخش، Speed control و جستجوی زمینه‌دار | مدل Meeting/Collaboration و ویژگی‌های سازمانی نامرتبط |
| Linear | Project overview ساده، Search سریع و Shortcutهای Contextual | ابزارهای پیچیده را بدون منوی دائمی در دسترس نگه می‌دارد | Search/Command surface و Shortcutهای منسجم | چرخه‌های مدیریت Task و Metadata پروژه که برای تدوین صوت لازم نیست |
| Figma Dev Mode | Inspector اختصاصی، نمایش Component/Variable و وضعیت Handoff | جداسازی نیاز حرفه‌ای/فنی از تجربه اصلی را نشان می‌دهد | یک Advanced inspector/diagnostics جدا و قرارداد Design Token روشن | Workspace پیچیده طراحی؛ AudioCode از Figma به‌عنوان ابزار یا وابستگی استفاده نمی‌کند |
| Notion | Viewهای مختلف روی یک داده واحد و امکان تغییر چیدمان/فیلتر | یک Project model می‌تواند چند View داشته باشد بدون چند نسخه داده | نمایش Recent/All/Archived به‌عنوان View روی همان پروژه‌ها، در صورت نیاز واقعی | Viewهای زیاد و Database filtering پیشرفته در شروع برنامه |
| Stripe Dashboard | جستجوی یکپارچه منابع مختلف و نمایش جزئیات در جای مناسب | در صورت وجود Billing/Admin، Search و status-first diagnosis مفید است | جستجوی سراسری در بخش Admin و خطایابی مبتنی بر Event | ساخت داشبورد مدیریتی شلوغ در UI تدوین‌کننده |

## 17.1 منابع مرجع

1. Descript Features — https://www.descript.com/features
2. Descript text-based editing — https://www.descript.com/video-editing
3. Otter Features — https://otter.ai/features
4. Otter transcription of existing recording — https://help.otter.ai/hc/en-us/articles/360059448294-Transcribe-an-existing-conversation-recording
5. Linear Projects — https://linear.app/docs/projects
6. Linear Search — https://linear.app/docs/search
7. Linear Issues — https://linear.app/docs/creating-issues
8. Figma Dev Mode — https://help.figma.com/hc/en-us/articles/15023124644247-Guide-to-Dev-Mode-in-Figma
9. Figma Variables in Dev Mode — https://help.figma.com/hc/en-us/articles/27882809912471-Variables-in-Dev-Mode
10. Notion Views/Filters/Sorts — https://www.notion.com/help/views-filters-and-sorts
11. Stripe Dashboard Search — https://docs.stripe.com/dashboard/search

---

# 18 — Prioritized Redesign Roadmap

این Roadmap فقط پیشنهاد است و مجوز اجرا نیست.

## R0 — پیش‌شرط‌های تصمیم محصول

1. تأیید رسمی Product scope: Adobe Audition primary، Web Studio secondary.
2. تعیین قرارداد یکسان Workflow میان Web و CEP.
3. تصمیم معماری برای Companion: فقط Local/Loopback؛ هیچ Cloud Audio proxy.
4. تصمیم درباره Shellهای غیرمتصل و Lab navigation.

## R1 — رفع شکست‌های وظیفه‌ای و بازیابی (P1/P2)

1. اصلاح مسیر Web Companion و Capability gating.
2. بازطراحی State Machine بازیابی CEP Job.
3. Keyboard/ARIA برای Splitter و CEP Tabs.
4. فعال‌سازی Observability امن و کم‌داده برای Backend.
5. جلوگیری از Job duplicate و orphan.

## R2 — Simplify Core Workflow

1. Projects Home ساده.
2. چهار مرحله ثابت پروژه.
3. Transcribe page با توضیح دقیق Local Model installation.
4. Review workspace با Transcript/Waveform unified selection.
5. Export preset-first.
6. Settings کوتاه + Advanced Diagnostics.

## R3 — Design System و Shell مشترک

1. Token Contract مشترک وب/CEP.
2. Typography/RTL مشترک.
3. Components پایه Button/Input/Status/Progress/Transcript row.
4. رفتار Focus/Keyboard/Touch یکپارچه.
5. عدم اجبار به یک Layout یکسان برای پنل محدود CEP و وب تمام‌صفحه.

## R4 — معماری داخلی

1. استخراج Workflow serviceهای Project/Import/ASR/Review/Export.
2. حفظ قراردادهای موجود و موتورهای تست‌شده.
3. حذف/Archive Shellهای Dead پس از تصمیم مالک محصول.
4. حذف Lab از Navigation عمومی؛ حفظ دسترسی Developer-only.
5. همگام‌سازی مستندات، lockfile و Staging status.

## R5 — Qualification واقعی

1. Browser matrix Chrome/Firefox/Safari/Edge.
2. viewport matrix و Zoom/reflow.
3. Screen Reader و Keyboard-only.
4. Adobe Audition روی macOS و Windows واقعی.
5. Audio fixtureهای فارسی/انگلیسی/Code-switching/Noise/Multitrack.
6. سنجش usability با کاربران تازه‌وارد و حرفه‌ای.
7. Release gate با تست نصب/امضا/Upgrade/Rollback.

---

# 19 — Acceptance Criteria

## 19.1 Task success

- کاربر تازه‌وارد بدون آموزش بتواند فایل معتبر را Import کند، رونویسی محلی انجام دهد، متن را اصلاح کند و خروجی بگیرد.
- حداقل 90% موفقیت در تست وظیفه از پیش تعریف‌شده با کاربران نماینده؛ نمونه و روش آزمون باید ثبت شود.
- تعداد مراحل، زمان و خطاهای کاربر ثبت و قبل/بعد مقایسه شود.

## 19.2 Privacy / Local processing

- هیچ Request شامل raw audio یا transcript به Cloud API ارسال نشود.
- مدل می‌تواند از منبع دانلودی مشخص و تأییدشده دریافت شود؛ مدل صوت با داده کاربر اشتباه گرفته نشود.
- User-facing privacy status دقیق و قابل آزمون باشد.
- نبود Companion باعث fallback بی‌صدا به Cloud نشود.

## 19.3 Import integrity

- فایل صفر بایت، فرمت نامعتبر، فایل مخرب یا فایل بزرگ‌تر از سقف، پروژه فعلی را تغییر ندهد.
- اگر OPFS unavailable شد، Memory-only mode به‌وضوح نشان داده شود.
- همه Resource Leaseها در Abort/Failure آزاد شوند.

## 19.4 ASR lifecycle

- Model download size/hash/target storage قبل از شروع مشخص باشد.
- عدم وجود مدل، وضعیت Fail را صادقانه نمایش دهد.
- Cancel/Retry باعث Job تکراری نشود.
- Model source، version، hash و runtime provenance در نتیجه قابل ردیابی باشد.

## 19.5 Review/Editing

- انتخاب واژه در Transcript و Waveform همگام باشد.
- هر عملیات ویرایشی با Undo قابل برگشت باشد.
- پیشنهادهای هوشمند هیچ‌گاه بدون Accept صریح اعمال نشوند.
- Original Audio هرگز از بین نرود.

## 19.6 Export

- خروجی با Decoder مستقل قابل بازشدن باشد.
- Sample rate/channel/duration/format با درخواست تطابق داشته باشد.
- Failed/Cancelled export با فایل سالم اشتباه گرفته نشود.
- نام و مسیر خروجی برای RTL/LTR صحیح نمایش داده شود.

## 19.7 Accessibility

- WCAG 2.2 AA با تست Automated و Manual بررسی شود.
- تمام کنترل‌ها Keyboard accessible و نام‌گذاری‌شده باشند.
- Focus indicator قابل دیدن باشد.
- Contrast در Light/Dark به‌صورت اندازه‌گیری‌شده تأیید شود.
- role=tablist، separator، slider و Dialogها از الگوهای کامل ARIA پیروی کنند.
- صفحه در Zoom 200% و Reflow بدون از دست‌رفتن وظیفه اصلی قابل استفاده باشد.

## 19.8 Responsive / RTL

- تست واقعی در 360، 390، 768، 1024، 1280 و 1440px.
- فارسی/انگلیسی ترکیبی، عدد فارسی/لاتین، File path، Timecode، نام Track و Export preview.
- عدم Horizontal overflow ناخواسته.
- هدف‌های Touch مناسب و قابل دسترس.

## 19.9 Runtime / Recovery

- قطعی شبکه هنگام Import، ASR، Polling، Export و Save شبیه‌سازی شود.
- کاربر همیشه بداند عملیات ادامه دارد، لغو شده یا شکست خورده.
- Restart صفحه/CEP نباید Job فعال را یتیم کند.
- Backend log بدون PII/Audio content قابل همبستگی باشد.

## 19.10 Adobe Host

- نصب/حذف CEP روی macOS و Windows.
- اجرای واقعی Adobe Audition نسخه‌های اعلام‌شده.
- خواندن سند فعال، Selection، Sample rate، Channel count و Duration.
- جلوگیری از اعمال نتیجه روی سند جایگزین‌شده.
- Host marker/playhead behavior و long-session test.
- بسته نصب امضا/Notarize شود طبق هدف انتشار.

---

# 20 — Evidence Index

## 20.1 شواهد مخزن و Source

| ID | شاهد | محل/روش | یافته‌های مرتبط |
|---|---|---|---|
| EVID-001 | Repo identity و Git baseline | Remote Commander؛ git remote, branch, HEAD, status | Scope و Baseline |
| EVID-002 | Canonical audit folder | PRODUCTION-READINESS/AUDIT/; previous report/history | محل گزارش |
| EVID-003 | Current web HTML response | GET Frontend Staging / | دسترسی وب |
| EVID-004 | HTTP routes/health/auth | GET /, /projects, /studio, /healthz, /api/v1/crypto/public-key, /api/v1/auth/me | Runtime |
| EVID-005 | Shahab status response | GET /api/shahab/runtime-status → 404 | AUDIT-007 |
| EVID-006 | Companion route response | GET /api/v2/companion/health → 404 | AUDIT-001 |
| EVID-007 | Frontend CSP/security headers | HTTP response headers | AUDIT-001 |
| EVID-008 | Frontend worker routing | cloudflare/frontend/src/index.ts | AUDIT-001 |
| EVID-009 | Backend Worker route allowlist | cloudflare/backend/src/index.ts:587–632 | AUDIT-001 |
| EVID-010 | CEP poll/reconnect code | packages/audition-cep-plugin/client/app.js:713–785 | AUDIT-002 |
| EVID-011 | Mouse-only split sash | src/studio/StudioMainWorkspace.tsx:112–121 | AUDIT-003 |
| EVID-012 | CEP tabs and form markup | packages/audition-cep-plugin/client/index.html:22–26,92–98 | AUDIT-004 |
| EVID-013 | Worker observability config | Cloudflare Worker Diagram | AUDIT-005 |
| EVID-014 | Transcript Toolbar | src/components/TranscriptPanel.tsx JSX | AUDIT-006 |
| EVID-015 | Root mount and unused UI shells | src/main.tsx; DesktopAudioStudioApp.tsx; MobileCompanionWorkspace.tsx | AUDIT-008 |
| EVID-016 | Package-lock mismatch | README + git ls-files package-lock.json bun.lock | AUDIT-009 |
| EVID-017 | Staging doc date drift | cloudflare/STAGING.md, cloudflare/frontend/README.md, Worker Deployment dates | AUDIT-010 |
| EVID-018 | Root app concentration | src/App.tsx, component line counts and handlers | AUDIT-011 |
| EVID-019 | D1 schema metadata comparison | D1 list + SELECT on sqlite_master | AUDIT-012 |

## 20.2 شواهد زیرساخت

- Frontend Worker: audiocode-frontend-staging، active deployment شناسایی‌شده در 2026-12-11؛ ASSETS + BACKEND Service Binding.
- Backend Worker: audiocode-backend-staging، active deployment شناسایی‌شده در 2026-12-11؛ D1 + Rate Limit bindings.
- D1 Staging: audiocode-staging-db؛ schema catalog شامل 25 جدول کاربردی.
- Pages: فهرست قابل دسترسی Project مخصوص AudioCode نشان نداد.
- KV: Namespace اختصاصی AudioCode در فهرست مشاهده‌شده نبود.
- Durable Objects: Namespace اختصاصی AudioCode در فهرست مشاهده‌شده نبود.
- R2: در حساب این نشست فعال/قابل فهرست نبود.
- Frontend Logs: Enabled.
- Backend Logs: Disabled.
- Traces: Disabled for both Workers.

## 20.3 شواهد منفی و محدوده استنتاج

- HTTP 200 روی SPA، اثبات React hydration/interaction نیست.
- وجود Component و Test file، اثبات اجرای واقعی Component در Production نیست.
- وجود CEP Manifest، اثبات نصب یا اجرای Adobe Audition نیست.
- Source handler، اثبات دقت ASR یا کیفیت Transcript در Audio واقعی نیست.
- 404 یک Endpoint محلی/ویژه، به‌تنهایی اثبات شکست تمام ASR نیست.
- نبود Resource در فهرست قابل مشاهده، اثبات نبود آن در کل حساب‌ها/Organizationهای دیگر نیست.

---

# 21 — Limitations & Unverified Items

## 21.1 موارد بررسی‌نشده

- Browser DOM/Visual rendering.
- Screenshotهای واقعی.
- Click/Keyboard interaction در سایت.
- Visual states مانند Hover/Focus/Disabled/Loading در صفحه Renderشده.
- Responsive viewport matrix.
- Cross-browser matrix (Chrome, Firefox, Safari, Edge).
- Screen reader و WCAG audit کامل.
- Test واقعی Audio Upload و Transcription.
- Model download/OPFS quota روی Browser واقعی.
- Browser Worker WASM/SIMD و حافظه روی دستگاه هدف.
- اجرای Native Companion روی دستگاه کاربر.
- Adobe Audition CEP واقعی روی macOS/Windows.
- بسته نصب signed/notarized و Upgrade/Rollback.
- تست multi-track و long-duration audio.
- تست Production و دامنه رسمی Production.
- خواندن Worker Logs/Traces؛ فقط وضعیت Logging مشاهده شد.
- اجرای Build/Test Suite در این ممیزی.

## 21.2 Coverage Matrix

| حوزه | وضعیت | شواهد / محدودیت |
|---|---|---|
| Repository Baseline | PASSED | Remote/branch/HEAD/status تأیید شد |
| Website Availability | PASSED | HTTP 200 برای Staging و Health |
| Product Inventory | PARTIALLY VERIFIED | Router و Source؛ Browser DOM unavailable |
| User Task Mapping | PARTIALLY VERIFIED | Source/handlers/docs؛ بدون User test |
| Visual Audit | PARTIALLY VERIFIED | CSS/JSX ایستا؛ Screenshot/Render انجام نشد |
| UX Audit | PARTIALLY VERIFIED | معماری و تراکم از کد؛ اثر واقعی تست نشده |
| Interaction Audit | PARTIALLY VERIFIED | Source handler؛ اجرای تعاملی انجام نشد |
| Responsive Audit | PARTIALLY VERIFIED | Breakpoints در Source؛ viewport rendering انجام نشد |
| Accessibility | PARTIALLY VERIFIED | Static ARIA/Keyboard؛ Screen Reader و WCAG test pending |
| Persian / RTL | PARTIALLY VERIFIED | Source و CSS؛ نمونه‌های زنده/دستگاهی تست نشد |
| Cross-Browser | UNVERIFIED | هیچ Browser matrix اجرا نشد |
| Audio Workflow | PARTIALLY VERIFIED | مسیر کد Import/ASR؛ Audio واقعی اجرا نشد |
| Runtime | PARTIALLY VERIFIED | HTTP health/404؛ React/Worker runtime end-to-end انجام نشد |
| Frontend Forensics | PARTIALLY VERIFIED | ساختار و کد اصلی خوانده شد؛ exhaustive component-by-component review نیست |
| Backend Forensics | PARTIALLY VERIFIED | Route allowlist، Health و Config؛ همه Handlerها تست نشدند |
| Cloudflare | PARTIALLY VERIFIED | Worker diagrams, GET, D1 schema و resource listing |
| Security Boundaries | PARTIALLY VERIFIED | CSP، route allowlist و Local-only source؛ penetration test نیست |
| Ideal Architecture | PASSED | Blueprint مستقل آماده شد |
| Ideal Page Blueprint | PASSED | شش سطح صفحه/مرحله مشخص شد |
| Adversarial Review | PARTIALLY VERIFIED | نقد طراحی/ریسک ایستا؛ بازبینی مستقل کد و UX واقعی باقی است |
| Independent Verification | PARTIALLY VERIFIED | یافته‌های اصلی با Source/HTTP مقابله شدند؛ Browser/Host verification ناقص |

## 21.3 محدودیت‌های Cloudflare

دسترسی خواندنی به منابعی که در حساب جاری قابل مشاهده بودند انجام شد. R2 فعال نبود و هیچ تغییر برای فعال‌سازی انجام نشد. هیچ Secret value، داده کاربران یا محتوای صوتی خوانده نشد. Production target با قطعیت کشف نشد.

## 21.4 موارد نیازمند بررسی مجدد

1. آیا Companion باید از Web Studio پشتیبانی کند یا فقط از CEP/Native host؟
2. آیا Shellهای Desktop/Mobile مسیر آینده‌اند یا کد مرده؟
3. آیا مسیر /api/shahab/runtime-status باید در Web کاملاً Gate شود؟
4. آیا Deployment Staging از Source همان SHA ثبت‌شده در Git ساخته شده است؟ این نگاشت در این ممیزی اثبات نشد.
5. آیا Browser-only Web Studio از نظر ASR کیفیت، latency، persistence و compatibility آماده انتشار است؟ این گزارش آن را تأیید نمی‌کند.

---

# 22 — Independent Review

## Reviewer A — Product Critic

**اعتراض:** حذف Labها ممکن است دسترسی کاربران متخصص به ابزارهای ضروری را مختل کند.  
**نتیجه:** Labها حذف فنی نمی‌شوند؛ از Navigation کاربر عادی خارج و در مسیر Developer/Diagnostics باقی می‌مانند. قابلیت‌های حرفه‌ای ضروری نیز در مرحله Review/Advanced حفظ می‌شوند.

## Reviewer B — UX Researcher

**اعتراض:** تراکم Toolbar از روی JSX به‌تنهایی اثبات سردرگمی کاربر نیست.  
**نتیجه:** AUDIT-006 با Confidence متوسط ثبت شد و Acceptance آن صریحاً User Study می‌خواهد. گزارش آن را Observation از ساختار و Hypothesis درباره اثر کاربر تفکیک می‌کند.

## Reviewer C — Principal Designer

**اعتراض:** چهار مرحله ثابت ممکن است برای کاربر بسیار حرفه‌ای بیش از حد Wizard-like باشد.  
**نتیجه:** مراحل به‌عنوان Stage map و Status نمایش داده می‌شوند، نه Wizard اجباری. Jump بین مراحل در صورت آماده‌بودن داده مجاز است.

## Reviewer D — Accessibility Specialist

**اعتراض:** حذف کنترل‌های پیشرفته ممکن است کاربران Keyboard یا Screen Reader را از وضعیت‌ها محروم کند.  
**نتیجه:** Simplification فقط تعداد کنترل‌های سطح اول را کم می‌کند؛ نام‌گذاری، Focus، Keyboard, Undo و Status announcement الزامی‌تر می‌شود.

## Reviewer E — Software Architect

**اعتراض:** بازنویسی کامل App.tsx و هسته ASR هزینه/ریسک بالایی دارد.  
**نتیجه:** پیشنهاد، Rebuild مرزهای Orchestration به‌صورت تدریجی است؛ Import/ASR/Timeline engine و قراردادهای دارای آزمون حفظ شوند.

## Reviewer F — Security Reviewer

**اعتراض:** حل Companion با افزودن 127.0.0.1 به CSP ممکن است سطح حمله localhost را بالا ببرد.  
**نتیجه:** راه‌حل صرفاً بازکردن CSP نیست. باید Origin validation، loopback allowlist، handshake، request authentication و سیاست CSP دقیق با هم طراحی شوند؛ Audio نباید از Backend Cloud عبور کند.

## Reviewer G — Adversarial Reviewer

**اعتراض:** شاید مشکل اصلی UI نیست و Release readiness، مدل/Installer و Host integration است.  
**نتیجه:** درست است؛ Product Blueprint به‌تنهایی انتشار تجاری را ممکن نمی‌کند. README وضعیت انتشار عمومی را BLOCKED اعلام می‌کند. طراحی باید از این واقعیت پیروی کند و Release gate را جایگزین نکند.

---

# 23 — Final Verdict

## 23.1 حکم نهایی

**PARTIALLY COMPLETED**

ممیزی توانست مخزن مجاز و محیط Staging را تأیید کند، مسیر ثابت گزارش را از تاریخچه مخزن پیدا کند، ساختار اصلی Web/CEP، منطق Import و ASR، Workerهای Cloudflare و Schema دیتابیس Staging را به‌صورت خواندنی بررسی کند، چند ناسازگاری واقعی را با Source و درخواست زنده تأیید کند و Blueprint مستقل محصول را تهیه کند.

اما به‌دلیل در دسترس نبودن Browser context، تست‌های واقعی تعامل/Responsive/Screen Reader، اجرای صوت واقعی، Cross-browser و اجرای واقعی Adobe Audition انجام نشدند. بنابراین این مأموریت **COMPLETED نیست**.

## 23.2 تعداد پوشش‌ها

- خانواده Route وب: 8 (از Source شناسایی شدند؛ نه همه به‌صورت Renderشده)
- Tabهای پنل CEP: 4 (از Markup شناسایی شدند؛ نه در میزبان واقعی)
- وظایف/Workflowهای استخراج‌شده: 12
- Issueهای ثبت‌شده: 12
- P0: 0
- P1: 1
- P2: 5
- P3: 6
- P4: 0

## 23.3 وضعیت Blueprint

Blueprint مستقل شامل IA، Navigation، صفحات و مراحل، User Flowها، مدل Interaction، طراحی RTL/Responsive، Error Recovery، Keep/Redesign/Remove/Rebuild، Design System و معیارهای پذیرش تهیه شد.

## 23.4 وضعیت تغییرات

- Product code: **هیچ تغییری انجام نشد.**
- Product configuration: **هیچ تغییری انجام نشد.**
- Cloudflare resource/settings: **هیچ تغییری انجام نشد.**
- Database rows/Schema: **هیچ تغییری انجام نشد.**
- Git branch/commit/merge/rebase/reset/checkout: **هیچ‌کدام انجام نشد.**
- Existing untracked user files: **دست‌نخورده باقی ماندند.**
- تنها تغییر مجاز این مأموریت: ایجاد همین فایل گزارش Markdown.

## 23.5 توصیه نهایی

قبل از هر بازسازی بصری، ابتدا تصمیم محصولی درباره مرز Web Studio و Adobe CEP و معماری Companion گرفته شود. سپس P1 و P2ها رفع شوند و با مرورگر واقعی/Adobe Host، معیارهای پذیرش مرحله‌به‌مرحله اجرا شوند. تا آن زمان، این گزارش باید به‌عنوان Blueprint و ممیزی نیمه‌تأییدشده استفاده شود، نه گواهی انتشار یا تضمین کیفیت Runtime.

---

## Appendix A — Core Source Paths Reviewed

- AGENTS.md
- CLAUDE.md
- README.md
- package.json
- src/main.tsx
- src/App.tsx
- src/index.css
- src/utils/studioRouter.ts
- src/studio/StudioMainWorkspace.tsx
- src/studio/StudioLabRouterView.tsx
- src/studio/StudioModalsHost.tsx
- src/studio/layoutUtils.ts
- src/components/ProjectsHubView.tsx
- src/components/HeaderNav.tsx
- src/components/TranscriptPanel.tsx
- src/components/SuggestionsPanel.tsx
- src/components/WaveformCanvas.tsx
- src/components/SettingsCenterModal.tsx
- src/components/RenderExportModal.tsx
- src/workflow/AudioImportCoordinator.ts
- src/workflow/UnifiedLocalAsrWorkflowService.ts
- src/asr-core/BrowserOnnxAsrRuntimeAdapter.ts
- src/asr-core/NativeCompanionAsrRuntimeAdapter.ts
- src/asr-core/ShahabLocalHttpClient.ts
- src/host-bridge/companion/CompanionWebClient.ts
- src/host-bridge/companion/CompanionDiagnostics.ts
- cloudflare/STAGING.md
- cloudflare/frontend/README.md
- cloudflare/frontend/src/index.ts
- cloudflare/frontend/wrangler.staging.toml
- cloudflare/backend/src/index.ts
- cloudflare/backend/wrangler.staging.toml
- packages/audition-cep-plugin/CSXS/manifest.xml
- packages/audition-cep-plugin/client/index.html
- packages/audition-cep-plugin/client/app.js
- packages/audition-cep-plugin/client/styles.css
- packages/audition-cep-plugin/jsx/auditionHost.jsx

## Appendix B — Method Integrity

تمام درخواست‌های محیط زنده در این مأموریت از نوع GET یا Health probe بودند. Query دیتابیس فقط Schema Catalog را خواند. هیچ درخواست POST/PUT/PATCH/DELETE برای تغییر داده/تنظیمات ارسال نشد. هیچ اسکریپت تغییر دهنده اجرا نشد. git status، git remote، git branch، git rev-parse، git log و git diff فقط برای مشاهده استفاده شدند. تنها Artifact پروژه‌ای که عمداً ایجاد شد همین گزارش Markdown است. پس از یک درخواست ناموفق و اصلاح‌شده برای ویرایش متن، Remote Commander به‌طور خودکار یک ورودی تشخیصی در مسیر خارج از مخزن /Users/Home/.claude-server-commander-logs/fuzzy-search.log ثبت کرد؛ این فایل خروجی ممیزی نیست و توسط این مأموریت بررسی، حذف یا دست‌کاری نشد. گزارش در مسیر مرجع ممیزی نوشته شد و نباید Commit یا Push شود مگر در مأموریتی جداگانه و با مجوز صریح.
