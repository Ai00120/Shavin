# راهنمای توسعه‌دهنده — Shavin Calendar 4.0

---

## ۱. پیش‌نیازهای توسعه

- .NET SDK 10.0.4xx (نسخه تست‌شده: 10.0.405).
- Node.js 20+ (نسخه تست‌شده: 24.22.3).
- NSIS 3.x برای ساخت نصب‌کننده.
- Windows 10/11 برای اجرای واقعی WPF/WebView2.
- (اختیاری) Playwright Chromium برای تست رابط.

---

## ۲. ساختار مخزن

```
src/
  ShavinCalendar.App/          WPF host + Web UI
    Web/
      index.html, style.css
      js/core/                 موتور تقویم و داده
      js/ui/                   رابط
      data/holidays/           datasetها
      assets/                  فونت/آیکن/مجوز
    App.xaml(.cs)
    MainWindow.xaml(.cs)
    WindowEffects.cs
    StartupRegistration.cs
    DiagnosticsService.cs
  ShavinCalendar.Core/         کتابخانه cross-platform
  ShavinCalendar.Core.Tests/   xUnit
tests-js/                      تست واحد JS
tests-js/browser/              تست Playwright
installer/                     NSIS + bootstrapper
docs/                          مستندات فارسی
scripts/                       اسکریپت‌های build/test/release
```

---

## ۳. اجرای تست‌ها

```bash
# همه تست‌های JS
node --test tests-js/*.test.js

# Core دات‌نت
dotnet test src/ShavinCalendar.Core.Tests

# رابط (نیازمند سرور محلی)
python3 -m http.server 8099 --directory src/ShavinCalendar.App/Web &
node tests-js/browser/integration.mjs
node tests-js/browser/host-bridge.mjs
```

یا:

```bash
./scripts/test-all.sh
```

---

## ۴. Build

```bash
dotnet build src/ShavinCalendar.App -p:EnableWindowsTargeting=true
```

### Publish ویندوز x64 (self-contained)

```bash
dotnet publish src/ShavinCalendar.App \
  -c Release -r win-x64 --self-contained true \
  -p:DebugType=None -p:DebugSymbols=false \
  -o artifacts/publish/win-x64
```

خروجی شامل `ShavinCalendar.exe`، Runtime دات‌نت، WebView2 SDK DLLها و پوشه `Web` است.

### نصب‌کننده

```bash
makensis installer/ShavinCalendar.nsi
```

- تست قرارداد نصب‌کننده (Linux): `node --test tests-js/installer-contract.test.js` — اگر `makensis` نصب باشد کامپایل واقعی هم انجام می‌شود.
- سناریوهای ویندوز (VM تمیز، کاربر استاندارد): `installer/tests/Invoke-InstallerScenarios.ps1`.
- قرارداد کامل: `docs/INSTALLER_LIFECYCLE_FA.md`.

خروجی: `artifacts/installer/ShavinCalendar-4.12.0-preview.1-Setup.exe`.

### نسخه محصول (SHV-12)

`VERSION.txt` تنها منبع authoritative نسخه محصول است. نسخه‌ی runtime جاوااسکریپت،
fallback استاتیک `index.html`، ویژگی‌های MSBuild، include نصب‌کننده NSIS،
`package.json`/`package-lock.json`، SBOM و manifest انتشار از آن ساخته می‌شوند.

```bash
npm run version:sync    # نسخه را از VERSION.txt در همه فایل‌های مشتق بنویس
npm run version:check   # فقط بررسی انحراف (در test-all.sh و تست قرارداد اجرا می‌شود)
```

`scripts/generate-version.mjs` فایل‌های `Directory.Build.props`،
`installer/version.nsh` و `Web/js/core/version.generated.js` را می‌سازد؛
`scripts/product_version.py` همان مقدار را برای اسکریپت‌های بسته‌بندی می‌خواند.
`npm run version:sync` روی Linux/Node کار می‌کند و `dotnet`/`makensis` لازم ندارد.
`SCHEMA_VERSION` (نسخه قرارداد داده) مستقل از نسخه محصول است و این جریان آن را
تغییر نمی‌دهد.

---

## ۵. قواعد کدنویسی

- JavaScript: ES modules، بدون `innerHTML` برای محتوای کاربر، بدون `eval`، بدون inline script.
- C#: nullable enabled، بدون warning در build هدف.
- هر تغییر در قرارداد داده باید `schemaVersion` و تست مهاجرت داشته باشد.
- هر تغییر در پل باید در `BridgeMessageValidator.AllowedActions` و تست‌های پل منعکس شود.
- متن فارسی/انگلیسی باید در `i18n.js` هر دو زبان داشته باشد.
- تاریخ‌ها هرگز با `new Date(string)` محلی parse نشوند؛ از helperهای `civil.js` استفاده شود.
- فایل‌های کاربر با `textContent`/`setAttribute` رندر شوند.

---

## ۶. افزودن قابلیت

1. تست بنویسید (JS unit یا xUnit).
2. مدل/موتور را در `js/core` تغییر دهید.
3. UI را در `js/ui` وصل کنید.
4. اگر پیام Host لازم است، allowlist و validator را به‌روزرسانی کنید.
5. مستندات فارسی را به‌روزرسانی کنید.
6. `scripts/test-all.sh` و در صورت امکان چک‌لیست ویندوز را اجرا کنید.

---

## ۷. نسخه‌گذاری و انتشار

1. نسخه را در `src/ShavinCalendar.App/ShavinCalendar.App.csproj`، `installer/ShavinCalendar.nsi`، `docs/README_FA.md` و `docs/RELEASE_NOTES_FA.md` هم‌زمان تغییر دهید.
2. `CHANGELOG_FA.md` را به‌روزرسانی کنید.
3. تست‌ها را اجرا کنید.
4. publish و installer بسازید.
5. `scripts/make-release.sh` را اجرا کنید تا Portable ZIP، SHA256SUMS و RELEASE_MANIFEST ساخته شوند.
6. روی Windows چک‌لیست را اجرا کنید.
7. در صورت وجود گواهی، امضا کنید.
8. بسته را منتشر کنید.

---

## ۸. عیب‌یابی توسعه

| مشکل | راه‌حل |
|---|---|
| `dotnet` پیدا نمی‌شود | `export PATH=/workspace/dotnet:$PATH` یا نصب SDK |
| build روی Linux خطای Windows targeting | `-p:EnableWindowsTargeting=true` |
| Playwright مرورگر ندارد | `npx playwright install chromium` |
| تست JS به‌خاطر فونت/مرورگر fail می‌شود | تست‌های unit به DOM وابسته نیستند؛ فقط browser tests به Chromium نیاز دارند |
| WebView2 روی Windows سفید است | Runtime را نصب و `ShavinCalendar.log` را بررسی کنید |
| نصب‌کننده WebView2 را پیدا نمی‌کند | کلید رجیستری GUID را بررسی کنید؛ نسخه Runtime را دستی نصب کنید |

---

## ۹. CI ویندوز

سه workflow مستقل:

| Tier | فایل | تریگر | کار |
|---|---|---|---|
| A — اعتبارسنجی PR | `.github/workflows/pr-validation.yml` | `pull_request` | job `build` روی `windows-latest`: restore یک‌بار، build با `--no-restore`، تست .NET با `--no-restore`، تست واحد JS، بررسی syntax JS؛ job `browser` روی `ubuntu-24.04`: سوئیت‌های Chromium |
| B — پس از merge | — | `push` به `main` | هیچ اجرای دوباره‌ای ندارد؛ پوشش کامل به Tier C سپرده شده است |
| C — شبانه/انتشار | `.github/workflows/nightly-validation.yml`، `.github/workflows/release-windows.yml` | `schedule`، `workflow_dispatch`، تگ `v*` | npm ci، Playwright Chromium، همه‌ی سوئیت‌های Chromium (`node scripts/run-browser-suites.mjs`، شامل browser/host-bridge/handshake)، publish، NSIS، installer، Portable ZIP، manifest، artifacts |

- نام job در Tier A همان `build` است تا status check اجباری branch protection بدون تغییر بماند.
- در Tier A، job `browser` فقط Chromium را نصب می‌کند؛ publish، NSIS و ساخت installer/ZIP فقط در Tier C اجرا می‌شود.
- Tier C برای انتشار، همان مجموعه Tier C شبانه را به‌صورت `workflow_call` اجرا می‌کند و سپس بسته‌بندی می‌کند.

این workflowها روی GitHub Actions اجرا می‌شوند: آخرین اجرای PR (run `51396768610`، ۲۰۲۶-۱۲-۲۳، commit `6d757566`) job `build` را روی `windows-latest` و job `browser` را روی `ubuntu-24.04` سبز گذراند. در محیط محلی Linux فقط Tier A (restore/build/test/JS) اجرا شده است. هیچ‌کدام از این اجراها WPF/WebView2، Tray، Startup یا نصب‌کننده را اجرا نمی‌کند؛ آن تأیید به `WINDOWS_VALIDATION_CHECKLIST_FA.md` روی Windows واقعی نیاز دارد.
