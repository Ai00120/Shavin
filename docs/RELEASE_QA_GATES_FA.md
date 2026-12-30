# دروازه‌های انتشار، بسته شواهد و وضعیت Preview/RC/Stable — Shavin Calendar 4.12 (P8-08)

> **وضعیت این snapshot:** `developer-preview-unsigned`
> **Stable: BLOCKED**
> تاریخ اجرا: ۲۰۲۶-۱۲-۱۸ · commit مبنا: `a561818` · محیط: Linux x86_64 (بدون Windows، بدون .NET SDK، بدون گواهی امضا)
> گزارش ماشین‌خوان: `docs/evidence/release-gate.json` (تولیدی، gitignore شده، در CI به‌عنوان artifact بارگذاری می‌شود)

> **به‌روزرسانی شواهد خودکار (۲۰۲۶-۱۲-۲۳):** جدول‌ها و اعداد تاریخ‌دار پایین snapshot اجرای ۲۰۲۶-۱۲-۱۸ روی `a561818` هستند و بازنویسی نشده‌اند. آخرین اجرای CI روی کد `main` (`b59ffa9`، از PR #72 با head `6d757566`، run [`51396768610`](https://github.com/Ai00120/Shavin/actions/runs/51396768610)): job `build` روی `windows-latest` — .NET ۴۲۱/۴۲۱، JS ۱۰۳۷ (۱۰۳۶ pass، ۱ skip، ۰ fail)، syntax ۱۳۰ فایل؛ job `browser` روی `ubuntu-24.04` — ۵۷/۵۷ سوئیت. این‌ها build و تست خودکارند، نه اجرای WPF/WebView2 یا installer؛ دروازه‌های `windows-runtime`، `windows-installer`، `windows-accessibility`، `windows-backup-restore` و `windows-performance` همچنان `not-run` هستند.

> **به‌روزرسانی WIN-VALIDATION-01 (۲۰۲۶-۱۲-۲۴):** وضعیت شواهد ویندوز و مرز
> «کامپایل/تست» با «اجرای واقعی» در `docs/WINDOWS_VALIDATION_CHECKLIST_FA.md`
> (بخش ۰-الف تا ۰-ج) به‌صورت ماتریس شناسه‌دار ثبت شد و
> `tests-js/windows-validation-docs.test.js` آن را با workflowها و شواهد موجود
> مقایسه می‌کند. تغییرات این وظیفه قابلیت جدید یا شواهد ویندوزی تولید نمی‌کند:
> - job `build` در `pr-validation` حالا محیط runner، `dotnet-tests.trx` و یک
>   خلاصه‌ی دامنه (`Validation scope`) را با `if: always()` آپلود می‌کند؛ مراحل
>   build/test عمداً `continue-on-error` ندارند، پس شکست ساخت همان check را قرمز
>   می‌کند.
> - `nightly-validation` حالا NSIS را با Chocolatey نصب می‌کند، وجود `makensis`
>   را بررسی می‌کند و تست موجود `tests-js/installer-contract.test.js` را روی
>   Windows کامپایل می‌کند؛ این **کامپایل** است و اجرای Setup/Upgrade/Repair/
>   Uninstall را تأیید نمی‌کند (آن‌ها همچنان NOT RUN با
>   `installer/tests/Invoke-InstallerScenarios.ps1` هستند).
> - `release-windows` یک خلاصه‌ی `Packaging scope` می‌نویسد که صریح می‌گوید بسته
>   اجرا نشده است. از SHV-17 این job می‌تواند در محیط محافظت‌شده
>   `release-signing` امضا کند؛ وضعیت واقعی امضا در همان خلاصه و در رکورد
>   `artifacts/signing/signature-verification.json` نوشته می‌شود و در این
>   checkout هیچ گواهی‌ای تنظیم نشده است (`docs/SIGNING_FA.md`).
> - `scripts/make_manifest.py` دیگر عدد تست را hard-code نمی‌کند
>   (`69/69`/`23/23` حذف شد) و manifest فعلی هم به CI و
>   `docs/evidence/suites.json` ارجاع می‌دهد؛ manifest فقط از artifact ساخته
>   می‌شود و نمی‌تواند شاهد اجرای تست باشد. تناقض ۳ بخش ۷ با این تغییر بسته شد.
> - شاهد اجرای همین تغییر: [run 51610324962](https://github.com/Ai00120/Shavin/actions/runs/51610324962)
>   روی head `4bee065` (شاهد کامل کد؛ commitهای بعدی فقط مستندات‌اند؛ اجرای زودتر:
>   [run 51604692581](https://github.com/Ai00120/Shavin/actions/runs/51604692581)
>   روی `f162ab0`) — `build` روی `windows-latest` موفق (.NET ۴۳۴/۴۳۴،
>   JS ۱۰۵۷ با ۱ skip، syntax ۱۳۳ فایل) و `browser` روی `ubuntu-24.04` موفق
>   (۵۸/۵۸)؛ artifact `pr-windows-test-evidence` شامل env و TRX است. این اجرا فقط
>   build/تست است. شاهد محتوای `main` پیش از این تغییر:
>   [run 51431785669](https://github.com/Ai00120/Shavin/actions/runs/51431785669)
>   روی head `662fcd1` (همان محتوایی که در merge `34b0668` وارد شد). merge commit
>   `34b0668` خودش هیچ check run ندارد چون `push` به `main` اجرایی ندارد.
> - `nightly-validation` همین branch با `workflow_dispatch` روی head `52547d1`
>   اجرا شد: [run 51608188714](https://github.com/Ai00120/Shavin/actions/runs/51608188714)
>   — NSIS 3.13 روی `windows-latest` نصب و اسکریپت با تست موجود کامپایل شد
>   (JS ۱۰۵۷/۱۰۵۷، ۰ skip، ۰ warning؛ .NET ۴۳۴/۴۳۴؛ browser ۵۸/۵۸)؛ پس
>   `INSTALLER-COMPILED-WINDOWS` = PASS. اجرای Setup/Upgrade/Repair/Uninstall
>   همچنان NOT RUN است، بنابراین دروازه `windows-installer` = `not-run` می‌ماند.
> - آخرین nightly زمان‌بندی‌شده روی `main` پیش از این merge:
>   [run 51541043160](https://github.com/Ai00120/Shavin/actions/runs/51541043160)
>   روی `9342293` سبز بود (۴۲۱/۴۲۱ .NET، ۱۰۳۷ JS) و این گام کامپایل NSIS را نداشت.
> - دروازه‌های ویندوزی تغییری نکرده‌اند: `windows-runtime`، `windows-installer`،
>   `windows-accessibility`، `windows-backup-restore`، `windows-performance` و
>   `signing` همچنان `not-run` هستند و وضعیت `developer-preview-unsigned` است.
>   ماتریس بخش ۳ و اعداد بخش ۲ snapshot تاریخی ۲۰۲۶-۱۲-۱۸ هستند و بازنویسی
>   نشده‌اند؛ مقدار جاری را `node scripts/release-gate.mjs` می‌دهد.

این سند «منبع حقیقت» وضعیت انتشار است. هر ادعای وضعیت باید به یک دروازه در
`src/ShavinCalendar.App/Web/js/core/release-gate.js` و یک شاهد قابل مشاهده نگاشت شود.
هیچ دروازه‌ای بدون شاهد `pass` نمی‌شود و هیچ برچسبی به‌صورت دستی بالاتر از نتیجه‌ی
دروازه‌ها نوشته نمی‌شود: `scripts/release-gate.mjs` برچسب `VERSION.txt` و
`docs/RELEASE_MANIFEST.json` را با نتیجه‌ی محاسبه‌شده مقایسه می‌کند و ناسازگاری را
خطا می‌داند.

---

## ۱. هدف و دامنه

P8-08 فقط یک کار دارد: اجرای همه‌ی دروازه‌های انتشار و صدور بسته‌ی شواهد و وضعیت
صادقانه‌ی Preview/RC/Stable. این کار **قابلیت جدید نمی‌سازد**، schema را تغییر
نمی‌دهد (`schemaVersion` همان ۴ است) و هیچ مسیر داده‌ی کاربر را بازنویسی نمی‌کند.

خروجی‌های قابل مشاهده:

1. ماتریس دروازه‌ها با وضعیت واقعی (همین سند).
2. جمع‌آور ماشین‌خوان شواهد (`scripts/release-gate.mjs`) و ارزیاب خالص
   (`js/core/release-gate.js`).
3. قالب ثبت شواهد ویندوز (`docs/evidence/windows/README_FA.md` و `TEMPLATE.json`).
4. بررسی checksum از artifact واقعی در workflow بسته‌بندی
   (`.github/workflows/release-windows.yml`).

---

## ۲. آنچه در این محیط واقعاً اجرا شد

| آزمون | فرمان | نتیجه | شاهد |
|---|---|---|---|
| JS unit | `node --test tests-js/*.test.js` | ۸۸۰ تست: ۸۷۹ pass، ۱ skip، ۰ fail (۲۶ تست از همین تغییر) | خروجی همین اجرا؛ لاگ تعهدشده `docs/evidence/js-tests.log` مربوط به اجرای قدیمی‌تر است |
| .NET Core | `dotnet test src/ShavinCalendar.Core.Tests/ShavinCalendar.Core.Tests.csproj` | **NOT RUN** — .NET SDK در این محیط نصب نیست (`dotnet: command not found`) | — |
| Browser integration (Chromium) | `node tests-js/browser/*.mjs` (۴۳ سوئیت) | ۴۱ pass، ۲ fail از قبل موجود | بخش ۲-۱ |
| Host bridge | `node tests-js/browser/host-bridge.mjs` | pass | خروجی همین اجرا |
| Syntax check | `npm run check` | pass (exit 0) | خروجی ترمینال |
| Release gate | `node scripts/release-gate.mjs` | `developer-preview-unsigned` | `docs/evidence/release-gate.json` |
| Windows runtime (WPF/WebView2) | — | **NOT RUN** | `docs/evidence/windows/README_FA.md` |
| Windows installer — lifecycle CI | `installer/tests/Invoke-InstallerSmoke.ps1` (job `installer-lifecycle`) | **NOT RUN** — job و هارنس اضافه شدند؛ اولین اجرای ویندوزی به این commit گره نخورده | artifact `installer-lifecycle-report`؛ `docs/INSTALLER_LIFECYCLE_FA.md` بخش ۸-الف |
| Windows installer — VM تمیز (دستی) | `installer/tests/Invoke-InstallerScenarios.ps1` | **NOT RUN** | `docs/INSTALLER_LIFECYCLE_FA.md` |
| Authenticode | — | **NOT RUN** — گواهی موجود نیست | `docs/SIGNING_FA.md` |
| CI ویندوزی (snapshot ۲۰۲۶-۱۲-۱۸، `pr-validation` job `build`) | GitHub Actions، `windows-latest` | success — .NET ۳۵۸ pass / ۰ fail، JS ۸۸۰ تست (۸۷۹ pass، ۱ skip، ۰ fail)، syntax OK | run `50231787047` |
| CI ویندوزی (آخرین اجرا ۲۰۲۶-۱۲-۲۳، `pr-validation`) | GitHub Actions، job `build` روی `windows-latest`؛ job `browser` روی `ubuntu-24.04` | success — .NET ۴۲۱/۴۲۱، JS ۱۰۳۷ تست (۱۰۳۶ pass، ۱ skip، ۰ fail)، syntax ۱۳۰ فایل، browser ۵۷/۵۷ سوئیت | run `51396768610` |

> CI ویندوزی فقط build و تست خودکار است، نه اجرای WPF/WebView2. بنابراین دروازه‌های
> `windows-runtime`، `windows-installer`، `windows-accessibility`،
> `windows-backup-restore` و `windows-performance` همچنان `not-run` می‌مانند.

### ۲-۱. شکست‌های از قبل موجود (نه ناشی از این تغییر)

دو سوئیت مرورگر روی این میزبان Linux/headless شکست می‌خورند و همان شکست روی یک
worktree تمیز از `HEAD` (`a561818`) بدون هیچ تغییری بازتولید شد:

| سوئیت | خطا | وضعیت |
|---|---|---|
| `tests-js/browser/integration.mjs` | `assert.ok(await page.locator('.timed-event').count() >= 1)` در نمای هفته | پیش از این تغییر هم fail |
| `tests-js/browser/quick-menu.mjs` | «in RTL the menu right edge sits on the pointer» | پیش از این تغییر هم fail |

این دو مورد P0/P1 طبقه‌بندی نشده‌اند چون روی پلتفرم ادعاشده (Windows) بررسی
نشده‌اند؛ اما پیش از RC باید در nightly ویندوزی دوباره اجرا و نتیجه ثبت شود.
دلیل ریشه‌ای دقیق (اختلاف رندر headless یا drift تست پس از تغییر day-timeline)
در این وظیفه بررسی نشد و خارج از دامنه است.

نکته‌ی مهم برای دروازه: در checkout تمیز `automated-suites` = `not-run` است چون
`docs/evidence/suites.json` تعهد نشده. اگر همان فایل با شواهد واقعی همین اجرا
تولید شود، وضعیت این دروازه `fail` می‌شود (چون `browserIntegration` شکست خورده
است) — و همین، تصویر صادقانه‌ی محیط فعلی است.

### ۲-۲. سطوح شاهد (SHV-16)

`release-gate` از یک شمارندهٔ واحد برای همه‌چیز استفاده نمی‌کند. `js/core/release-gate.js`
شش سطح مستقل (`EVIDENCE_LEVELS`) تعریف می‌کند و `scripts/release-gate.mjs` هر سطح را
فقط از رکورد خودش می‌سازد؛ گزارش با `--markdown` همین جدول را برای
`GITHUB_STEP_SUMMARY` چاپ می‌کند:

| سطح (`id`) | از چه رکوردی ساخته می‌شود | چه چیزی را ثابت می‌کند | وضعیت فعلی |
|---|---|---|---|
| `nsis-compile` | Setup ساخته‌شده در job `installer-lifecycle` (ابزار، نسخه، SHA-256، حجم) | اسکریپت NSIS معتبر است و Setup ساخته شد | NOT RUN تا اولین اجرا |
| `installer-lifecycle-ci` | `artifacts/installer-lifecycle/report.json` (سناریوها + `isolation`) | تراکنش فایل نصب/ارتقا/repair/rollback/uninstall در پوشهٔ یک‌بارمصرف | NOT RUN تا اولین اجرا |
| `wpf-webview2-runtime` | رکوردهای `docs/evidence/windows/` برای `runtime`/`dpi`/`multi-monitor`/`reminders` | پنجرهٔ WPF/WebView2، Tray، یادآور و ساعت روی ماشین کاربر | NOT RUN |
| `interactive-ui` | رکورد دستی بازبینی بصری/تعاملی (`scenario: runtime`) | بازبینی چشمی Dock/Popup/Full روی ویندوز واقعی | NOT RUN |
| `manual-user-machine` | ماتریس کامل Windows 10 و 11 | همهٔ سناریوهای چک‌لیست روی سخت‌افزار واقعی | NOT RUN |
| `signing` | رکورد `signtool verify` برای بایت‌های منتشرشده (`artifacts/signing/signature-verification.json`) | هر فایل سیاست، امضاشده و timestamp‌دار و تأییدشده | NOT RUN (unsigned؛ گواهی تنظیم نشده) |

قواعد ثابت:

1. یک `installer-lifecycle` سبز فقط سطح `installer-lifecycle-ci` را پاس می‌کند؛ چهار
   سطح runtime/UI/دستی/امضا `not-run` می‌مانند و دروازهٔ `windows-installer` همچنان
   فقط با رکورد دستی `scenario: installer` روی Windows 10/11 پاس می‌شود.
2. گزارش lifecycle ای که `isolation.userDataTouched` یا `isolation.realInstallTouched`
   را `true` اعلام کند، حتی اگر همهٔ سناریوها `pass` باشند، `fail` است.
3. سناریوی `fail` سطح را `fail` و سناریوی `not-run` آن را `partial` می‌کند؛ هیچ‌کدام
   به `pass` گرد نمی‌شوند.

---

## ۳. ماتریس دروازه‌ها

| # | دروازه (`id`) | نیازمندی | سطح | وضعیت واقعی | چرا |
|---|---|---|---|---|---|
| ۱ | `automated-suites` | REL-02 | release | not-run | `docs/evidence/suites.json` در این checkout نیست (شواهد سوئیت باید روی همان commit تولید شود) |
| ۲ | `windows-runtime` | REL-02 | release | not-run | هیچ رکورد شواهد ویندوزی برای `runtime`/`dpi`/`multi-monitor`/`reminders` وجود ندارد |
| ۳ | `windows-installer` | REL-01 | release | not-run | چرخه‌ی نصب/ارتقا/repair/rollback روی Windows اجرا نشده |
| ۴ | `artifacts-checksums` | REL-02 | release | fail | manifest سه artifact را اعلام می‌کند اما هیچ‌کدام در این checkout موجود نیست؛ hash قابل verify نیست |
| ۵ | `open-blockers` | GOV-02 | release | pass | `docs/RELEASE_BLOCKERS.json` خالی است (هیچ P0/P1 باز اعلام‌نشده) |
| ۶ | `windows-accessibility` | A11Y-01 | stable | not-run | NVDA/Narrator و high contrast ویندوز اجرا نشده |
| ۷ | `windows-backup-restore` | DAT-01 | stable | not-run | backup/restore واقعی روی Windows اجرا نشده |
| ۸ | `windows-performance` | PERF-01 | stable | not-run | پروفایل WPF/WebView2 روی Windows اجرا نشده |
| ۹ | `signing` | R-18 | stable | not-run | گواهی Code Signing تنظیم نشده؛ مسیر امن امضا آماده است اما هیچ رکورد تأییدی وجود ندارد |
| ۱۰ | `holiday-licence` | HOL-01 | stable | partial | `ir-official` و `un-observances` هر دو `licenseStatus: unconfirmed` هستند و `ir-official` هیچ سال تأییدشده‌ای هم ندارد (R-15) |

دروازه‌ی `holiday-licence` سه حالت دارد: هش نامعتبر → `fail`؛ مجوز تأییدنشده →
`partial` با نام dataset و وضعیت مجوز؛ و بازه‌ی سالی که `verifiedYears` خالی
دارد → `partial` با متن `no source-verified year`، حتی اگر مجوز تأیید شده باشد.
یک بازه‌ی `effectiveYears` به‌تنهایی هرگز دروازه را پاس نمی‌کند (SHV-14).

قاعده‌ی محاسبه‌ی وضعیت:

- `stable` فقط وقتی که **هر ده** دروازه `pass` باشد.
- `release-candidate` وقتی که همه‌ی دروازه‌های سطح `release` پاس شوند (یعنی Windows QA،
  نصب‌کننده، checksum و نبود P0/P1) اما امضا یا مجوز holiday باز باشد — همان چیزی که
  ADR-012 «unsigned RC» می‌نامد.
- در غیر این صورت `developer-preview`. برچسب `-unsigned` تا زمانی که امضای
  **تأییدشده** وجود ندارد به وضعیت می‌چسبد.
- دروازه‌ی `signing` از SHV-17 از یک رکورد مشتق می‌شود: `scripts/release-gate.mjs`
  هر `sha256` ثبت‌شده را دوباره روی فایل واقعی حساب می‌کند، پس رکورد قدیمی،
  فایل بدون امضا، امضای نامعتبر، گواهی منقضی یا timestamp نداشته → `fail`؛ و
  نبودِ کامل رکورد → `not-run` (بسته unsigned می‌ماند، نه «امضاشده»).
  اجرای `--strict` با `--require-signing`/`SHV_REQUIRE_SIGNING=1`/
  `Signing required: yes` بدون `pass` شکست می‌خورد.

---

## ۴. نقشه‌ی معیارهای پذیرش

| معیار | وضعیت | شاهد |
|---|---|---|
| AC-1 — هیچ P0/P1 باز نمانده یا با پذیرش مالک محصول ثبت شده | PASS | `docs/RELEASE_BLOCKERS.json` با `blockers: []` و `declaredAt`؛ دروازه‌ی `open-blockers` = pass |
| AC-2 — WPF/WebView2، DPI/چندمانیتوره، یادآورها و installer روی Windowsهای اعلام‌شده تست و شاهد ضمیمه شده | BLOCKED | هیچ رکورد شواهد ویندوزی موجود نیست؛ `docs/evidence/windows/README_FA.md` صریحاً NOT RUN است |
| AC-3 — checksumها از artifact واقعی تولید و verify شده‌اند | PARTIAL | سازوکار verify پیاده و تست شده است (و در workflow بسته‌بندی اجرا می‌شود) اما در این checkout artifactی وجود ندارد، پس hash فعلی manifest قابل بازتولید نیست |
| AC-4 — برچسب امضا و وضعیت انتشار صادقانه است؛ محدودیت‌ها صریح فهرست شده‌اند | PASS | `VERSION.txt` و manifest و نتیجه‌ی دروازه‌ها هر سه `developer-preview-unsigned`؛ محدودیت‌ها در `docs/KNOWN_LIMITATIONS_FA.md` و همین سند |

---

## ۵. بسته‌ی شواهد

### ۵-۱. ساختار

```text
docs/evidence/
  windows/                ← شواهد اجرای واقعی Windows (اکنون خالی = NOT RUN)
    README_FA.md          ← قاعده‌ی پذیرش و قالب
    TEMPLATE.json         ← قالب رکورد (مقادیر نمونه عمداً نامعتبرند)
  release-gate.json       ← گزارش تولیدی (gitignore شده؛ CI آپلود می‌کند)
  suites.json             ← نتیجه‌ی سوئیت‌ها برای همان commit (تولیدی، gitignore شده)
  *.log                   ← لاگ‌های تاریخی اجراهای قبلی
```

### ۵-۲. قالب رکورد شاهد

هر رکورد باید `os`، `build`، `architecture`، `webView2`، `dpiScales`، `scenario`،
`result`، `evidence`، `testedAt` و `commit` را داشته باشد. رکورد ناقص یا رکوردی که
فایل شاهدش در مخزن نیست دور ریخته می‌شود و هیچ دروازه‌ای را پاس نمی‌کند. جزئیات در
`docs/evidence/windows/README_FA.md`.

### ۵-۳. اجرا

```bash
node scripts/release-gate.mjs            # گزارش انسانی + نوشتن docs/evidence/release-gate.json
node scripts/release-gate.mjs --json     # خروجی ماشین‌خوان
node scripts/release-gate.mjs --strict   # چک بسته‌بندی: artifact گم‌شده یا hash ناهمخوان = خروج ۱

# گزارش job چرخهٔ نصب (روی runner ویندوزی) و جدول سطوح شاهد برای GITHUB_STEP_SUMMARY
node scripts/release-gate.mjs --no-write --markdown \
  --installer-lifecycle artifacts/installer-lifecycle/report.json
```

`--strict` در `.github/workflows/release-windows.yml` بلافاصله پس از ساخت manifest
اجرا می‌شود، بنابراین یک بسته‌‌ی ناهمخوان دیگر نمی‌تواند منتشر شود. `--installer-lifecycle`
مسیر گزارش پیش‌فرض `artifacts/installer-lifecycle/report.json` را عوض می‌کند و
`--markdown` فقط جدول سطوح شاهد را چاپ می‌کند. نبود گزارش یعنی `not-run`، نه `pass`.

---

## ۶. شکاف‌ها و علت ریشه‌ای

| شکاف | علت ریشه‌ای | اثر |
|---|---|---|
| هیچ شاهد Windows | محیط ساخت و اجرا Linux است؛ WPF/WebView2 و NSIS فقط روی Windows اجرا می‌شوند | AC-2 و دروازه‌های ۲،۳،۶،۷،۸ باز می‌مانند |
| hash قابل verify نیست | `artifacts/` و `dist/` در مخزن نیستند و در این محیط قابل ساخت نیستند (بدون .NET SDK و makensis) | AC-3 فقط با اجرای workflow بسته‌بندی کامل می‌شود |
| امضا ندارد | گواهی Code Signing در دسترس نیست (R-18)؛ مسیر امضا آماده است اما مالک مخزن باید Secretها را روی محیط `release-signing` بگذارد | `signing` باز می‌ماند؛ انتشار unsigned می‌ماند و `--strict` در حالت «امضا لازم» شکست می‌خورد |
| مجوز holiday تأیید نشده | منبع `time.ir` و صفحات UN مجوز بازتوزیع رسمی ندارند (R-15) | `holiday-licence` = partial |
| شواهد سوئیت به commit گره خورده | نتیجه‌ی تست برای commit دیگر شاهد این build نیست | `automated-suites` تا اجرای مجدد روی همان commit باز می‌ماند |

---

## ۷. تناقض‌های اسنادی مشاهده‌شده

1. **نسخه‌ی schema:** متن پرامپت P8-08 از «schema v3» حرف می‌زند، اما سورس
   (`storage.js` → `SCHEMA_VERSION = 4`) و `AGENTS.md` و ADR-014 روی v4 هستند.
   این سند v4 را مبنا گرفته و هیچ مهاجرت یا تغییر schema انجام نداده است.
2. **hashهای manifest:** `docs/RELEASE_MANIFEST.json` سه artifact با SHA-256 دارد
   (ساخت ۲۰۲۶-۱۲-۱۳/۱۴) اما خود artifactها در مخزن نیستند. این hashها **تاریخی**
   هستند و در این checkout قابل verify نیستند؛ دروازه‌ها آن‌ها را تأییدنشده می‌دانند.
3. **`testSummary` ثابت در manifest:** `scripts/make_manifest.py` اعداد تست را
   hard-code می‌کند (`69/69`, `23/23`) در حالی که suite فعلی بزرگ‌تر است. این سند
   عدد واقعی اجرای جاری را گزارش می‌کند و آن فیلد را شاهد نمی‌داند.
   *(رفع‌شده در WIN-VALIDATION-01: generator دیگر عدد تست ندارد و manifest به CI
   ارجاع می‌دهد؛ متن بالا snapshot تاریخی است.)*
4. **CI بسته‌بندی و شواهد سوئیت:** job `validate` در workflow بسته‌بندی همان سوئیت
   nightly را اجرا می‌کند اما فایل `suites.json` بین jobها منتقل نمی‌شود، بنابراین
   دروازه‌ی `automated-suites` در بسته‌بندی `not-run` است. گیت واقعی، موفقیت همان job
   است؛ این محدودیت صریحاً ثبت می‌شود تا به‌اشتباه «pass» خوانده نشود.
5. **لاگ‌های تعهدشده‌ی `docs/evidence/*.log`** مربوط به اجرای ۲۰۲۶-۱۲-۱۳ هستند و
   تعداد تست آن‌ها با suite فعلی نمی‌خواند (مثلاً `js-tests.log` عدد ۵۶۰ را نشان
   می‌دهد در حالی که suite در snapshot ۲۰۲۶-۱۲-۱۸ عدد ۸۸۰ تست داشت و در اجرای
   ۲۰۲۶-۱۲-۲۳ عدد ۱۰۳۷ است). این سند به آن‌ها به‌عنوان شاهد اجرای
   جاری استناد نمی‌کند؛ شاهد جاری خروجی CI همان commit است و
   `docs/evidence/suites.json` است که در هر commit دوباره تولید می‌شود.

---

## ۸. شرط رسیدن به RC و Stable

برای RC (unsigned مجاز، طبق ADR-012):

1. `docs/evidence/windows/` با رکوردهای `runtime`، `dpi`، `multi-monitor`،
   `reminders` و `installer` برای **هر دو** Windows 10 و Windows 11 پر شود.
2. `bash scripts/test-all.sh` روی همان commit اجرا و `docs/evidence/suites.json`
   تولید شود.
3. `node scripts/release-gate.mjs --strict` روی artifactهای واقعی پاس شود.

برای Stable، علاوه بر موارد بالا:

4. رکوردهای `accessibility`، `backup-restore` و `performance` برای هر دو نسخه.
5. امضای Authenticode تأییدشده (رکورد `signtool verify` با SHA-256 منطبق) و
   به‌روزرسانی هم‌زمان `VERSION.txt` (`Authenticode signed: yes` و در صورت نیاز
   `Signing required: yes`) و `docs/RELEASE_MANIFEST.json`؛ manifest و برچسب
   `-unsigned` از همان رکورد مشتق می‌شوند و دروازه ناسازگاری را می‌گیرد.
6. تأیید مجوز بازتوزیع datasetهای holiday یا برچسب صریح partial/unofficial برای آن‌ها.

---

## ۹. ریسک‌های باقی‌مانده

- **R-15 (بالا):** مجوز holiday ایران تأیید نشده؛ UI و manifest آن را partial/unofficial
  نشان می‌دهند و Stable بدون تأیید مجوز اعلام نمی‌شود.
- **R-18 (بالا برای انتشار عمومی):** بدون گواهی، SmartScreen هشدار می‌دهد؛ بسته
  unsigned می‌ماند. از SHV-17 نبودِ Secret باعث شکست بیلد stable می‌شود، نه
  انتشار خاموش یک بیلد بدون امضا.
- **R-11 / PERF-01:** بودجه‌ی عملکرد فقط روی Chromium اندازه‌گیری شده؛ پروفایل
  WPF/WebView2 روی Windows اجرا نشده است.
- **شکست‌های مرورگر از قبل موجود:** دو سوئیت در بخش ۲-۱ تا اجرای nightly ویندوزی
  به‌عنوان ریسک باز باقی می‌مانند.

---

## ۱۰. تأییدها

- هیچ قابلیت، تنظیم، فیلد داده یا مسیر شبکه‌ای در این تغییر اضافه نشده است.
- `schemaVersion` تغییر نکرده و هیچ مهاجرتی اجرا نمی‌شود.
- `docs/history/` و `handoff/` دست‌نخورده‌اند.
- هیچ ادعای اجرای Windows، نصب‌کننده یا امضا در این سند ثبت نشده است.
