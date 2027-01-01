# چک‌لیست اعتبارسنجی Windows — Shavin Calendar 4.0

> **وضعیت در این بسته:** اجرا نشده است. این چک‌لیست باید روی Windows 10 1809+ و Windows 11 x64 اجرا و نتایج با تاریخ/نسخه/اسکرین‌شات ثبت شود. تا زمانی که همه موارد Critical تأیید نشوند، نسخه Stable اعلام نکنید.

---

## ۰-الف. نگاشت وضعیت شواهد (WIN-VALIDATION-01)

این جدول «منبع حقیقت» وضعیت شواهد در همین مخزن است. هر ردیف یک شناسه‌ی
ماشین‌خوان دارد و تست `tests-js/windows-validation-docs.test.js` آن را با
شواهد موجود و workflowها مقایسه می‌کند. نتیجه فقط یکی از
`PASS`، `FAIL`، `BLOCKED` یا `NOT RUN` است.

| شناسه | بررسی | روش آزمون | محیط | محل شاهد | نتیجه |
|---|---|---|---|---|---|
| `BUILD-VERIFIED` | Build و تست خودکار ویندوزی | `dotnet restore`، build اپ (فقط compile)، `dotnet test`، `node --test tests-js/*.test.js`، `npm run check` | GitHub Actions `windows-latest`، job `build` در `pr-validation` | [run 51610324962](https://github.com/Ai00120/Shavin/actions/runs/51610324962) (head `4bee065`؛ commitهای بعدی فقط مستندات‌اند) + artifact `pr-windows-test-evidence` (env + TRX)؛ اجرای کد پیش از آخرین commit مستندات: [run 51604692581](https://github.com/Ai00120/Shavin/actions/runs/51604692581) روی `f162ab0`؛ پیش از این تغییر: [run 51431785669](https://github.com/Ai00120/Shavin/actions/runs/51431785669) روی `662fcd1` | PASS (کامپایل و تست خودکار؛ **نه** اجرای Runtime) |
| `LINUX-CHROMIUM` | سوئیت‌های مرورگر | `node scripts/run-browser-suites.mjs` | GitHub Actions `ubuntu-24.04`، job `browser` در `pr-validation` | [run 51610324962](https://github.com/Ai00120/Shavin/actions/runs/51610324962)، artifact `pr-browser-suite-summary` (۵۸/۵۸) | PASS (Chromium در Linux؛ شاهد Windows نیست) |
| `INSTALLER-COMPILED` | کامپایل NSIS | `makensis installer/ShavinCalendar.nsi` | Linux cross-build | `docs/evidence/installer-build.log` (خروجی تاریخی ۲۰۲۶-۱۲-۱۳) | PASS (فقط کامپایل؛ به این commit گره نخورده) |
| `INSTALLER-COMPILED-WINDOWS` | کامپایل NSIS روی Windows | `node --test tests-js/installer-contract.test.js` با `makensis` نصب‌شده در nightly | GitHub Actions `windows-latest`، job `full-validation`، `workflow_dispatch` روی همین branch | [run 51608188714](https://github.com/Ai00120/Shavin/actions/runs/51608188714) + artifact `full-validation-windows-evidence` (`makensis=v3.13`) | PASS (کامپایل با NSIS 3.13 و ۰ warning؛ اجرای Setup همچنان NOT RUN) |
| `INSTALLER-LIFECYCLE-CI` | اجرای چرخهٔ نصب/ارتقا/repair/rollback/uninstall در پوشهٔ یک‌بارمصرف | `installer/tests/Invoke-InstallerSmoke.ps1` در job `installer-lifecycle` | GitHub Actions `windows-latest`، nightly | artifact `installer-lifecycle-report` (`report.json`، `report.txt`، `logs/`)؛ جزئیات در `docs/INSTALLER_LIFECYCLE_FA.md` بخش ۸-الف | NOT RUN (job و هارنس اضافه شده‌اند؛ اولین اجرای ویندوزی هنوز به این commit گره نخورده) |
| `INSTALLER-EXECUTED` | اجرای واقعی Setup (نصب تازه) | `installer/tests/Invoke-InstallerScenarios.ps1` | Windows 10/11 x64، VM تمیز، کاربر استاندارد | `docs/evidence/windows/` (رکورد `scenario: installer`) | NOT RUN |
| `UPGRADE-TESTED` | ارتقا از نسخه قبلی | همان هارنس، بخش upgrade + مقایسه hash داده | Windows 10/11 x64، VM تمیز | `docs/evidence/windows/` (رکورد `scenario: installer`) | NOT RUN |
| `REPAIR-TESTED` | Repair از Apps & features و `Setup.exe /repair` | همان هارنس، بخش repair | Windows 10/11 x64، VM تمیز | `docs/evidence/windows/` (رکورد `scenario: installer`) | NOT RUN |
| `UNINSTALL-TESTED` | حذف و حفظ داده | همان هارنس، بخش uninstall/reinstall + مقایسه hash داده | Windows 10/11 x64، VM تمیز | `docs/evidence/windows/` (رکورد `scenario: installer`) | NOT RUN |
| `WEBVIEW2-RUNTIME` | اجرای WPF/WebView2، Dock/Popup/Full، Tray، Startup، یادآور | اجرای دستی `ShavinCalendar.exe` و چک‌لیست بخش ۲ تا ۱۰ | Windows 10/11 x64 با WebView2 Evergreen | `docs/evidence/windows/` (رکوردهای `runtime`/`reminders`) | NOT RUN |
| `DPI-MULTI-MONITOR` | DPI 100/125/150/175/200 و چندمانیتور | چک‌لیست بخش ۳ تا ۳-ج با نمایشگر واقعی | Windows 10/11 x64 | `docs/evidence/windows/` (رکوردهای `dpi`/`multi-monitor`) | NOT RUN |
| `VISUAL-REDESIGN` | بازبینی چشمی بازطراحی در سه سطح Dock/Popup/Full و Settings، شامل کپسول «جزیرهٔ لبه» | بخش ۲ (کپسول و شش تم) + بخش ۳-د (۱۵ سناریو) + رکورد `scenario: runtime` با اسکرین‌شات همان ویندوز | Windows 10/11 x64 با WebView2 Evergreen و DPI ۱۰۰–۲۰۰٪ | `docs/evidence/windows/` (اجرای دستی)؛ همتای Chromium: `tests-js/browser/visual-redesign.mjs` (۱۲۳۲ بررسی) و `docs/screenshots/ui-polish/` | NOT RUN (Chromium PASS؛ شاهد WPF/WebView2 نیست) |
| `TRASH-MANUAL` | سطل بازیافت: بازگردانی پس از ری‌استارت، حذف همیشگی، خالی کردن سطل، پاک‌سازی ۳۰ روزه، حذف واقعی فایل پیوست | بخش ۱۴ همین چک‌لیست روی `ShavinCalendar.exe` و پوشهٔ واقعی `%LOCALAPPDATA%\ShavinCalendar` | Windows 10/11 x64 با WebView2 Evergreen | `docs/evidence/windows/` (رکورد `scenario: runtime`)؛ همتای خودکار: `tests-js/trash.test.js`، `tests-js/browser/trash.mjs` و `AttachmentPurgeTests` | NOT RUN (Chromium PASS؛ شاهد WPF/WebView2 و حذف واقعی فایل نیست) |
| `NATIVE-DRAG-MANUAL` | پایداری Drag بومی و گذار Normal/Maximized: Drag هدر Full (Normal و Maximized)، Maximize/Restore با `Win+Up`/`Win+Down` و `Alt+Space`، Minimize/Restore، چرخهٔ Dock/Popup، چندمانیتوره/DPI مختلط و تغییر WorkArea | بخش ۳-د-۱ همین چک‌لیست روی `ShavinCalendar.exe`؛ هارنس `scripts/windows/Invoke-WindowScenarios.ps1` و داوری لاگ با `node scripts/window-log-check.mjs` | Windows 10/11 x64 با WebView2 Evergreen، نشست تعاملی | `docs/evidence/windows/` (رکورد `scenario: runtime` از هارنس)؛ همتای خودکار: `WindowInteractionTests` و `tests-js/window-diagnostics.test.js`؛ جزئیات در `docs/evidence/shv-15-native-drag-reproduction.md` | NOT RUN (بررسی کد و تست Core PASS؛ شاهد WPF/WebView2 نیست) |
| `AUTHENTICODE-VERIFIED` | امضا و Timestamp | `signtool verify /pa /all` روی EXE/DLL/Setup | Windows + گواهی Code Signing | `docs/SIGNING_FA.md`، رکورد `artifacts/signing/signature-verification.json` و خروجی `signtool` | NOT RUN (گواهی تنظیم نشده؛ بسته unsigned است) |

نکته‌های شاهد:

- آخرین اجرای کامل PR #75 پیش از commitهای مستندات (head `4bee065`):
  [run 51610324962](https://github.com/Ai00120/Shavin/actions/runs/51610324962) —
  job `build` روی `windows-latest` موفق: .NET ۴۳۴/۴۳۴، JS ۱۰۵۷ (۱۰۵۶ pass،
  ۱ skip)، syntax ۱۳۳ فایل؛ job `browser` روی `ubuntu-24.04` موفق: ۵۸/۵۸ سوئیت.
  artifact `pr-windows-test-evidence` شامل `windows-environment.txt`
  (`os=Microsoft Windows Server 2025 Datacenter 10.0.26100`، `dotnet=11.0.101`،
  `node=v24.24.0`) و `dotnet-tests.trx` است. اجرای کد پیش از آخرین commit
  مستندات ([run 51604692581](https://github.com/Ai00120/Shavin/actions/runs/51604692581)
  روی `f162ab0`) همان نتیجه را داشت. این اجراها فقط build/تست هستند؛ هیچ پنجره،
  نصب‌کننده یا امضایی اجرا نشد.
- merge commit فعلی `main` یعنی `34b0668` (2026-12-24) هیچ check run ندارد، چون
  `push` به `main` عمداً هیچ workflowی اجرا نمی‌کند. شاهد build برای همان محتوا،
  اجرای PR روی head `662fcd1` است که در همان merge وارد شد
  ([run 51431785669](https://github.com/Ai00120/Shavin/actions/runs/51431785669)).
- nightly برای همین تغییر با `workflow_dispatch` روی head `52547d1` اجرا شد:
  [run 51608188714](https://github.com/Ai00120/Shavin/actions/runs/51608188714) —
  `full-validation` روی `windows-latest` موفق: .NET ۴۳۴/۴۳۴، JS ۱۰۵۷/۱۰۵۷ با
  **۰ skip** (یعنی تست کامپایل NSIS با `makensis` 3.13 واقعاً اجرا شد)، syntax
  ۱۳۳ فایل و ۵۸/۵۸ سوئیت Chromium. artifact `full-validation-windows-evidence`
  شامل env (`makensis=v3.13`) و TRX است. نصب/ارتقا/repair/uninstall اجرا نشد.
  آخرین nightly زمان‌بندی‌شده روی `main` پیش از این merge:
  [run 51541043160](https://github.com/Ai00120/Shavin/actions/runs/51541043160)
  روی `9342293` با ۴۲۱/۴۲۱ .NET و ۱۰۳۷ تست JS؛ آن اجرا این گام را نداشت.
- خروجی `docs/evidence/*.log` تاریخی است و به commit فعلی گره نخورده؛ فقط
  `INSTALLER-COMPILED` به آن استناد می‌کند و بقیه ردیف‌ها شاهد جاری ندارند.
- رکورد شاهد ویندوز باید در `docs/evidence/windows/` با فیلدهای
  `docs/evidence/windows/README_FA.md` ثبت شود. اسکرین‌شات Chromium، CI، mock یا
  cross-build شاهد Windows نیست.

## ۰-ب. دامنه‌ی واقعی هر job

| Workflow / job | Runner | اجرا می‌کند | اجرا نمی‌کند |
|---|---|---|---|
| `PR` / `build` | `windows-latest` | restore، build اپ (compile)، تست .NET Core، تست واحد JS، syntax check، ثبت محیط runner | WPF/WebView2، DPI، Tray، نوتیفیکیشن، کامپایل/اجرای نصب‌کننده، امضا |
| `pr-validation` / `browser-shards` + `browser` | `ubuntu-24.04` | چهار shard مستقل Playwright Chromium روی همهٔ `tests-js/browser/*.mjs` (هر shard یک‌چهارم) و job تجمیعی `browser` که فقط سبز بودن هر چهار shard را می‌سنجد | هر چیز ویندوزی |
| `nightly-validation` / `full-validation` | `windows-latest` | همه‌ی موارد PR + `npm ci` + کامپایل NSIS با `makensis` + آپلود شاهد تست | اجرای Setup/Uninstall، WPF/WebView2، DPI، امضا، سوئیت‌های مرورگر (در `browser-shards` جدا اجرا می‌شوند) |
| `nightly-validation` / `installer-lifecycle` | `windows-latest` | publish واقعی، ساخت Setup، اجرای چرخهٔ نصب/ارتقا/repair/rollback/uninstall در پوشهٔ یک‌بارمصرف، گزارش `report.json` و جدول سطوح شاهد | اجرای برنامه (WPF/WebView2)، UI تعاملی، DPI/چندمانیتور، امضا، ماتریس دستی Windows 10/11 |
| `release-windows` / `validate` | `windows-latest` | همان nightly (شامل job `installer-lifecycle`) | همان محدودیت‌های nightly |
| `release-windows` / `package` | `windows-latest` | publish self-contained، کامپایل NSIS، Portable ZIP، manifest، `release-gate --strict` | اجرای نصب‌کننده، اجرای اپ، امضا |

اجرای Chromium روی runner ویندوزی همچنان Chromium است و رفتار WebView2 را تأیید
نمی‌کند؛ این دو در جدول بالا جدا نگه داشته شده‌اند.

آزمون Umm al-Qura و دادهٔ ICU: تست «Umm al-Qura provider matches published Ramadan
and Eid dates» در `tests-js/hijri.test.js` با `UMALQURA_AVAILABLE` محافظت شده است
(`src/ShavinCalendar.App/Web/js/core/hijri.js`) و فقط وقتی اجرا می‌شود که ICU همان
runtime تقویم `islamic-umalqura` را داشته باشد؛ در غیر این صورت `node --test` آن را
`skipped` گزارش می‌کند. بنابراین سبز بودن job `build` در PR اثبات اجرای این آزمون
نیست و این آزمون در چنین runner‌هایی **NOT RUN** است؛ همین جمله در خلاصهٔ
«Validation scope» همان job نوشته شده است. حتی وقتی این آزمون اجرا شود، شاهد
رندر هجری در WebView2 نیست و ردیف‌های ویندوزی همچنان `NOT RUN` می‌مانند.

job `installer-lifecycle` اولین لایه‌ای است که NSIS را **اجرا** می‌کند، اما فقط در
یک پوشهٔ موقت روی runner: نصب، ارتقا، `Uninstall.exe /repair`، `Setup.exe /repair`،
ارتقای رد‌شده (rollback) و حذف. این job برنامه را اجرا نمی‌کند، پنجره‌ای باز نمی‌کند،
UI را بازبینی نمی‌کند و امضا نمی‌گیرد (امضا فقط در job بسته‌بندی
`release-windows` و در محیط محافظت‌شده `release-signing` انجام می‌شود)؛ بنابراین
ردیف‌های `WEBVIEW2-RUNTIME`،
`VISUAL-REDESIGN`، `DPI-MULTI-MONITOR`، `AUTHENTICODE-VERIFIED` و ردیف‌های دستی
`INSTALLER-EXECUTED`/`UPGRADE-TESTED`/`REPAIR-TESTED`/`UNINSTALL-TESTED` همچنان
`NOT RUN` می‌مانند و فقط با شاهد VM تمیز پر می‌شوند. سطح‌های شاهد در
`docs/RELEASE_QA_GATES_FA.md` و بخش ۸-الف `docs/INSTALLER_LIFECYCLE_FA.md` فهرست
شده‌اند.

## ۰-ج. روش اجرای دستی روی Windows

1. `Setup.exe` ساخته‌شده را روی VM تمیز Windows 10 1809+ و Windows 11 x64 اجرا کنید.
2. `installer/tests/Invoke-InstallerScenarios.ps1` را با `-SetupPath` و در صورت
   وجود `-PreviousSetupPath` اجرا کنید؛ خروجی JSON آن را در
   `docs/evidence/windows/` نگه دارید.
3. چک‌لیست بخش‌های ۱ تا ۱۵ را اجرا و برای هر بخش اسکرین‌شات/لاگ/ویدئو ثبت کنید.
4. برای هر سناریو یک رکورد JSON مطابق `docs/evidence/windows/TEMPLATE.json`
   بسازید و `scenario`، `result`، `evidence`، `testedAt` و `commit` را پر کنید.
5. `node scripts/release-gate.mjs` را اجرا کنید؛ تا وقتی رکورد `pass` برای **هر دو**
   Windows 10 و Windows 11 وجود نداشته باشد، دروازه‌های ویندوزی `not-run` می‌مانند.

---

## ۰. اطلاعات محیط آزمون

| فیلد | مقدار |
|---|---|
| نسخه Windows | |
| Build | |
| معماری | x64 |
| نسخه WebView2 Runtime | |
| نسخه بسته | 4.0.0-preview.1 |
| SHA-256 Setup | |
| تاریخ آزمون | |
| آزمون‌گر | |

---

## ۱. نصب — Critical

> وضعیت این بخش تا اجرای هارنس روی VM تمیز Windows: **NOT RUN**. شاهد پذیرفته‌شده، خروجی JSON همان هارنس در `docs/evidence/windows/` است، نه لاگ CI.

- [ ] Setup بدون خطا اجرا می‌شود.
- [ ] در سیستم بدون WebView2، پیام روشن نمایش داده می‌شود.
- [ ] نصب بوت‌استرپ WebView2 با تأیید کاربر کار می‌کند (یا پیام خطای قابل‌فهم در نبود اینترنت).
- [ ] نصب در `%LOCALAPPDATA%\Programs\ShavinCalendar` انجام می‌شود.
- [ ] Shortcut Start Menu ساخته می‌شود و **هیچ Desktop shortcut ساخته نمی‌شود**.
- [ ] `Uninstall.exe` ساخته می‌شود.
- [ ] رجیستری Uninstall entry درست است.
- [ ] `install.log` در پوشه نصب نوشته می‌شود و نصب‌کننده در `%LOCALAPPDATA%\ShavinCalendar` چیزی نمی‌نویسد.
- [ ] نصب دوباره (repair/upgrade) داده را حفظ می‌کند.
- [ ] نصب بی‌صدا `/S` و `/LOG=` کار می‌کند.

### ۱-الف. چرخه نصب/ارتقا/Repair/Rollback (P8-07) — Critical

این بخش با هارنس خودکار اجرا می‌شود:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File installer\tests\Invoke-InstallerScenarios.ps1 `
  -SetupPath artifacts\installer\ShavinCalendar-4.0.0-preview.1-Setup.exe `
  -PreviousSetupPath <setup نسخه قبلی>
```

- [ ] fresh install در مسیر غیرانگلیسی/فارسی و با کاربر استاندارد موفق است (AC-4).
- [ ] هیچ Desktop shortcut ساخته نمی‌شود (AC-4).
- [ ] ارتقا موفق است و hash درخت داده برابر می‌ماند.
- [ ] ارتقای ناموفق (فایل قفل‌شده) نسخه قبلی را سالم نگه می‌دارد و کد خروج غیرصفر می‌دهد (AC-1).
- [ ] swap نیمه‌کاره (`<InstallDir>.__previous` بدون پوشه نصب) در اجرای بعدی بازیابی می‌شود.
- [ ] repair از Apps & features کار می‌کند و shortcut/رجیستری را برمی‌گرداند (AC-2).
- [ ] `Setup.exe /repair` فایل گم‌شده را برمی‌گرداند (AC-2).
- [ ] uninstall بی‌صدا داده را حفظ می‌کند و hash برابر است (AC-3).
- [ ] نصب مجدد، داده حفظ‌شده را می‌بیند (AC-3).
- [ ] نصب در `%LOCALAPPDATA%\ShavinCalendar` رد می‌شود و داده دست‌نخورده می‌ماند (AC-3).
- [ ] وضعیت: **NOT RUN** تا اجرای هارنس روی VM تمیز Windows.

## ۲. اجرای اول — Critical

- [ ] EXE بدون نیاز به .NET SDK اجرا می‌شود.
- [ ] WebView2 initialize می‌شود و صفحه سفید نمی‌ماند.
- [ ] Dock به‌صورت کپسول افقی «جزیرهٔ لبه» با `dockSize` (پیش‌فرض ۱۴۸×۷۲ DIP؛ ۱۲۶×۶۶ / ۱۴۸×۷۲ / ۱۶۴×۸۰) در گوشهٔ پایین‌راست Work Area ظاهر می‌شود؛ سطح رنگ‌شده ۱۱۸×۵۸ / ۱۴۰×۶۴ / ۱۵۶×۷۲ px و قاب شفاف ۴ DIP در هر چهار سمت است.
- [ ] گوشه‌های کپسول کاملاً پیل‌شکل و شفاف‌اند: ناحیهٔ پنجره (`SetWindowRgn`، شعاع = ارتفاع پنجره) گوشهٔ مربعی یا شعاع ۳۳٪ به‌جا نمی‌گذارد و سایه/بِلور لبه‌ها را نمی‌بُرد.
- [ ] ساعت > روز/تاریخ > ماه در کپسول خوانا و بدون بریدگی است و نشان تعداد رویداد روی سکهٔ نشان، بدون پوشاندن ساعت، دیده می‌شود.
- [ ] همان کپسول در تم‌های Ember Dusk / Warm Paper / Obsidian / Midnight / Nordic / High Contrast با همان هندسه و سطح تم رندر می‌شود (هیچ تنی به پالت تیره برنمی‌گردد).
- [ ] Dock روز/ماه/ساعت را نشان می‌دهد.
- [ ] کلیک Dock نمای سریع را باز می‌کند.
- [ ] «نمای کامل» باز می‌شود.
- [ ] هیچ خطای کنسول/دیالوگ خطا نمایش داده نمی‌شود.
- [ ] `ShavinCalendar.log` ایجاد می‌شود و محتوای تقویم ندارد.

## ۳. پنجره و DPI — Critical

- [ ] شفافیت/گوشه گرد درست است.
- [ ] Acrylic یا fallback بدون آرتیفکت نمایش داده می‌شود.
- [ ] Popup با اندازه‌ی `popupSize`؛ بدون موقعیت ذخیره‌شده بالای Dock و با موقعیت ذخیره‌شده در همان نقطه، و همیشه داخل WorkArea است.
- [ ] اولین باز شدن Full (بدون جای‌گذاری ذخیره‌شده) پنجره را **Maximized** داخل WorkArea باز می‌کند.
- [ ] در حالت Maximized نوار Taskbar دیده و قابل استفاده است.
- [ ] Restore به اندازه‌ی ۱۱۰۰×۷۸۰ برمی‌گردد و پس از Resize دستی، همان اندازه در اجرای بعدی بازگردانده می‌شود.
- [ ] در DPI 100%، 125%، 150%، 175%، 200% اندازه و متن درست است.
- [ ] در دو مانیتور با DPI مختلط، پنجره روی مانیتور درست و بدون پرش است.
- [ ] پس از تغییر مقیاس در زمان اجرا، Region/متن درست می‌شود.
- [ ] Alt+Tab و Taskbar رفتار درست دارند.
- [ ] Popup با از دست دادن فوکوس بسته می‌شود، مگر modal باز باشد یا Popup سنجاق شده باشد.
- [ ] Full با Alt+F4 به Dock برمی‌گردد (خروج کامل نمی‌کند).

### ۳-الف. عبور موس Dock→Popup، Pin و Auto-close (P2-03) — Critical

| # | سناریو | انتظار | نتیجه |
|---|---|---|---|
| ۱ | Hover روی Dock، سپس حرکت آرام موس به Popup از فاصله‌ی ۱۲px | Popup در طول عبور بسته نمی‌شود | |
| ۲ | حرکت سریع موس از Dock به Popup | Popup بسته نمی‌شود | |
| ۳ | خروج نهایی موس از Popup و ماندن بیرون | Popup پس از `hoverCloseDelayMs` (پیش‌فرض ۸۰۰ms) بسته می‌شود | |
| ۴ | بازگشت سریع موس به Popup پیش از پایان تأخیر | Popup بسته نمی‌شود | |
| ۵ | Pin موقت (یک کلیک روی 📌) و خروج موس | Popup باز می‌ماند؛ با Escape یا بستن، Pin پاک می‌شود | |
| ۶ | Pin پایدار (دو کلیک روی 📌)، بستن و اجرای مجدد برنامه | Popup دوباره سنجاق‌شده باز می‌شود | |
| ۷ | Pin پایدار و کلیک روی پنجره‌ی برنامه‌ی دیگر | Popup بسته نمی‌شود (Deactivated نادیده گرفته می‌شود) | |
| ۸ | Pin موقت و کلیک روی برنامه‌ی دیگر | Popup بسته می‌شود | |
| ۹ | باز بودن modal تنظیمات و خروج موس | Popup بسته نمی‌شود؛ پس از بستن modal با تأخیر بسته می‌شود | |
| ۱۰ | فوکوس در فیلد یادداشت Popup و خروج موس | Popup بسته نمی‌شود؛ اولین Escape فقط فیلد را blur می‌کند | |
| ۱۱ | راست‌کلیک داخل Popup (منوی context بومی) و خروج موس | Popup بسته نمی‌شود؛ پس از بسته شدن منو، رفتار عادی برمی‌گردد | |
| ۱۲ | Escape در حالت عادی | Popup بسته می‌شود | |
| ۱۳ | کلیک بیرون از پنجره در حالت Full | رفتار Full حفظ می‌شود (بسته نمی‌شود) | |
| ۱۴ | کلیک روی Dock در حالی که Popup باز است | Popup فوری باز می‌ماند؛ بدون تأخیر | |
| ۱۵ | بستن خودکار و ماندن موس روی جزیره | Popup بلافاصله دوباره باز نمی‌شود (بدون فلش/حلقه) | |
| ۱۶ | حرکت آرام (حدود ۲ ثانیه) از جزیره تا Popup | Popup در طول عبور بسته نمی‌شود (مهلت عبور حداقل ۱۵۰۰ms) | |
| ۱۷ | ورود به Popup بدون `pointerenter` طبیعی (مثلاً از لبه) | حرکت/کلیک داخل پنل مهلت بستن را لغو می‌کند | |

### ۳-ب. Drag و Snap خود Dock (P2-04) — Critical

| # | سناریو | انتظار | نتیجه |
|---|---|---|---|
| ۱ | کلیک کوتاه روی جزیره (بدون حرکت) | Popup باز می‌شود؛ پنجره جابه‌جا نمی‌شود | |
| ۲ | نگه‌داشتن و حرکت ۲–۳px سپس رها کردن | Popup باز می‌شود؛ Drag شروع نمی‌شود | |
| ۳ | نگه‌داشتن و حرکت بیش از ۵px | Dock با موس جابه‌جا می‌شود؛ Popup باز نمی‌شود | |
| ۴ | Drag سریع و رها کردن دور از لبه | Dock همان‌جا می‌ماند؛ Popup باز نمی‌شود | |
| ۵ | رها کردن در فاصله‌ی کمتر از `dockSnapDistance` از لبه‌ی چپ/راست/بالا/پایین | Dock با فاصله‌ی ۸ DIP به همان لبه می‌چسبد | |
| ۶ | رها کردن در فاصله‌ی بیشتر از `dockSnapDistance` از لبه | هیچ Snap رخ نمی‌دهد | |
| ۷ | تنظیم فاصله‌ی Snap روی «خاموش» و تکرار سناریوی ۵ | Dock فقط داخل WorkArea می‌ماند و نمی‌چسبد | |
| ۸ | Drag به سمت لبه‌ی صفحه در DPI ۱۲۵٪ و ۱۵۰٪ | Snap و فاصله‌ی ۸ DIP درست است؛ متن/جزیره تغییر اندازه نمی‌دهد | |
| ۹ | Drag به مانیتور دوم با DPI مختلط و رها کردن نزدیک لبه | Snap به لبه‌ی همان مانیتور؛ بدون پرش یا مختصات منفی | |
| ۱۰ | Drag تا نزدیک لبه، سپس بستن و اجرای دوباره | همان موقعیت Snap‌شده بازگردانده می‌شود | |
| ۱۱ | مقدار خراب `DockLeft`/`DockTop` در Registry (`NaN`/متن) | برنامه کرش نمی‌کند؛ مکان پیش‌فرض امن استفاده می‌شود | |
| ۱۲ | Drag از هدر Popup | Popup جابه‌جا می‌شود، داخل WorkArea Clamp و در `PopupPosition` ذخیره می‌شود؛ Snap مخصوص Dock اجرا نمی‌شود | |
| ۱۳ | Hover پس از Drag بدون خروج موس از جزیره | Popup به‌طور ناخواسته باز نمی‌شود؛ پس از خروج و ورود دوباره Hover عادی است | |
| ۱۴ | ژست بسیار سریع: فشردن جزیره و حرکت بیش از ۱۰۰px در یک حرکت | پنجره همراه اشاره‌گر می‌آید؛ Popup باز نمی‌شود (FI-01) | |
| ۱۵ | Drag با رها کردن خیلی سریع (کمتر از چند فریم) | یا جابه‌جا می‌شود یا در لاگ `Native window drag was refused` ثبت می‌شود؛ هیچ Snap ناخواسته‌ای رخ نمی‌دهد (FI-04) | |
| ۱۶ | گذار Dock→Popup | Popup کامل دیده می‌شود؛ Region به کادر کوچک Dock محدود نمی‌شود (FI-06) | |
| ۱۷ | تغییر مقیاس نمایشگر در زمان اجرا | Region و موقعیت Dock با مقیاس جدید دوباره Clamp می‌شوند | |

### ۳-ج. چندمانیتوره، Taskbar و DPI مختلط (P2-06) — Critical

| # | سناریو | انتظار | نتیجه |
|---|---|---|---|
| ۱ | یک مانیتور، DPI ۱۰۰٪ | Dock/Popup داخل WorkArea؛ Popup بالای Dock | |
| ۲ | دو مانیتور، DPI ۱۰۰٪ و ۱۵۰٪؛ Dock روی مانیتور دوم | Popup داخل WorkArea همان مانیتور؛ بدون پرش هنگام باز شدن | |
| ۳ | سه مانیتور با DPI مختلط ۱۰۰/۱۲۵/۱۵۰/۱۷۵/۲۰۰٪ | Drag بین مانیتورها بدون پرش؛ Snap به لبه‌ی مانیتور مقصد | |
| ۴ | Taskbar در لبه‌ی چپ، راست، بالا و پایین | Dock و Popup هرگز زیر Taskbar نمی‌روند | |
| ۵ | جابه‌جایی Taskbar در زمان اجرا | Clamp امن رخ می‌دهد و موقعیت جدید ذخیره می‌شود | |
| ۶ | قطع مانیتوری که Dock روی آن است | Dock به مانیتور باقی‌مانده منتقل می‌شود؛ بدون clipping | |
| ۷ | وصل دوباره‌ی همان مانیتور | Dock در موقعیت معتبر داخل WorkArea می‌ماند | |
| ۸ | تغییر رزولوشن/جهت مانیتور Dock | Clamp امن؛ Popup داخل WorkArea | |
| ۹ | sleep و سپس resume با Dock روی مانیتور دوم | Dock بدون پرش؛ Popup در جای درست | |
| ۱۰ | Drag روی مانیتور ۱۵۰٪، بستن و اجرای مجدد روی همان چیدمان | همان نقطه‌ی فیزیکی بازگردانده می‌شود | |
| ۱۱ | جابه‌جایی مانیتور Dock به سمت دیگر چیدمان (چپ/راست) و اجرای مجدد | مختصات canonical درست خوانده می‌شود؛ بدون پرش DPI | |
| ۱۲ | مقدار قدیمی `DockLeft`/`DockTop` در Registry (نسخه‌ی قبل از P2-06) | بدون کرش و بدون خطا؛ موقعیت نزدیک به قبل و داخل WorkArea | |
| ۱۳ | مقدار خراب `DockPosition` در Registry (`NaN`/متن/نسخه‌ی ناشناس) | مکان پیش‌فرض امن؛ بدون کرش | |
| ۱۴ | Log پس از تغییر نمایشگر | خط `Display environment changed` با مقدار canonical نوشته می‌شود | |
| ۱۵ | Drag از هدر Popup روی مانیتور دوم، بستن و باز کردن دوباره | همان نقطه‌ی فیزیکی Popup بازگردانده می‌شود | |
| ۱۶ | همان Drag و سپس restart برنامه | `PopupPosition` خوانده می‌شود و Popup در همان نقطه باز می‌شود | |
| ۱۷ | قطع مانیتورِ Popup و باز کردن دوباره | Popup داخل WorkArea نزدیک‌ترین مانیتور باقی‌مانده Clamp می‌شود؛ بیرون از صفحه نمی‌ماند | |
| ۱۸ | تغییر `popupSize`/DPI بدون Drag | موقعیت ذخیره‌شده بازنویسی نمی‌شود؛ فقط Clamp می‌شود | |
| ۱۹ | Hover روی جزیره پس از Drag دور از Dock | Popup در موقعیت ذخیره‌شده باز می‌شود؛ اگر راهروی عبور نباشد با قاعده‌ی `outside` بسته می‌شود | |

### ۳-ج-۱. تیره‌شدن Dock در حالت بی‌استفاده (SHV-11) — Critical

> قرارداد کامل در `docs/DOCK_IDLE_DIMMING_FA.md` است. همتای Chromium:
> `tests-js/browser/dock-idle-dim.mjs` و `tests-js/dock-idle-dim.test.js`؛
> همتای Core: `DockIdleDimmingTests`. تا اجرای واقعی روی Windows 10/11 x64،
> وضعیت این بخش **NOT RUN** است.

| # | سناریو | انتظار | نتیجه |
|---|---|---|---|
| ۱ | پیش‌فرض تازه (بدون تنظیم) | Dock هرگز تیره نمی‌شود؛ `Enabled=False` در Log | |
| ۲ | روشن‌کردن با تأخیر ۵ ثانیه و شفافیت ۴۰٪، نشانگر دور از Dock | پس از ~۵ ثانیه Dock تیره می‌شود و شفافیت مؤثر ~۰٫۴ است | |
| ۳ | کلیک روی Dock تیره | بلافاصله مات می‌شود و همان کلیک Popup را باز می‌کند (بدون کلیک گم‌شده) | |
| ۴ | ورود نشانگر از دسکتاپ به جزیره‌ی تیره | بازگشت فوری به شفافیت ذخیره‌شده، بدون محو | |
| ۵ | خروج نشانگر از جزیره و بازگشت پیش از پایان تأخیر | تایمر از نو شروع می‌شود؛ Dock تیره نمی‌شود | |
| ۶ | `windowOpacity` روی ۷۰٪ با تیره‌شدن ۴۰٪ | مقدار مؤثر ~۰٫۲۸ ولی نه کمتر از کف ۰٫۳۵؛ تنظیم ۷۰٪ ذخیره‌شده دست‌نخورده می‌ماند | |
| ۷ | Popup و Full باز | هیچ‌کدام تیره نمی‌شوند؛ با بازگشت به Dock تایمر از نو شروع می‌شود | |
| ۸ | مودال باز روی Popup (و بازگشت به Dock) | Dock پشت مودال تیره نمی‌شود | |
| ۹ | تم کنتراست بالا و High Contrast ویندوز | Dock کاملاً مات می‌ماند | |
| ۱۰ | `reducedMotion` روشن | تیره‌شدن رخ می‌دهد ولی بدون محو (پرش مستقیم) | |
| ۱۱ | Drag جزیره در حالت تیره | Dock هنگام درگ مات است و پس از رها شدن دوباره تایمر شروع می‌شود | |
| ۱۲ | Sleep/Resume و قفل/آنلاک با Dock تیره | پس از بازگشت Dock مات است و تایمر از نو شروع می‌شود | |
| ۱۳ | قطع/وصل مانیتور Dock هنگام تیره‌بودن | بدون پرش؛ وضعیت از مکان واقعی نشانگر دوباره ارزیابی می‌شود | |
| ۱۴ | بستن برنامه در حالت تیره و اجرای مجدد | بدون کرش؛ تنظیم‌ها برمی‌گردند و Dock مات شروع می‌کند | |
| ۱۵ | تغییر شفافیت هدف به ۳۰٪ و تأخیر به ۱۲۰ ثانیه | مقدارهای جدید ذخیره و پس از restart بازگردانده می‌شوند | |

### ۳-د. تجربه‌ی پنجره‌ی بومی در نمای Full (WIN-WINDOW-01) — Critical

> قرارداد کامل در `docs/WINDOW_EXPERIENCE_FA.md` است. تا اجرای واقعی روی
> Windows 10/11 x64، وضعیت این بخش **NOT RUN** است.

| # | سناریو | انتظار | نتیجه |
|---|---|---|---|
| ۱ | اولین باز شدن Full روی نصب تازه | Maximized داخل WorkArea؛ Taskbar دیده می‌شود | |
| ۲ | Maximize و Restore با دکمه‌ی هدر | Maximize به WorkArea می‌رود؛ Restore به ۱۱۰۰×۷۸۰ برمی‌گردد | |
| ۳ | Minimize از دکمه‌ی هدر و بازگردانی از Taskbar | پنجره Minimize می‌شود و با همان حالت (Maximized یا Normal) برمی‌گردد | |
| ۴ | Maximize/Restore با `Win+Up`/`Win+Down` | همان رفتار بومی؛ حالت در Registry (`wp2`) ذخیره می‌شود | |
| ۵ | Drag از هدر Full | پنجره با موس حرکت می‌کند؛ Aero Snap به لبه‌ها کار می‌کند | |
| ۶ | Drag پنجره‌ی Maximized از هدر به پایین | پنجره Restore و همراه موس می‌آید | |
| ۷ | دوبار کلیک روی هدر | Maximize/Restore بومی؛ بدون جابه‌جایی ناخواسته | |
| ۸ | تغییر اندازه از هر لبه و هر گوشه | نشانگر تغییر اندازه و تغییر اندازه‌ی روان؛ حداقل اندازه رعایت می‌شود | |
| ۹ | Hover روی دکمه‌ی Maximize در Windows 11 | Snap Layouts باز می‌شود و چیدمان انتخاب‌شده اعمال می‌شود | |
| ۱۰ | کلیک روی جست‌وجو، نمای سریع و تمام‌صفحه در هدر | هر سه کلیک به صفحه می‌رسند و پنجره جابه‌جا نمی‌شود | |
| ۱۰-ب | Hover روی دکمه‌های Minimize/Maximize/Close در هدر | دکمه‌ی Maximize فلای‌اوت Snap Layouts را باز می‌کند (Windows 11)؛ کلیک هر سه همان فرمان Host را اجرا می‌کند | |
| ۱۱ | `Alt+Space`، راست‌کلیک روی هدر و منوی Taskbar | منوی سیستم با Restore/Move/Size/Minimize/Maximize/Close نمایش داده می‌شود | |
| ۱۲ | `Alt+F4` و دکمه‌ی Close هدر | به Dock برمی‌گردد و برنامه خارج نمی‌شود | |
| ۱۳ | Alt+Tab و پیش‌نمایش Taskbar | پنجره‌ی Full در فهرست است و Dock/Popup نیستند | |
| ۱۴ | `F11` و `Escape` | Fullscreen واقعی مستقل از Maximized؛ خروج همان حالت قبلی را برمی‌گرداند | |
| ۱۵ | خروج به Dock و باز کردن دوباره‌ی Full | همان جای‌گذاری و همان حالت ذخیره‌شده برمی‌گردد | |
| ۱۶ | بستن و اجرای دوباره‌ی برنامه | `FullWindowPlacement` (`wp2`) خوانده می‌شود؛ بدون پرش DPI | |
| ۱۷ | مقدار خراب `FullWindowPlacement` (`NaN`/توکن ناشناس/`wp1`) | کرش نمی‌کند؛ جعبه‌ی محاسبه‌شده و حالت Normal | |
| ۱۸ | Reload صفحه (F5 مؤثر نیست؛ بازیابی از Tray) | گزارش Caption قبلی دور ریخته می‌شود و Drag صفحه کار می‌کند | |
| ۱۹ | Dock و Popup پس از این تغییر | شفاف، گوشه‌گرد، Drag صفحه، بدون Caption بومی | |
| ۲۰ | دو مانیتور با DPI مختلط | Maximize روی مانیتور همان پنجره؛ Hit-Test لبه‌ها در هر دو مقیاس درست | |
| ۲۱ | نمای Full بدون حاشیه‌ی اضافی | محتوا تا لبه‌ی پنجره است (قاب بومی غیرمنتظره‌ای محتوا را جابه‌جا نمی‌کند) و گوشه‌ها مربع‌اند | |
| ۲۲ | Drag از لبه‌ی بالای هدر (نزدیک گوشه) | لبه بر Caption اولویت دارد و پنجره تغییر اندازه می‌دهد، نه جابه‌جا | |

### ۳-د-۱. پایداری Drag بومی و گذار Maximize (SHV-15) — Critical

> گزارش کاربر: خط `Native window drag was refused. Code=0000` همراه با تغییر سریع
> Normal/Maximized. این ماتریس همان گزارش را روی Windows بازتولید می‌کند و با بررسی
> لاگ خود برنامه داوری می‌شود، نه با نگاه به قاب پنجره. اجرای خودکار/راهنمایی‌شده:
> `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\windows\Invoke-WindowScenarios.ps1 -AppPath <publish>\ShavinCalendar.exe`
> و داوری هر پنجرهٔ لاگ با `node scripts/window-log-check.mjs <logfile>`.
> وضعیت این بخش تا اجرای واقعی روی Windows 10/11 x64 **NOT RUN** است؛ همتای خودکار
> در Linux/CI فقط قرارداد را می‌سنجد
> (`WindowInteractionTests`، `tests-js/window-diagnostics.test.js`).

| # | سناریو | انتظار | نتیجه |
|---|---|---|---|
| ۱ | Drag پنجرهٔ Full (Normal) از هدر | یک `Native window drag completed. Moved=True`؛ بدون `refused` برای همان ژست؛ بدون `Window state is repeating` | |
| ۲ | Drag پنجرهٔ Maximized از هدر به پایین | ابتدا Restore و سپس حرکت با موس؛ یک گذار `maximized→normal` و هیچ رفت‌وبرگشت اضافه | |
| ۳ | فشردن و رها کردن هدر Maximized بدون حرکت | هیچ Drag رد‌شده‌ای با رفت‌وبرگشت Normal/Maximized همراه نباشد (نقص گزارش‌شده همین بود) | |
| ۴ | `Win+Up` / `Win+Down` و تکرار سریع سه‌باره | یک خط `Window state changed. Source=native` برای هر گذار و یک هشدار `Window state is repeating` (نشانهٔ همان توالی گزارش‌شده) | |
| ۵ | `Alt+Space` و انتخاب Maximize/Restore از منوی سیستم | همان دو گذار با `Source=native`؛ بدون هشدار تکرار | |
| ۶ | Minimize و بازگردانی از Taskbar | یک گذار با `Minimized=True` و بازگشت به همان حالت (Maximized یا Normal) | |
| ۷ | چرخهٔ Dock→Popup→Full→Dock (۲۰ بار) | بدون `refused` انباشته؛ بدون تکرار Normal/Maximized؛ همان جای‌گذاری ذخیره‌شده | |
| ۸ | دو مانیتور با DPI مختلط، Drag جزیره و Maximize روی هر دو | بدون هشدار تکرار؛ `Box` گزارش‌شده با مانیتور مالک هم‌خوان | |
| ۹ | تغییر Scale نمایشگر یا قطع/وصل مانیتور هنگام باز بودن Full | یک Re-placement؛ بدون هشدار تکرار؛ Dock/Popup در جعبهٔ ذخیره‌شده | |
| ۱۰ | تغییر WorkArea (جابه‌جایی Taskbar یا نمایش/مخفی‌کردن آن) | پنجره داخل WorkArea می‌ماند؛ بدون گیر کردن در Drag | |
| ۱۱ | کلیک سریع روی جزیره (فشردن و رها کردن بی‌حرکت) | یا Popup باز می‌شود یا یک `refused` با `Reason=button-released` ثبت می‌شود؛ در هر دو حالت هیچ تغییر Presentation | |
| ۱۲ | `Escape` در میانهٔ Drag | بازگشت به کادر شروع، یک خط `Native window drag was cancelled` و بدون ذخیرهٔ موقعیت میانی | |

### ۳-د. حرکت، گذار سطح و باقی‌مانده‌ی Dock (UI-08) — Critical

> وضعیت فعلی این بخش **NOT RUN** است. شاهد Chromium (`tests-js/browser/motion.mjs`)
> جایگزین اجرای واقعی WPF/WebView2 و DWM نیست.

| # | سناریو | انتظار | نتیجه |
|---|---|---|---|
| ۱ | Hover روی Dock، باز شدن Popup، خروج کامل موس و ماندن روی دسکتاپ | پس از بسته شدن Popup هیچ مستطیل/سایه/حاشیه‌ی باقی‌مانده روی دسکتاپ نیست | |
| ۲ | ۲۰ چرخه‌ی پشت‌سرهم Dock→Popup→Dock (کلیک و Hover) | بدون فلش، بدون صفحه‌ی خالی؛ سطح درست در هر چرخه | |
| ۳ | Hover→Popup→خروج، سپس کلیک روی یک پنجره‌ی دیگر | Shavin بالای پنجره‌ی دیگر نمی‌ماند و سطحی از Popup باقی نمی‌ماند | |
| ۴ | Popup→Full→Dock و Full→Popup با دکمه و کلید | Region و Blur برای هر جعبه درست؛ بدون مستطیل با ابعاد قبلی | |
| ۵ | تغییر `dockSize` (small→large→small) در حالت Dock | Orb و Region هم‌اندازه؛ بدون حلقه/مستطیل باقی‌مانده | |
| ۶ | تغییر DPI (۱۰۰→۱۵۰) هنگام باز بودن Popup | Popup داخل WorkArea و Region/Blur با مقیاس جدید؛ بدون مستطیل | |
| ۷ | Windows Settings → Animation effects = Off، سپس Dock→Popup | ورود بدون Fade (Native و صفحه)؛ Guard پاک‌سازی سطح همچنان اجرا می‌شود | |
| ۸ | High Contrast روشن + تم `high-contrast` در برنامه | سطح مات و بی‌انیمیشن؛ بدون Acrylic/Mica و بدون سایه‌ی شیشه‌ای | |
| ۹ | Popup باز، Alt+Tab به برنامه‌ی دیگر و بازگشت | Popup مطابق قواعد Pin/Deactivated بسته یا می‌ماند؛ بدون سطح کهنه | |
| ۱۰ | خروج از برنامه در حالت Popup و اجرای دوباره | Dock بدون مستطیل/سایه‌ی باقی‌مانده از اجرای قبل بالا می‌آید | |
| ۱۱ | کلیک روی مرکز Orb پس از Reveal | Hit-Test درست است؛ کلیک به Orb می‌رسد و به دسکتاپ نمی‌افتد | |
| ۱۲ | `windowOpacity` روی ۶۰٪ و چرخه‌ی Dock↔Popup | شفافیت ذخیره‌شده پس از هر چرخه برمی‌گردد؛ لایه‌ی اوپک باقی نمی‌ماند | |

### ۳-د. بازبینی چشمی بازطراحی (VISUAL-QA-01) — Critical

این بخش «کیفیت دیده‌شده» را می‌سنجد، نه فقط کامپایل را: تراز، خوانایی فونت،
فاصله‌ها، یکدستی حاشیه‌ها، تناسب تقویم، یکدستی تم، بریدگی و روی‌هم‌افتادگی.
مرجع تصویریِ مخزن `docs/screenshots/ui-polish/` است که با
`node scripts/ui-screenshots.mjs` در هر دو تم و هر دو زبان ساخته می‌شود.
آن تصاویر و سوئیت Chromium (`tests-js/browser/visual-redesign.mjs`) شاهد
رندر WPF/WebView2 نیستند؛ هر ردیف زیر فقط با اجرای واقعی روی Windows و یک
رکورد در `docs/evidence/windows/` تأیید می‌شود. تا آن زمان همه ردیف‌ها
`NOT RUN` هستند.

| # | سناریو | انتظار | نتیجه |
|---|---|---|---|
| ۱ | اولین باز شدن نمای کامل | نوار تب‌ها، نوار ابزار، تقویم و پنل روز در یک قاب دیده می‌شوند؛ هیچ بخشی بریده یا پنهان نیست و گذار Dock→Full بدون پرش است | NOT RUN |
| ۲ | تغییر اندازه‌ی معمول پنجره (۸۰۰×۶۰۰ تا ۱۹۲۰×۱۰۸۰) | ستون‌های تقویم هم‌عرض می‌مانند، پنل روز باریک‌تر از حد خواندن نمی‌شود و هیچ کارت/دکمه‌ای روی دیگری نمی‌افتد | NOT RUN |
| ۳ | Minimize و Restore | همان نما، همان موقعیت و همان اندازه برمی‌گردد؛ هیچ آرتیفکت یا قاب خالی از Dock باقی نمی‌ماند | NOT RUN |
| ۴ | Maximize و Snap Layout | Maximize روی Dock/Popup به Normal برمی‌گردد؛ Snap نیمی از صفحه، Region و گردی گوشه‌ها را درست می‌کشد و بعد از Restore چیزی از ناحیه‌ی قبلی نمی‌ماند | NOT RUN |
| ۵ | Taskbar | Dock و Popup هرگز زیر Taskbar نمی‌روند؛ آیکن و نام برنامه در Taskbar درست است | NOT RUN |
| ۶ | Alt+Tab | یک ورودی با آیکن و عنوان درست؛ پیش‌نمایش همان نمای فعلی را نشان می‌دهد و Popup ورودی جدا نمی‌سازد | NOT RUN |
| ۷ | ورود و خروج Fullscreen | نوار عنوان مخفی می‌شود، تقویم کل صفحه را پر می‌کند، و خروج دقیقاً به نمای قبلی و همان موقعیت برمی‌گردد | NOT RUN |
| ۸ | موقعیت و تناسب Dock | جزیره یک کپسول افقی (۱۱۸×۵۸ / ۱۴۰×۶۴ / ۱۵۶×۷۲ px داخل پنجرهٔ ۱۲۶×۶۶ / ۱۴۸×۷۲ / ۱۶۴×۸۰ DIP با قاب شفاف ۴ DIP) با شعاع پیل کامل (قطر = ارتفاع پنجره) است، نشان تعداد داخل کپسول می‌ماند و ساعت را نمی‌پوشاند، ساعت بزرگ‌تر از روز و روز بزرگ‌تر از ماه خوانده می‌شود، و Snap با فاصله‌ی ۸ DIP می‌چسبد | NOT RUN |
| ۹ | گذار Dock→Popup | Popup در کادر ذخیره‌شده باز می‌شود، Region درست است، اولین کلیک کار می‌کند و هیچ لبه‌ی اضافه‌ای دیده نمی‌شود | NOT RUN |
| ۱۰ | ظاهر جزیره روی لبه‌های صفحه | در لبه‌ی چپ/راست/بالا/پایین، گردی، سایه و متن جزیره بریده نمی‌شوند | NOT RUN |
| ۱۱ | DPI ۱۰۰٪، ۱۲۵٪، ۱۵۰٪، ۱۷۵٪، ۲۰۰٪ | متن و اندازه‌ها با مقیاس درست بزرگ می‌شوند، هدف‌های لمسی/کلیکی ۳۶px می‌مانند، شبکه‌ی ماه و اعداد بدون تاری یا بریدگی خوانده می‌شوند | NOT RUN |
| ۱۲ | چندمانیتور | Popup و Full روی مانیتور درست باز می‌شوند، با DPI مختلط نمی‌پرند و هیچ بخشی بیرون از صفحه نمی‌ماند | NOT RUN |
| ۱۳ | تغییر تم (هر شش تم: Ember Dusk، Warm Paper، Obsidian، Midnight، Nordic، High Contrast) | همه‌ی سطوح با هم عوض می‌شوند (بدون رنگ ترکیبی)، گذار کوتاه و بدون لگ است و کنتراست بالا مشکی/زرد می‌ماند | NOT RUN |
| ۱۴ | فارسی RTL و انگلیسی LTR | چیدمان آینه می‌شود، ترتیب تب‌ها و کلیدهای جهت درست است، سرستون‌های روز هفته روی ستون خود می‌مانند و هیچ رشته‌ای بریده نمی‌شود | NOT RUN |
| ۱۵-الف | ناوبری نماها (ADR-019) | پنج تب اصلی یک Tab stopاند و Arrow/Home/End با جهت RTL/LTR کار می‌کنند؛ دکمه‌ی دوقلو نام و آیکن نمای فعال را نشان می‌دهد و روی نمای پشتیبان `aria-current` دارد؛ منوی گروه‌بندی‌شده با ماوس و صفحه‌کلید باز/بسته می‌شود، داخل قاب پنجره می‌ماند و focus بعد از Escape به دکمه برمی‌گردد؛ جست‌وجو از آیکن هدر، `0` و `Ctrl+F` باز می‌شود و بستنش به نمای پیشین برمی‌گردد | NOT RUN |
| ۱۶ | چرخه‌های تکراری Dock/Popup و بررسی آرتیفکت دسکتاپ | پس از حدود ۲۰ چرخه هیچ ناحیه‌ی باقی‌مانده، سایه‌ی روحی یا ورودی Taskbar جامانده روی دسکتاپ نمی‌ماند | NOT RUN |

همتای خودکار همین بخش (فقط Chromium/Linux، نه شاهد Windows):
`node --test tests-js/visual-redesign.test.js`،
`node tests-js/browser/visual-redesign.mjs` (فارسی و انگلیسی × شش تم، به‌علاوه‌ی سه اندازه‌ی Popup، شش عرض Full شامل ابعاد اسنپ/باریک، سه اندازه‌ی متن و دو تراکم) و
`npm run audit:contrast`.

## ۴. قابلیت‌های تقویم — Critical

- [ ] تقویم جلالی با تاریخ ویندوز/مرجع مطابق است.
- [ ] تقویم هجری با Umm al-Qura مطابق است (یا اختلاف مستند).
- [ ] تقویم میلادی درست است.
- [ ] ناوبری ماه/هفته/روز/سال/فهرست کار می‌کند.
- [ ] امروز هایلایت است.
- [ ] تعطیلات رسمی و مذهبی درست نمایش داده می‌شوند.
- [ ] تعویض تقویم اصلی و دوم بدون خطا است.
- [ ] تغییر زبان فارسی/انگلیسی و RTL/LTR درست است.
- [ ] تغییر تم تاریک/روشن/کنتراست بالا درست است.
- [ ] ارقام فارسی/لاتین درست است.

## ۵. رویداد، وظیفه، یادداشت — Critical

- [ ] افزودن رویداد ساده و ذخیره آن.
- [ ] ویرایش و حذف رویداد.
- [ ] رویداد تمام‌روز.
- [ ] رویداد چندروزه.
- [ ] رویداد تکرارشونده هفتگی با COUNT.
- [ ] حذف «این رخداد» و «کل مجموعه».
- [ ] ویرایش «این رخداد» (Override) و «کل مجموعه».
- [ ] وظیفه، انجام‌شده/نشده و حذف.
- [ ] یادداشت روز، ذخیره خودکار و پاک کردن.
- [ ] جست‌وجو و فیلتر.
- [ ] پس از restart، همه داده‌ها باقی می‌مانند.

## ۵-الف. ذخیره‌سازی روزانه‌ی قابل انتخاب (P2) — Critical، اجرا نشده

> هیچ‌کدام از این موارد در محیط ساخت (Linux) اجرا نشده‌اند. کد سمت میزبان
> (`MainWindow.xaml.cs`) و دیالوگ بومی پوشه فقط به‌صورت ایستا بررسی شده‌اند؛
> شواهد در `docs/DAILY_STORAGE_FA.md` و `docs/evidence/daily-storage.log`.

- [ ] Settings ← بخش «ذخیره‌سازی» ← «مکان ذخیره‌سازی روزانه»: مسیر پیش‌فرض
      `<Documents>\Shavin-Daily` دیده می‌شود و آن پوشه **ساخته نشده** است.
- [ ] «انتخاب پوشه» دیالوگ بومی را باز می‌کند، دکمه‌ی «پوشه جدید» دارد و روی
      مسیر فعلی باز می‌شود.
- [ ] انتخاب `F:\Shavin-Daily` (یا درایو دیگری جز `C:`) پذیرفته می‌شود و مسیر
      تازه در همان ردیف نوشته می‌شود.
- [ ] انتخاب مسیر داخل پوشه‌ی نصب برنامه با کد `install-dir` رد می‌شود.
- [ ] انتخاب درایو قطع/غایب با کد `drive-unavailable` رد می‌شود و برنامه
      نمی‌افتد.
- [ ] انتخاب پوشه‌ی فقط‌خواندنی با `not-writable` رد می‌شود.
- [ ] مسیر نسبی یا `F:Shavin-Daily` (بدون بک‌اسلش) با `drive-relative` رد
      می‌شود.
- [ ] هیچ درخواست UAC دیده نمی‌شود (برنامه با اختیارات عادی اجرا می‌شود).
- [ ] با تغییر مکان، مسیر تازه ذخیره می‌شود و پس از restart همان می‌ماند.
- [ ] «بازگشت به پیش‌فرض» مسیر را به `<Documents>\Shavin-Daily` برمی‌گرداند.

### پوشه‌سازی تنبل

- [ ] پس از بالا آمدن برنامه، هیچ پوشه‌ی تاریخی زیر ریشه ساخته نشده است.
- [ ] عوض‌کردن روز انتخاب‌شده پوشه نمی‌سازد.
- [ ] باز کردن پنل روز و ویرایشگر پاپ‌آپ پوشه نمی‌سازد.
- [ ] تایپ کردن در ویرایشگر (پیش از ذخیره‌ی خودکار) پوشه نمی‌سازد.
- [ ] ذخیره‌ی یادداشت غیرخالی **دقیقاً یک** پوشه می‌سازد:
      `<root>\<yyyy-MM-dd>\DailyNote.txt` + `meta.json`.
- [ ] ذخیره‌ی دوباره‌ی همان روز پوشه‌ی دوم نمی‌سازد.
- [ ] ذخیره‌ی روز دیگر پوشه‌ی همان روز را می‌سازد (جدا از روز اول).
- [ ] پاک‌کردن یادداشت (خالی‌کردن متن) پوشه را حذف می‌کند
      (`delete-when-empty`) ولی اگر پیوست یا فایل دیگری در آن باشد، پوشه می‌ماند.
- [ ] مرور هزار روز در تقویم هیچ پوشه‌ای نمی‌سازد.

### پایداری و صداقت ذخیره

- [ ] متن فارسی و انگلیسی در `DailyNote.txt` با UTF-8 درست ذخیره و پس از restart
      بازیابی می‌شود.
- [ ] در حین ذخیره، فایل `.tmp` ساخته و سپس جابه‌جا می‌شود؛ فایل نهایی هیچ‌گاه
      نیمه‌نوشته دیده نمی‌شود.
- [ ] با قطع درایو یا پرکردن دیسک، بنر خطا دیده می‌شود و **هیچ‌گاه** پیام موفقیت
      نمایش داده نمی‌شود.
- [ ] پس از خطای ذخیره، متن در ویرایشگر می‌ماند و دکمه‌ی «تلاش دوباره» با برگشت
      درایو ذخیره را کامل می‌کند.
- [ ] «تغییر مکان» از همان بنر به تنظیمات می‌برد.
- [ ] اگر برنامه وسط ذخیره بسته شود، یک `.tmp` باقی می‌ماند و یادداشت قبلی سالم
      است.
- [ ] پاپ‌آپ و نمای کامل همان یادداشت و همان وضعیت ذخیره را نشان می‌دهند.
- [ ] تاریخ شمسی و میلادی هر دو در رابط کاربری دیده می‌شوند.

### پیوست روز

- [ ] «افزودن پیوست» دیالوگ بومی فایل را باز می‌کند و فایل در پوشه‌ی همان روز
      کپی می‌شود.
- [ ] دو فایل هم‌نام، دومی را با نام `name (2).ext` نگه می‌دارد و اولی را
      بازنویسی نمی‌کند.
- [ ] فایل اصلی کاربر جابه‌جا یا تغییر نمی‌کند.
- [ ] افزودن پیوست به روزی که یادداشت ندارد، همان یک پوشه را می‌سازد.

### مهاجرت یادداشت‌های قدیمی

- [ ] با سند قدیمی حاوی `notes`، در اجرای اول یادداشت‌ها به پوشه‌ی روز خودشان
      منتقل می‌شوند و `data.notes` خالی می‌شود.
- [ ] ورودی `daily-folders-v1` در `meta.schemaMigrations` با `complete: true`
      دیده می‌شود و `schemaVersion` روی **۵** مانده است.
- [ ] اجرای دوم برنامه هیچ یادداشتی را دوباره وارد نمی‌کند.
- [ ] اگر پوشه‌ی روز از قبل یادداشت دیگری داشته باشد، نسخه‌ی موجود بازنویسی
      نمی‌شود و نسخه‌ی سند در `DailyNote.legacy-import.txt` می‌ماند.
- [ ] پایگاه‌داده و پشتیبان‌ها به پوشه‌های روز منتقل نشده‌اند.
- [ ] ارجاع‌های پیوست رویدادها/کارها (`storedId`) همچنان کار می‌کنند.

## ۶. منطقه زمانی — Critical

- [ ] رویداد در `Asia/Tehran` درست نمایش داده می‌شود.
- [ ] تغییر DST در یک منطقه (مثلاً `Europe/Amsterdam`) درست است.
- [ ] زمان نامعتبر (gap) هشدار می‌دهد.
- [ ] زمان مبهم (overlap) هشدار می‌دهد.
- [ ] منطقه نیم‌ساعته (مثلاً `Australia/Lord_Howe`) درست است.

## ۷. ورود/خروجی — Critical

- [ ] ورود `.ics` ساده.
- [ ] ورود `.ics` با RRULE/EXDATE.
- [ ] پیش‌نمایش هشدارها/خصیصه‌های پشتیبانی‌نشده.
- [ ] راهبرد skip/replace/duplicate.
- [ ] خروجی `.ics` و بازکردن در Outlook/Google Calendar (در صورت امکان).
- [ ] خروجی/ورود JSON.
- [ ] فایل JSON بزرگ‌تر از ۲۰ مگابایت و `.ics` بزرگ‌تر از ۵ مگابایت رد می‌شود؛ فایل JSON با متن خام بزرگ‌تر از ۵ مگابایت ولی شکل canonical زیر ۵ مگابایت پذیرفته می‌شود.
- [ ] فایل خراب باعث crash نمی‌شود.

## ۸. داده و پشتیبان — Critical

- [ ] ذخیره اتمیک در حین نوشتن (شبیه‌سازی قطع برق/بستن ناگهانی).
- [ ] `.bak` پس از ذخیره دوم ساخته می‌شود.
- [ ] خراب کردن عمدی فایل اصلی → بارگذاری `.bak` و پیام هشدار.
- [ ] فایل خراب قرنطینه می‌شود و `.bak` سالم می‌ماند.
- [ ] پشتیبان دستی ساخته می‌شود.
- [ ] بازیابی از فهرست پشتیبان‌ها کار می‌کند و `pre-restore` می‌سازد.
- [ ] حذف برنامه داده را حفظ می‌کند.
- [ ] حذف با تأیید صریح داده را پاک می‌کند.
- [ ] مهاجرت v3→v4 (P8-02): یک سند v3 واقعی باز می‌شود، اولین ذخیره با
      `reason=migration` می‌رود، فایل `pre-migration` ساخته می‌شود و
      `meta.schemaMigrations[0].backup` روی `verified` می‌رود.
- [ ] پس از مهاجرت، اجرای دوباره برنامه سند را تغییر نمی‌دهد (idempotent) و
      کلید/فیلد ناشناخته‌ی سند در فایل باقی می‌ماند.
- [ ] rollback: بازگرداندن فایل `pre-migration` سند v3 را برمی‌گرداند و اجرای
      بعدی دوباره همان مهاجرت را انجام می‌دهد. (NOT RUN — شواهد Windows ندارد.)

## ۹. Tray، Startup، نوتیفیکیشن — Critical

- [ ] آیکن Tray نمایش داده می‌شود.
- [ ] منوی Tray کار می‌کند.
- [ ] دوبار کلیک Tray نمای سریع را باز می‌کند.
- [ ] «خروج» برنامه را کامل می‌بندد.
- [ ] Startup از تنظیمات فعال/غیرفعال می‌شود.
- [ ] Startup از نصب‌کننده فعال می‌شود.
- [ ] پس از ورود مجدد ویندوز، برنامه اجرا می‌شود.
- [ ] یادآور در زمان درست نمایش داده می‌شود.
- [ ] یادآور پس از restart تکرار نمی‌شود.
- [ ] Focus Assist رفتار مستند دارد.

## ۱۰. تک‌نمونه‌ای — Critical

- [ ] اجرای دوم برنامه، نمونه اول را فعال می‌کند.
- [ ] پنجره دوم ساخته نمی‌شود.
- [ ] اگر نمونه اول در Dock است، با اجرای دوم Popup باز می‌شود.
- [ ] اجرای دوم در حالی که نمونه اول در حال خروج است (تأیید خروج از tray):
      نمونه اول فعال نمی‌شود، پنجره‌ای وسط خاموشی نمایش داده نمی‌شود و برنامه
      به‌جای ماندن در حالت نیمه‌باز، همان خروج را کامل می‌کند.
- [ ] بستن پنجره (X) فقط به Dock برمی‌گردد و یک اجرای دوم بعد از آن هنوز
      Popup را باز می‌کند (بستنِ لغوشده «خروج» نیست).
- [ ] خروج یک فرآیند غیرمالک (اجرای دوم یا `ShavinCalendar.exe --remind-tick`)
      باعث بسته شدن نمونه اول نمی‌شود.
- [ ] `ShavinCalendar.exe --quit` نمونه اول را (پس از flush) می‌بندد.
- [ ] در لاگ خروج نمونه دوم `Owner=False; WokeQuit=False` است و نمونه اول
      هیچ خط `Quit`/`Application exit` تازه‌ای ندارد.
- [ ] در لاگ فعال‌سازی دیرهنگام فقط `External activation ignored. Reason=...`
      دیده می‌شود و هیچ دیالوگ خطای عمومی نمایش داده نمی‌شود.
- [ ] logoff/restart ویندوز در حالی که یک اجرای دوم هم باز شده، برنامه را
      بدون خطای Dispatcher می‌بندد و تغییرات معلق flush می‌شوند.

### ۱۰-الف. میانبر سراسری ثبت سریع (P4-02) — Critical

- [ ] با `Ctrl+Alt+S` در حالی که تقویم در Dock است، Popup باز می‌شود و فیلد «ثبت سریع» فوکوس دارد.
- [ ] متن نوشته‌شده با `Ctrl+Enter` در صندوق ورودی ذخیره می‌شود و هیچ رویداد/کار/یادداشتی ساخته نمی‌شود.
- [ ] `Escape` پنل را می‌بندد و متن نیمه‌کاره پس از باز کردن دوباره یا اجرای مجدد برنامه باقی می‌ماند.
- [ ] میانبر را در تنظیمات به ترکیب دیگری (مثلاً `Ctrl+Shift+Space`) تغییر دهید؛ میانبر قبلی دیگر کار نمی‌کند و جدید کار می‌کند.
- [ ] برنامه‌ای دیگر همان ترکیب را ثبت کند (مثلاً یک ابزار tray)؛ هنگام تغییر میانبر، پیام تعارض در tray/تنظیمات دیده می‌شود و برنامه باز و سالم می‌ماند.
- [ ] خاموش کردن «میانبر سراسری فعال باشد» میانبر را آزاد می‌کند و کلید دیگر کاری نمی‌کند.
- [ ] بستن و اجرای مجدد برنامه: میانبر یک بار ثبت می‌شود (بدون خطای تعارض با نمونه قبلی) و همان بار اول کار می‌کند.
- [ ] اجرای نمونه دوم برنامه هنگام فعال بودن میانبر، خطای تعارض در لاگ نمونه دوم ایجاد نمی‌کند.
- [ ] Sleep/Resume: پس از بیدار شدن ویندوز، میانبر بدون اجرای مجدد برنامه کار می‌کند.
- [ ] یک ترکیب استفاده‌شده توسط ویندوز/برنامه دیگر انتخاب کنید؛ برنامه کرش نمی‌کند و پیام «اجازه داده نشد/استفاده می‌شود» نمایش داده می‌شود.
- [ ] در لاگ فقط نام وضعیت/کد خطا و متن میانبر ثبت شده است؛ محتوای یادداشت یا صندوق ورودی در لاگ نیست.

### ۱۰-ب. Startup، Run key و میانبر قدیمی (SHV-01) — Critical

این بخش فقط با مشاهده‌ی واقعی Windows معنا دارد؛ آزمون‌های Linux فقط قرارداد
منبع/سیاست را پوشش می‌دهند. جزئیات در `docs/SINGLE_INSTANCE_FA.md` است.

- [ ] در `regedit` مقدار `ShavinCalendar` زیر
      `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` دقیقاً یک بار وجود
      دارد و به `"<InstallDir>\ShavinCalendar.exe"` اشاره می‌کند.
- [ ] نصب تازه با گزینه‌ی «Start with Windows» این مقدار را می‌سازد و هیچ فایلی
      در `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup` نمی‌سازد.
- [ ] خاموش کردن Startup از تنظیمات برنامه فقط همان مقدار Run را حذف می‌کند و
      پوشه‌ی Startup خالی می‌ماند.
- [ ] روشن کردن دوباره از تنظیمات، همان مقدار را با مسیر اجرایی جاری برمی‌گرداند
      و اجرای مجدد برنامه مقدار تکراری نمی‌سازد.
- [ ] ارتقا (`Setup.exe`) و repair (`Setup.exe /repair` و
      `Uninstall.exe /repair`) انتخاب «خاموش» کاربر را دوباره روشن نمی‌کنند و
      مقدار Run موجود را تغییر نمی‌دهند.
- [ ] اگر از نسخه‌ی قدیمی `...\Startup\Shavin Calendar.lnk` مانده باشد: پس از
      اولین اجرای نسخه‌ی جدید، لاگ `Legacy startup shortcut removed.` را دارد و
      فایل حذف شده است؛ پس از sign-out/sign-in فقط یک نمونه اجرا می‌شود.
- [ ] یک میانبر دلخواه دیگر در همان پوشه‌ی Startup (مثلاً `OneDrive.lnk` یا
      `Shavin Calendar - Copy.lnk`) دست‌نخورده می‌ماند و لاگ
      `Legacy startup shortcut kept. Reason=not-owned` را نشان می‌دهد.
- [ ] یک `.lnk` با نام `Shavin Calendar.lnk` که به فایل دیگری اشاره می‌کند
      (مثلاً یک برنامه‌ی دیگر در پوشه‌ی `ShavinCalendar`) حذف نمی‌شود.
- [ ] پس از sign-out/sign-in، فقط یک نمونه بالا می‌آید، Dock ظاهر می‌شود و هیچ
      پنجره‌ی دوم یا خروج خودکار در لاگ نیست.

## ۱۱. امنیت — Critical

- [ ] ناوبری به URL خارجی مسدود است.
- [ ] پنجره جدید باز نمی‌شود.
- [ ] Permission (دوربین/میکروفن/موقعیت) رد می‌شود.
- [ ] Download مرورگر مسدود است.
- [ ] DevTools در Release بسته است.
- [ ] پیام پل با origin اشتباه رد می‌شود (تست دستی/لاگ).
- [ ] فایل `.ics` با محتوای HTML/جاوااسکریپت باعث اجرای اسکریپت نمی‌شود.
- [ ] متن رویداد با `<script>` به‌صورت متن نمایش داده می‌شود.

## ۱۲. دسترس‌پذیری و کیفیت — Recommended

- [ ] Tab navigation در فرم‌ها منطقی است.
- [ ] Focus ring دیده می‌شود.
- [ ] Screen reader نام دکمه‌ها/روزها را می‌خواند.
- [ ] کنتراست بالا قابل خواندن است.
- [ ] Reduced motion احترام می‌شود.
- [ ] فونت فارسی در همه اندازه‌ها خوانا است.
- [ ] بدون فلش/پرش در باز کردن Popup/Full.
- [ ] حافظه پس از چند ساعت استفاده پایدار است.

## ۱۳. عملکرد — Recommended

- [ ] شروع سرد < ۳ ثانیه.
- [ ] باز کردن Popup < ۳۰۰ms.
- [ ] تغییر ماه < ۲۰۰ms با ۵۰۰ رویداد.
- [ ] جست‌وجو با ۵۰۰۰ رویداد < ۱ ثانیه.
- [ ] ذخیره سند ۲ مگابایتی < ۱ ثانیه.
- [ ] مصرف RAM پایدار (بدون رشد مداوم).

## ۱۴. حذف و پاک‌سازی — Critical

- [ ] Uninstall از Settings → Apps کار می‌کند.
- [ ] Uninstall بی‌صدا کار می‌کند.
- [ ] Shortcutها و Startup حذف می‌شوند.
- [ ] داده به‌طور پیش‌فرض حفظ می‌شود.
- [ ] حذف صریح داده کار می‌کند.
- [ ] پوشه نصب پس از حذف باقی نمی‌ماند (مگر فایل قفل باشد).

### ۱۴-ب. سطل بازیافت (SHV-05) — دستی روی ویندوز

این موارد با Chromium یا Linux سنجیده نمی‌شوند و تا وقتی رکورد ویندوزی وجود ندارد
`NOT RUN` می‌مانند.

- [ ] یک رویداد، یک وظیفه، یک طرح معامله و یک یادداشت صندوق را حذف کنید؛ هر چهار
      مورد در «تاریخچه → سطل بازیافت» با نوع، عنوان کوتاه و تاریخ حذف دیده شوند.
- [ ] برنامه را کامل ببندید و دوباره باز کنید؛ هر چهار مورد هنوز در سطل باشند.
- [ ] «بازگردانی» را با صفحه‌کلید (Tab + Enter) اجرا کنید؛ رکورد با همان تکرار،
      استثناها، وابستگی‌ها و پیوست‌ها برگردد و فوکوس روی ردیف بعدی بماند.
- [ ] «حذف همیشگی» را لغو کنید؛ رکورد بماند. سپس تأیید کنید؛ رکورد برود.
- [ ] «خالی کردن سطل بازیافت» دو تأیید بخواهد؛ لغو دومی هیچ چیزی را حذف نکند.
- [ ] یک فایل پیوست را به دو رکورد بدهید، یکی را حذف و برای همیشه پاک کنید؛ فایل
      در `%LOCALAPPDATA%\ShavinCalendar\attachments` باقی بماند.
- [ ] آخرین رکورد ارجاع‌دهنده را هم برای همیشه پاک کنید؛ فایل واقعی از پوشهٔ
      پیوست‌ها حذف شود و هیچ فایل دیگری آسیب نبیند.
- [ ] پوشهٔ داده را فقط‌خواندنی کنید و حذف همیشگی را اجرا کنید؛ سند نوشته نشود،
      فایل‌ها حذف نشوند و پیام خطای ذخیره (SHV-03) ظاهر شود.
- [ ] پاک‌سازی ۳۰ روزه را خاموش کنید؛ رکورد قدیمی (با تغییر دستی `deletedAt` در
      فایل داده) پس از ری‌استارت بماند. روشن کنید؛ همان رکورد پاک شود و در لاگ
      فقط شمار و نوع دیده شود، نه عنوان یا محتوا.

## ۱۵. امضا و انتشار — قبل از Stable

- [ ] EXE/DLL/Setup با Authenticode امضا شده‌اند.
- [ ] Timestamp معتبر است.
- [ ] `signtool verify /pa /all` موفق است.
- [ ] SHA-256 پس از امضا دوباره محاسبه شده است.
- [ ] SmartScreen روی ماشین تمیز بررسی شده است.
- [ ] نصب روی Windows 10 و Windows 11 تأیید شده است.

---

## جمع‌بندی

| بخش | نتیجه | یادداشت |
|---|---|---|
| نصب | | |
| اجرا | | |
| UI/DPI | | |
| تقویم | | |
| داده | | |
| امنیت | | |
| حذف | | |

**امضا:** ____________________  **تاریخ:** ____________________
