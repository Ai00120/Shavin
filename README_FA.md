# تقویم شاوین ۴.۱۲ — بسته پیش‌نمایش انتشار

**نسخه:** `4.12.0-preview.1`  
**وضعیت:** Developer Preview — **امضاشده نیست**  
**پلتفرم:** Windows 10 نسخه ۱۸۰۹ یا جدیدتر (x64)  
**تاریخ به‌روزرسانی نسخه:** ۲۰۲۶-۱۲-۲۶

---

> **توجه:** نسخه 4.12.0-preview.1 فعلاً فقط در فراداده و سورس ثبت شده است. بسته‌های اجرایی و نصب‌کننده 4.12 هنوز بازسازی نشده‌اند؛ فایل‌های باینری قبلی نسخه 4.0 را نباید با نام نسخه 4.12 توزیع کرد.

## ۱. این بسته چیست؟

تقویم شاوین یک تقویم رومیزی حرفه‌ای برای Windows است که تقویم‌های هجری شمسی (جلالی)، هجری قمری و میلادی را کنار هم نمایش می‌دهد. رابط کاربری با WPF + WebView2 و موتور تقویم با JavaScript نوشته شده است. داده‌ها فقط روی رایانه کاربر و در پوشه `%LOCALAPPDATA%\ShavinCalendar` ذخیره می‌شوند و هیچ درخواست شبکه‌ای برای تقویم، رویدادها یا یادداشت‌ها وجود ندارد.

این بسته شامل سورس کامل، خروجی self-contained ویندوز، نصب‌کننده NSIS، نسخه Portable، مستندات فارسی و گزارش تست است. **تأیید مستقل برنامه و نصب‌کننده توسط تیم ساخت روی Windows انجام نشده است**؛ با این حال کاربر نصب موفق و اجرای برنامه را گزارش کرده است. جزئیات صادقانه در بخش ۸، `TEST_REPORT_FA.md` و `AI_AUDIT_AND_IMPROVEMENT_BRIEF_FA.md` آمده است.

---

## ۲. فهرست بسته

| مسیر | توضیح |
|---|---|
| `Setup/ShavinCalendar-4.12.0-preview.1-Setup.exe` | نصب‌کننده تک‌فایلی NSIS (بدون نیاز به .NET SDK) |
| `Portable/ShavinCalendar-Portable-win-x64.zip` | نسخه Portable؛ استخراج و اجرای مستقیم |
| `Source/` | سورس کامل (WPF، Core، وب، تست‌ها، installer) |
| `Tests/` | آزمون‌ها، fixture مرجع و راهنمای اجرا |
| `LICENSES/` | مجوز فونت و اعلان‌های شخص ثالث |
| `Installer/` | یادداشت نصب‌کننده و ارجاع به سورس NSIS |
| `VERSION.txt` | نسخه، وضعیت و محدودیت‌های ساخت |
| `docs/` | مستندات فارسی، گزارش تست، چک‌لیست ویندوز، یادداشت انتشار |
| `docs/history/` | مستندات و یادداشت‌های نسخه‌های ۳.۰.۲ و ۳.۱.۰ (حفظ سابقه) |
| `handoff/` | بسته تحویل اولیه و MASTER_PROMPT دست‌نخورده |
| `SHA256SUMS.txt` | اثر انگشت SHA-256 همه فایل‌های بسته |
| `RELEASE_MANIFEST.json` | فهرست ماشین‌خوان نسخه و فایل‌ها |

---

## ۳. پیش‌نیازها

- Windows 10 1809+ یا Windows 11، معماری x64.
- Microsoft Edge WebView2 Evergreen Runtime. ویندوزهای جدید معمولاً آن را دارند.
- حداقل ۲۵۰ مگابایت فضای آزاد (نسخه self-contained شامل .NET Runtime است).
- نصب‌کننده به **.NET SDK، Visual Studio، Node.js یا ابزار توسعه نیاز ندارد**.

نصب‌کننده وجود WebView2 را از طریق رجیستری رسمی Microsoft Edge Update بررسی می‌کند. اگر Runtime نصب نباشد، نصب‌کننده بوت‌استرپ رسمی Microsoft را اجرا می‌کند؛ این مرحله به اینترنت نیاز دارد. برای نصب کاملاً آفلاین، فایل Standalone Runtime را از سایت رسمی مایکروسافت تهیه و قبل از Setup نصب کنید.

---

## ۴. نصب

1. فایل `Setup/ShavinCalendar-4.12.0-preview.1-Setup.exe` را اجرا کنید.
2. در صورت هشدار SmartScreen، چون فایل **امضای دیجیتال ندارد**، «More info → Run anyway» را انتخاب کنید. برای انتشار عمومی باید فایل با Authenticode امضا شود (روش در `SIGNING_FA.md`).
3. مسیر نصب پیش‌فرض: `%LOCALAPPDATA%\Programs\ShavinCalendar` (بدون نیاز به دسترسی Administrator).
4. می‌توانید «Start with Windows» را انتخاب یا بعداً از تنظیمات برنامه فعال کنید.
5. پس از نصب، برنامه در System Tray و Start Menu در دسترس است.

### ارتقا

نصب‌کننده از مسیر نصب ثبت‌شده استفاده می‌کند، فرآیند در حال اجرا را با `--quit` می‌بندد و در صورت نیاز fallback می‌زند؛ سپس فایل‌ها را جایگزین می‌کند. Repair/Rollback خودکار ندارد و اجرای مجدد Setup repair دستی است. داده کاربر در `%LOCALAPPDATA%\ShavinCalendar` دست‌نخورده می‌ماند. قبل از ارتقا یک نسخه پشتیبان تهیه کنید (تنظیمات → پشتیبان‌گیری).

### حذف

از Start Menu → Uninstall Shavin Calendar یا Settings → Apps. حذف‌کننده به‌طور پیش‌فرض **داده کاربر را نگه می‌دارد** و فقط در صورت تأیید صریح، پوشه داده را پاک می‌کند.

---

## ۵. نسخه Portable

فایل `Portable/ShavinCalendar-Portable-win-x64.zip` را در یک پوشه قابل نوشتن استخراج کنید و `ShavinCalendar.exe` را اجرا کنید. این نسخه نیازی به نصب ندارد، اما:

- همچنان به WebView2 Runtime نیاز دارد.
- داده‌ها برای جلوگیری از گم شدن با استخراج مجدد ZIP، در `%LOCALAPPDATA%\ShavinCalendar` ذخیره می‌شوند (نه کنار EXE).
- برای انتقال داده به رایانه دیگر، از «خروجی داده» یا پشتیبان JSON استفاده کنید.

---

## ۶. امکانات

- سه تقویم جلالی، هجری قمری (Umm al-Qura + محاسبه جدولی با تنظیم ±۲ روز) و میلادی.
- نمای ماه، هفته، روز، سال و فهرست رویدادها؛ نمای سریع Popup و Dock شناور.
- رویدادهای تمام‌روز و چندروزه، وظایف، یادداشت روزانه، جست‌وجو و فیلتر.
- تکرار روزانه/هفتگی/ماهانه/سالانه با `COUNT`، `UNTIL`، `BYDAY`، استثناها و ویرایش یک رخداد یا کل مجموعه.
- منطقه زمانی IANA، تشخیص تغییر ساعت تابستانی، گزارش زمان نامعتبر/مبهم.
- ورود و خروجی `.ics` (زیرمجموعه امن iCalendar)، پشتیبان JSON، بازیابی نسخه پشتیبان.
- تعطیلات ایران با منبع، نسخه و سال‌های پوشش؛ این داده **غیررسمی** است و مجوز بازتوزیع آن باید پیش از انتشار بررسی شود. مناسبت‌های بین‌المللی جدا هستند.
- رابط فارسی/انگلیسی، RTL/LTR، تم تاریک/روشن/کنتراست بالا، ارقام فارسی/لاتین.
- یادآورها با نوتیفیکیشن Tray، اجرای خودکار هنگام ورود، تک‌نمونه‌ای، بازیابی پس از خطا.
- ذخیره اتمیک، نسخه پشتیبان چرخشی، قرنطینه فایل خراب، سقف ۵ مگابایت.

---

## ۷. داده، پشتیبان و حریم خصوصی

| مورد | مسیر |
|---|---|
| داده اصلی | `%LOCALAPPDATA%\ShavinCalendar\ShavinCalendar.data.json` |
| پشتیبان چرخشی | `%LOCALAPPDATA%\ShavinCalendar\ShavinCalendar.data.json.bak` |
| پشتیبان‌های زمان‌دار | `%LOCALAPPDATA%\ShavinCalendar\ShavinCalendar.data.json.*.bak` |
| گزارش برنامه | `%LOCALAPPDATA%\ShavinCalendar\ShavinCalendar.log` |
| گزارش نصب | `%LOCALAPPDATA%\ShavinCalendar\install.log` |
| داده WebView2 | `%LOCALAPPDATA%\ShavinCalendar\WebView2` |

- هیچ داده‌ای به سرور ارسال نمی‌شود. CSP رابط وب اتصال شبکه را به همان origin محلی محدود می‌کند.
- گزارش تشخیصی فقط نسخه، سیستم‌عامل، مسیر داده و لاگ پاک‌سازی‌شده را دارد؛ عنوان رویداد، یادداشت و محتوای تقویم در آن نیست.
- برای پشتیبان‌گیری دستی: تنظیمات → «پشتیبان‌گیری اکنون» یا «خروجی داده».
- برای بازیابی: تنظیمات → انتخاب فایل پشتیبان → «بازیابی». قبل از بازیابی یک نسخه ایمنی خودکار ساخته می‌شود.

---

## ۸. وضعیت ساخت و تست (صادقانه)

| مورد | نتیجه | شاهد |
|---|---|---|
| تست واحد موتور تقویم (JavaScript) | **۱۰۵۷ تست: ۱۰۵۶ موفق، ۱ اسکیپ، ۰ ناموفق** | `node --test tests-js/*.test.js`؛ CI run `51604692581` |
| تست واحد Core دات‌نت | **۴۳۴ / ۴۳۴ موفق** | `dotnet test src/ShavinCalendar.Core.Tests/ShavinCalendar.Core.Tests.csproj`؛ CI run `51604692581` |
| سوئیت‌های رابط در Chromium (Playwright) | **۵۸ / ۵۸ سوئیت موفق؛ ۰ ناموفق** | `node scripts/run-browser-suites.mjs`؛ CI run `51604692581` و `docs/screenshots/` |
| بررسی سینتکس JavaScript | **۱۳۳ فایل، موفق** | `npm run check`؛ CI run `51604692581` |
| تست پروتکل پل JS↔Host با Mock | **موفق (در مجموعه‌ی Chromium)** | `tests-js/browser/host-bridge.mjs` |
| Build و Publish ویندوز x64 self-contained | **موفق (cross-compile)** | `docs/evidence/publish.log` |
| ساخت نصب‌کننده NSIS | **موفق (cross-build)** | `docs/evidence/installer-build.log` |
| اجرای واقعی WPF/WebView2 روی Windows | **تأیید تیم: انجام نشده؛ گزارش کاربر: اجرا شده** | نیازمند `WINDOWS_VALIDATION_CHECKLIST_FA.md` |
| اجرای واقعی Setup/Uninstall روی Windows | **تأیید تیم: انجام نشده؛ گزارش کاربر: نصب موفق** | نیازمند چک‌لیست ویندوز |
| امضای Authenticode | **انجام نشده؛ گواهی موجود نیست** | `SIGNING_FA.md` |

> اعداد بالا از آخرین اجرای کامل پیش از commitهای مستندات، CI run [`51610324962`](https://github.com/Ai00120/Shavin/actions/runs/51610324962) روی head `4bee065` (PR #75، ۲۰۲۶-۱۲-۲۴) هستند. job `build` روی `windows-latest` و job `browser` روی `ubuntu-24.04` اجرا شد. شمارش تست با افزودن تست تغییر می‌کند؛ CI مرجع است. لاگ‌های `docs/evidence/*.log` خروجی تاریخی ۲۰۲۶-۱۲-۱۳ هستند و شمارش فعلی نیستند. job `build` فایل‌های `artifacts/dotnet-tests/dotnet-tests.trx` و `artifacts/ci/windows-environment.txt` را به‌عنوان `pr-windows-test-evidence` آپلود می‌کند و خلاصه‌ی `Validation scope` می‌نویسد. موفقیت این مجموعه‌ها اجرای واقعی WPF/WebView2 یا نصب‌کننده روی Windows را تأیید نمی‌کند؛ nightly با dispatch روی همین branch (run [`51608188714`](https://github.com/Ai00120/Shavin/actions/runs/51608188714)) فقط NSIS 3.13 را روی Windows **کامپایل** کرد (JS ۱۰۵۷/۱۰۵۷، ۰ skip) و اجرای Setup/Upgrade/Repair/Uninstall و امضا همچنان NOT RUN است (`WINDOWS_VALIDATION_CHECKLIST_FA.md` بخش ۰-الف).

> نتیجه: این بسته یک **پیش‌نمایش قابل نصب و قابل بررسی** است، نه یک انتشار Stable. نصب موفق گزارش‌شده توسط کاربر، شاهد میدانی ارزشمندی است اما جایگزین تأیید کامل تیم روی Windows نمی‌شود. خروجی EXE و Setup واقعی ساخته شده‌اند و فایل‌هایشان با SHA-256 قابل بررسی است، اما اجرای آن‌ها باید روی یک ماشین/CI ویندوزی طبق چک‌لیست انجام شود.

---

## ۹. عیب‌یابی سریع

| نشانه | راه‌حل |
|---|---|
| پنجره سفید یا خطای WebView2 | Runtime را نصب کنید؛ سپس تنظیمات → «تشخیص» را اجرا و لاگ را بررسی کنید. |
| برنامه اجرا نمی‌شود | `%LOCALAPPDATA%\ShavinCalendar\ShavinCalendar.log` را ببینید. |
| داده بارگذاری نشد | برنامه خودکار `.bak` را بارگذاری می‌کند و فایل خراب را قرنطینه می‌کند؛ پیام هشدار را جدی بگیرید. |
| یادآور نمایش داده نمی‌شود | در تنظیمات، «یادآورها» و «نوتیفیکیشن» را فعال کنید؛ در Windows Focus Assist را بررسی کنید. |
| فونت فارسی درست نیست | فونت‌های Estedad و Vazirmatn همراه بسته‌اند؛ نصب دستی لازم نیست. |
| نصب‌کننده توسط SmartScreen مسدود شد | فایل امضا نشده است؛ برای انتشار عمومی امضا لازم است. |

برای گزارش خطا، از تنظیمات → «تشخیص» فایل پشتیبانی بگیرید. این فایل محتوای تقویم را شامل نمی‌شود.

---

## ۱۰. بررسی SHA-256

در PowerShell:

```powershell
Get-FileHash .\Setup\ShavinCalendar-4.12.0-preview.1-Setup.exe -Algorithm SHA256
Get-FileHash .\Portable\ShavinCalendar-Portable-win-x64.zip -Algorithm SHA256
```

مقادیر را با `SHA256SUMS.txt` مقایسه کنید. اگر mismatch بود، بسته را از منبع دیگری تهیه کنید.

---

## ۱۱. مستندات

- `INSTALL_FA.md` — نصب، ارتقا، حذف، Portable
- `USER_GUIDE_FA.md` — راهنمای کامل کاربر
- `DATA_AND_BACKUP_FA.md` — داده، مهاجرت، پشتیبان، بازیابی
- `ARCHITECTURE_FA.md` — معماری و تصمیم‌ها
- `PRIVACY_FA.md` — حریم خصوصی و امنیت
- `THREAT_MODEL_FA.md` — مدل تهدید، سطح حمله، کنترل‌ها و ریسک‌های باقی‌مانده
- `TEST_REPORT_FA.md` — گزارش تست با شواهد
- `WINDOWS_VALIDATION_CHECKLIST_FA.md` — چک‌لیست اجرای ویندوز
- `RELEASE_QA_GATES_FA.md` — دروازه‌های انتشار، بسته‌ی شواهد و وضعیت Preview/RC/Stable
- `AI_AUDIT_AND_IMPROVEMENT_BRIEF_FA.md` — سند انتقال به AI برای ممیزی و بهبود UX/عملکرد
- `KNOWN_LIMITATIONS_FA.md` — محدودیت‌های شناخته‌شده
- `RELEASE_NOTES_FA.md` — یادداشت انتشار
- `CHANGELOG_FA.md` — تاریخچه تغییرات
- `DEVELOPER_GUIDE_FA.md` — ساخت و توسعه
- `SIGNING_FA.md` — روش امضای Authenticode
- `THIRD_PARTY_NOTICES_FA.md` — مجوزها
- `history/` — یادداشت‌های نسخه‌های قبلی

---

## ۱۲. مجوز

کد پروژه متعلق به پروژه Shavin Calendar است. فونت‌های Estedad و Vazirmatn تحت SIL Open Font License 1.1 همراه بسته‌اند (`Web/assets/OFL-Estedad.txt` و `Web/assets/OFL-Vazirmatn.txt`). Microsoft Edge WebView2 و بوت‌استرپ آن تابع شرایط مایکروسافت هستند. فهرست کامل در `THIRD_PARTY_NOTICES_FA.md`.
