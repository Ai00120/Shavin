# گزارش تست — Shavin Calendar 4.0.0-preview.1

**تاریخ:** ۲۰۲۶-۱۲-۱۳  
**محیط ساخت:** Linux x86_64 (cross-build برای Windows x64)  
**وضعیت:** آزمون‌های خودکار Linux موفق؛ آزمون‌های Windows توسط تیم ساخت اجرا نشده‌اند. کاربر نصب موفق روی Windows را گزارش کرده است، اما لاگ/شواهد آن هنوز ضمیمه نشده است.

> **این سند یک snapshot تاریخی است.** تاریخ آن ۲۰۲۶-۱۲-۱۳ است و اعداد بخش ۱ تا ۴ خروجی همان روز هستند و بازنویسی نشده‌اند. جدول خلاصه عدد ۶۹/۶۹ را نقل می‌کند در حالی که خروجی خام بخش ۳ عدد ۶۸ و خروجی خام بخش ۴ عدد ۲۱ را نشان می‌دهد؛ این تناقض تاریخی مبنای وضعیت فعلی نیست. برای شمارش فعلی به `README.md`/`README_FA.md` و CI مراجعه کنید: آخرین اجرای خودکار (run `51396768610`، ۲۰۲۶-۱۲-۲۳، commit `6d757566`) ۱۰۳۷ تست JS (۱۰۳۶ موفق، ۱ اسکیپ)، ۴۲۱ تست .NET، ۱۳۰ فایل syntax و ۵۷ سوئیت Chromium را گزارش کرد. لاگ‌های `docs/evidence/*.log` هم خروجی تاریخی‌اند، نه نتیجه‌ی جاری.

---

## ۱. خلاصه اجرایی

| حوزه | نتیجه | شاهد |
|---|---|---|
| موتور تقویم و مدل داده (JS) | **۶۹ / ۶۹ موفق** | `docs/evidence/js-tests.log` |
| Core دات‌نت (ذخیره‌سازی، اعتبارسنجی، لاگ، پل) | **۲۳ / ۲۳ موفق** | `docs/evidence/dotnet-tests.log` |
| رابط کاربری در Chromium | **موفق؛ ۱۲ اسکرین‌شات؛ ۰ خطای کنسول** | `docs/evidence/browser-integration.log` |
| پروتکل پل Native↔Web با Mock | **موفق؛ ۱۹ پیام** | `docs/evidence/host-bridge.log` |
| Publish ویندوز x64 self-contained | **موفق** | `docs/evidence/publish.log` |
| ساخت نصب‌کننده NSIS | **موفق؛ ۳۵۵ فایل؛ بدون warning** | `docs/evidence/installer-build.log` |
| ساخت Portable ZIP | **موفق** | `docs/evidence/portable-build.log` |
| اجرای WPF/WebView2 روی Windows | **تأیید تیم: انجام نشده؛ گزارش کاربر: اجرا شده** | `WINDOWS_VALIDATION_CHECKLIST_FA.md` |
| اجرای Setup/Uninstall روی Windows | **تأیید تیم: انجام نشده؛ گزارش کاربر: نصب موفق** | `WINDOWS_VALIDATION_CHECKLIST_FA.md` |

> هیچ نتیجه‌ای در این گزارش بر اساس حدس یا شبیه‌سازی موفقیت ویندوز نیست. آزمون‌های Linux واقعاً اجرا شده‌اند و خروجی خام آن‌ها نگه داشته شده است. گزارش کاربر یک شاهد میدانی است، نه جایگزین تأیید تیم یا چک‌لیست کامل ویندوز.

### ۱.۱. گزارش میدانی کاربر (بدون تأیید مستقل)

کاربر اعلام کرده است برنامه روی Windows نصب و اجرا شده است. همان گزارش سه شکاف اصلی را مشخص می‌کند:

- رفتار شناور/Dock و باز شدن Popup با Hover مطابق انتظار نیست.
- ساعت کنار آیکون بسیار ریز و ناخواناست.
- تنظیمات پیشرفته و شخصی‌سازی رنگ/فونت/اندازه کافی نیست.
- سرعت تعامل کند است.

جزئیات نسخه Windows، WebView2، DPI، مانیتور و لاگ‌ها باید در فاز بعدی جمع‌آوری شود. سند کامل تحلیل: `docs/AI_AUDIT_AND_IMPROVEMENT_BRIEF_FA.md`.

---

## ۲. محیط

| مورد | نسخه |
|---|---|
| سیستم‌عامل ساخت | Linux |
| .NET SDK | 10.0.405 |
| .NET Runtime | 10.0.16 |
| Node.js | 24.22.3 |
| Playwright | 1.56.1 |
| Chromium | نسخه همراه Playwright |
| NSIS | 3.x |
| هدف | `net10.0-windows10.0.17763.0`، `win-x64` |

---

## ۳. آزمون‌های واحد JavaScript

فرمان:

```bash
node --test tests-js/*.test.js
```

نتیجه خام:

```text
ℹ tests 68
ℹ suites 0
ℹ pass 68
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
```

پوشش موضوعی:

- `jalali.test.js`: تبدیل JDN↔جلالی، کبیسه، نوروز، بازه تاریخی، مقایسه با ICU.
- `hijri.test.js`: Umm al-Qura، fallback جدولی، adjustment، metadata، اعتبارسنجی.
- `civil.test.js`: Gregorian/JDN/ISO، روز هفته، شماره هفته، روزهای ماه.
- `timezone.test.js`: DST اروپا، gap/overlap، Lord Howe، ثبات ساعت دیواری.
- `recurrence.test.js`: RRULE، COUNT/UNTIL/BYDAY، EXDATE/RDATE، Override، سقف رخداد.
- `model.test.js`: normalize، UID تکراری، quarantine، validation، serialization، merge.
- `ics.test.js`: parse/serialize، fold، escape، VALARM/VTODO، خصیصه‌های ناشناخته.
- `storage.test.js`: schema v3، مهاجرت v2→v3، idempotency، defaultها.
- `holidays.test.js`: dataset، coverage، override، metadata، سال‌های پوشش.

---

## ۴. آزمون‌های Core دات‌نت

فرمان:

```bash
dotnet test src/ShavinCalendar.Core.Tests/ShavinCalendar.Core.Tests.csproj
```

نتیجه خام:

```text
Passed! - Failed: 0, Passed: 21, Skipped: 0, Total: 21
```

موضوعات:

- `DataFileStore`: load/save، atomic replace، backup rotation، restore، list، quarantine.
- `DataShapeValidator`: schema، اندازه، JSON نامعتبر، عمق، فیلدهای اجباری.
- `BridgeMessageValidator`: protocol، action allowlist، اندازه پیام، payload.
- `LogSanitizer` / `LogWriter`: پاک‌سازی مسیر/کاربر، چرخش لاگ، عدم ثبت محتوای تقویم.

نکته: تست `Quarantine_then_save_preserves_the_known_good_backup` به‌طور خاص سناریوی خرابی فایل اصلی و حفظ `.bak` سالم را پوشش می‌دهد.

---

## ۵. آزمون رابط در Chromium

فرمان:

```bash
python3 -m http.server 8099 --directory src/ShavinCalendar.App/Web
node tests-js/browser/integration.mjs
```

نتیجه خام:

```text
browser integration OK; screenshots: 12
console errors: []
```

اسکرین‌شات‌ها در `docs/screenshots/`:

1. `01-full-month-fa-dark.png`
2. `02-full-week-fa-dark.png`
3. `03-full-day-fa-dark.png`
4. `04-full-year-fa-dark.png`
5. `05-full-agenda-fa-dark.png`
6. `06-full-month-after-create-fa-dark.png`
7. `07-settings-fa-dark.png`
8. `08-full-month-en-dark.png`
9. `09-full-month-en-light.png`
10. `10-popup-en-light.png`
11. `11-popup-fa-dark.png`
12. `12-dock-fa-dark.png`

این اسکرین‌شات‌ها از Chromium هستند، نه از WPF/WebView2 روی Windows. برای شواهد ویندوز باید اسکرین‌شات جداگانه در چک‌لیست ثبت شود.

---

## ۶. آزمون پل Native↔Web با Mock

فرمان:

```bash
node tests-js/browser/host-bridge.mjs
```

نتیجه:

```text
host bridge integration OK; messages: 19
```

سناریوها:

- `ready` و دریافت داده اولیه از Host.
- ذخیره مهاجرت (`reason=migration`) و سپس ذخیره عادی (`change`).
- افزودن رویداد و ارسال داده کامل به Host.
- `pickFile` / `saveFile` با پاسخ `requestId`.
- `backupNow` / `listBackups` / `restoreBackup`.
- `notify` / `setStartup` / `dataPath`.
- تغییر mode و بازگشت `hostModeChanged`.
- بررسی نبود خطای کنسول.

این آزمون قرارداد پیام را تأیید می‌کند، اما پیاده‌سازی C# را فقط از طریق build و تست‌های Core تأیید می‌کند؛ اجرای واقعی WebView2 نیازمند Windows است.

---

## ۷. Build و بسته‌بندی

### Publish

```bash
dotnet publish src/ShavinCalendar.App/ShavinCalendar.App.csproj \
  -c Release -r win-x64 --self-contained true \
  -p:DebugType=None -p:DebugSymbols=false \
  -o artifacts/publish/win-x64
```

- خروجی: `ShavinCalendar.exe` با هدر `MZ`، Runtime دات‌نت، WebView2 DLLها، پوشه `Web` شامل ۲۸ فایل.
- حجم خروجی: حدود ۱۸۰ مگابایت (self-contained).
- نیاز به .NET SDK روی سیستم هدف: **ندارد**.

### نصب‌کننده

```bash
makensis installer/ShavinCalendar.nsi
```

- خروجی: `ShavinCalendar-4.0.0-preview.1-Setup.exe`.
- حجم: حدود ۵۵ مگابایت.
- فایل‌های واردشده: ۳۵۵ فایل (برنامه، Web، Runtime، docs، history، LICENSES، VERSION، bootstrapper).
- WebView2 detection با رجیستری رسمی.
- نصب per-user، بدون Admin.
- ارتقا تراکنشی: staging (`<InstallDir>.__stage`)، دو rename اتمیک، rollback و بازیابی پس از قطع ناگهانی (P8-07).
- Repair دو سطح: `Uninstall.exe /repair` (Apps & features) و `Setup.exe /repair`.
- Uninstaller با حفظ داده پیش‌فرض (hash درخت داده قبل/بعد در هارنس مقایسه می‌شود).
- تست قرارداد: `node --test tests-js/installer-contract.test.js` — ۱۵ تست، شامل کامپایل واقعی با `makensis`.
- هارنس سناریوهای ویندوز: `installer/tests/Invoke-InstallerScenarios.ps1` — **NOT RUN**.

### Portable

- `ShavinCalendar-Portable-win-x64.zip` شامل publish + docs + README.
- حجم: حدود ۷۳ مگابایت.

---

## ۸. آزمون‌های منفی و امنیتی پوشش‌داده‌شده

| سناریو | نتیجه |
|---|---|
| JSON نامعتبر | رد با خطای ساختاری |
| سند بزرگ‌تر از ۵MB | رد |
| عمق JSON بیش از حد | رد |
| UID تکراری در ورود | گزارش و راهبرد skip/replace/duplicate |
| فایل اصلی خراب + `.bak` سالم | بارگذاری `.bak`، قرنطینه فایل خراب، حفظ `.bak` |
| پیام پل با protocol اشتباه | رد |
| action خارج از allowlist | رد |
| پیام بزرگ‌تر از سقف | رد |
| ناوبری خارجی WebView2 | مسدود (کد + policy) |
| popup/download/permission | مسدود (کد) |
| متن رویداد شامل HTML | رندر به‌صورت متن (بدون innerHTML) |
| مسیر پشتیبان با traversal | محدود به پوشه داده |

موارد «مسدود» در کد و/یا تست واحد تأیید شده‌اند؛ آزمون واقعی WebView2 روی Windows انجام نشده است.

---

## ۹. آزمون‌های انجام‌نشده (شفاف)

- اجرای WPF/WebView2 روی Windows 10/11.
- اجرای Setup، ارتقا، Repair و Uninstall روی Windows.
- Snooze/Dismiss اعلان و زمان‌بند OS-level.
- Windows toast/Action Center واقعی.
- سناریوی WebView2 absent/present با Runtime واقعی.
- Tray، نوتیفیکیشن، Focus Assist، Startup واقعی.
- DPI 125/150/200 و مانیتور مختلط.
- SmartScreen و امضای Authenticode.
- آزمون بار با ۵۰۰۰ رویداد و سند ۵MB.
- مهاجرت با داده واقعی کاربر.
- آزمون چند‌کاربره/پروفایل ویندوز.
- آزمون دسترس‌پذیری با NVDA/Narrator.

این موارد در `WINDOWS_VALIDATION_CHECKLIST_FA.md` با گام‌های دقیق آمده‌اند.

---

## ۱۰. تصمیم انتشار

- **برچسب:** `4.0.0-preview.1` (Developer Preview / RC).
- **Stable نیست.** دلیل: تأیید کامل Windows توسط تیم، شواهد DPI/چندمانیتور/Installer و امضای دیجیتال انجام نشده است. نصب موفق گزارش‌شده توسط کاربر، فقط یک شاهد میدانی است.
- خروجی‌های Setup و Portable واقعی‌اند و SHA-256 دارند، اما «نصب‌شده و تست‌شده روی Windows» ادعا نمی‌شود.
- برای ارتقا به Stable، همه موارد Critical چک‌لیست ویندوز باید تأیید و مستند شوند.

---

## ۱۱. بازتولید

```bash
# تست‌ها
bash scripts/test-all.sh

# ساخت ویندوز (cross-build)
bash scripts/build-windows.sh

# بسته اصلی
python3 scripts/make_release.py
python3 scripts/make_manifest.py
```

لاگ‌های خام در `docs/evidence/` و اسکرین‌شات‌ها در `docs/screenshots/` هستند.
