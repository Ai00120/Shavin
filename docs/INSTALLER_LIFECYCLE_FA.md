# چرخه نصب، ارتقا، Repair و Rollback — Shavin Calendar 4.12

شناسه کار: **P8-07 / REL-01** (ریسک R-17)
نسخه: `4.12.0-preview.1` — پیش‌نمایش بدون امضای دیجیتال (ADR-012)
سورس: `installer/ShavinCalendar.nsi` (NSIS 3.x، per-user، بدون elevation)
تست خودکار: `tests-js/installer-contract.test.js`
هارنس ویندوز: `installer/tests/Invoke-InstallerScenarios.ps1`

---

## ۰. وضعیت شاهد: کامپایل ≠ اجرا

کامپایل موفق NSIS فقط می‌گوید اسکریپت معتبر است و فایل Setup ساخته می‌شود. هیچ‌کدام
از رفتارهای نصب تازه، ارتقا، repair، rollback یا حذف را تأیید نمی‌کند.

| شناسه | بررسی | روش | محیط | محل شاهد | نتیجه |
|---|---|---|---|---|---|
| `INSTALLER-COMPILED` | کامپایل اسکریپت NSIS | `makensis installer/ShavinCalendar.nsi` | Linux cross-build | `docs/evidence/installer-build.log` | PASS (تاریخی؛ فقط کامپایل) |
| `INSTALLER-COMPILED-WINDOWS` | همان کامپایل روی Windows | `node --test tests-js/installer-contract.test.js` با `makensis` | GitHub Actions `windows-latest`، nightly (`workflow_dispatch` روی branch) | [run 51608188714](https://github.com/Ai00120/Shavin/actions/runs/51608188714)، artifact `full-validation-windows-evidence` | PASS (NSIS 3.13، ۰ warning؛ فقط کامپایل) |
| `INSTALLER-EXECUTED` | اجرای واقعی Setup | `installer/tests/Invoke-InstallerScenarios.ps1` | Windows 10/11 x64، VM تمیز | `docs/evidence/windows/` | NOT RUN |
| `UPGRADE-TESTED` | ارتقا و حفظ داده | همان هارنس | Windows 10/11 x64، VM تمیز | `docs/evidence/windows/` | NOT RUN |
| `REPAIR-TESTED` | Repair از Apps & features و `/repair` | همان هارنس | Windows 10/11 x64، VM تمیز | `docs/evidence/windows/` | NOT RUN |
| `UNINSTALL-TESTED` | حذف، حفظ داده و نصب مجدد | همان هارنس | Windows 10/11 x64، VM تمیز | `docs/evidence/windows/` | NOT RUN |

`node --test tests-js/installer-contract.test.js` روی میزبان بدون `makensis` تست
کامپایل را skip می‌کند. `nightly-validation` عمداً NSIS را نصب می‌کند و اگر
`makensis` روی `PATH` نباشد job را fail می‌کند تا این بررسی بی‌صدا skip نشود.
خروجی آن artifact است، نه رکورد `docs/evidence/windows/`؛ بنابراین
`INSTALLER-EXECUTED` را پاس نمی‌کند. اجرای تأییدشده:
[run 51608188714](https://github.com/Ai00120/Shavin/actions/runs/51608188714)
(JS ۱۰۵۷/۱۰۵۷، ۰ skip، `makensis=v3.13`).

---

## ۱. قرارداد

نصب‌کننده یک **تراکنش فایل** است، نه یک کپی ساده:

| مورد | مقدار |
|---|---|
| پوشه نصب | `%LOCALAPPDATA%\Programs\ShavinCalendar` (قابل تغییر با `/D=`) |
| پوشه staging | `<InstallDir>.__stage` (هم‌والیوم نصب) |
| پوشه نسخه قبلی | `<InstallDir>.__previous` |
| داده کاربر | `%LOCALAPPDATA%\ShavinCalendar` — **بیرون** از پوشه نصب |
| پشتیبان‌ها | `%LOCALAPPDATA%\ShavinCalendar\Backups` — **بیرون** از پوشه نصب |
| لاگ نصب | `<InstallDir>\install.log` |
| Start Menu | `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Shavin Calendar` |
| Desktop shortcut | **ساخته نمی‌شود** (فقط پاک‌سازی shortcutهای نسخه‌های قدیمی) |
| رجیستری | `HKCU\Software\ShavinCalendar` و `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\ShavinCalendar` |

قواعد ثابت:

1. هیچ مسیری در نصب، ارتقا یا repair داخل `%LOCALAPPDATA%\ShavinCalendar` نمی‌نویسد؛ فقط حذف صریح کاربر (با تأیید) آن را پاک می‌کند.
2. نصب، ارتقا و repair هرگز نسخه‌ی نصب‌شده را قبل از آماده‌شدن نسخه‌ی جدید حذف نمی‌کنند.
3. uninstall به‌طور پیش‌فرض داده را حفظ می‌کند (hash داده قبل و بعد برابر می‌ماند).
4. نصب per-user است؛ Administrator لازم نیست و مسیر از `%LOCALAPPDATA%` ساخته می‌شود، پس مسیر غیرانگلیسی و نام کاربری فارسی/فضادار مشکلی ندارد.
5. اگر پوشه نصب برابر پوشه داده یا یکی از والدهای آن باشد، نصب و حذف **رد** می‌شوند.

---

## ۲. تراکنش نصب/ارتقا

هر ارتقا همان مسیر نصب تازه را طی می‌کند (نسخه‌ی قبلی از رجیستری خوانده می‌شود و در لاگ ثبت می‌گردد):

| # | مرحله | عملیات | اگر شکست بخورد |
|---|---|---|---|
| ۱ | توقف امن | `ShavinCalendar.exe --quit` (flush ذخیره‌ی معوق)، انتظار تا ۱۰ ثانیه، سپس `taskkill /IM ... /F` به‌عنوان آخرین راه | ادامه می‌یابد؛ نتیجه در لاگ (`Running instance: graceful/forced/not-running`) |
| ۲ | staging | استخراج نسخه جدید در `<InstallDir>.__stage` | خروج با کد ۴؛ نسخه نصب‌شده دست‌نخورده |
| ۳ | بررسی staging | وجود `ShavinCalendar.exe` و `Uninstall.exe` در staging | خروج با کد ۵؛ staging حذف می‌شود |
| ۴ | کنارگذاشتن نسخه فعلی | `Rename <InstallDir> <InstallDir>.__previous` (یک rename اتمیک) | خروج با کد ۶؛ نسخه نصب‌شده دست‌نخورده |
| ۵ | انتشار نسخه جدید | `Rename <InstallDir>.__stage <InstallDir>` | rollback: نسخه قبلی برمی‌گردد؛ خروج با کد ۷ |
| ۶ | ثبت | Start Menu، رجیستری Uninstall، `InstallDir`/`Version`، سپس بررسی وجود EXE | rollback + بازگرداندن `Version` قبلی؛ خروج با کد ۸ یا ۹ |
| ۷ | commit | حذف `<InstallDir>.__previous` | — |

نکته‌های اجرایی:

- staging و نسخه قبلی **هم‌والیوم** پوشه نصب‌اند، پس هر مرحله یک rename است و کپی نیمه‌کاره نداریم.
- قبل از هر حذف، مسیر کاری فرایند از درخت نصب بیرون برده می‌شود (`SetOutPath "$TEMP"`) تا rename/RMDir به قفل پوشه برنخورد.
- `Uninstall.exe` داخل staging ساخته می‌شود ولی `$INSTDIR` نهایی را ثبت می‌کند، پس بعد از swap معتبر است.
- ارتقا و repair وضعیت «Start with Windows» را تغییر نمی‌دهند: اگر کاربر آن را در تنظیمات خاموش کرده باشد، بخش Startup در نصب‌کننده از پیش انتخاب نشده است.
- نصب‌کننده هیچ میانبری در پوشه‌ی `Startup` نمی‌سازد؛ تنها مکانیزم، همان مقدار HKCU Run است. میانبر `Startup\Shavin Calendar.lnk` که نسخه‌های پیش‌نمایش قدیمی ساخته‌اند، فقط توسط برنامه و تنها وقتی مقصدش با `WScript.Shell` تأیید شود حذف می‌شود (`docs/SINGLE_INSTANCE_FA.md`، SHV-01).

### کدهای خروج

| کد | معنا |
|---|---|
| ۰ | موفق |
| ۲ | WebView2 Runtime موجود نیست یا نصب آن کامل نشد |
| ۳ | پوشه نصب نامعتبر (پوشه داده، root درایو، مسیر خالی) |
| ۴ | ساخت staging ممکن نشد |
| ۵ | فایل‌های staging کامل نیستند |
| ۶ | نسخه نصب‌شده کنار گذاشته نشد (فایل در حال استفاده) |
| ۷ | نسخه جدید مستقر نشد؛ نسخه قبلی برگشت |
| ۸ | ثبت رجیستری/shortcut شکست خورد؛ rollback انجام شد |
| ۹ | بررسی فایل‌های نصب‌شده شکست خورد؛ rollback انجام شد |
| ۱۰ | uninstall رد شد: پوشه نصب نامعتبر |
| ۱۱ | repair فایل اجرایی را پیدا نکرد |
| ۱۲ | حذف فایل‌های برنامه ممکن نشد (فایل در حال استفاده) |

کدهای غیرصفر با `SetErrorLevel` تنظیم می‌شوند، بنابراین نصب بی‌صدا (`/S`) هم شکست را به اسکریپت فراخوان گزارش می‌کند.

### محتوای مستندات نصب‌شده (SHV-13)

نصب‌کننده دیگر کل پوشه `docs/` مخزن را بازگشتی کپی نمی‌کند. یک allowlist صریح در
`installer/ShavinCalendar.nsi` فقط مستندات کاربر نهایی را در `$INSTDIR\docs`
می‌گذارد:

| فایل | کاربرد |
|---|---|
| `README_FA.md` | معرفی بسته و مسیر شروع (مقصد «Open the Persian README» در صفحه پایان نصب) |
| `INSTALL_FA.md` | راهنمای نصب و مسیرهای برنامه |
| `INSTALLATION_TROUBLESHOOTING_FA.md` | رفع اشکال نصب و WebView2 |
| `USER_GUIDE_FA.md` | راهنمای کاربر |
| `PRIVACY_FA.md` | اعلان حریم خصوصی |
| `THIRD_PARTY_NOTICES_FA.md` | اعلان‌های شخص ثالث |
| `RELEASE_NOTES_FA.md` | یادداشت انتشار همان نسخه |
| `KNOWN_LIMITATIONS_FA.md` | محدودیت‌های شناخته‌شده |

اعلان‌ها و مجوزهای الزامی جدا از allowlist حفظ می‌شوند: پوشه `LICENSES/` (متن کامل
OFL و اعلان‌های شخص ثالث) زیر `$INSTDIR\docs\LICENSES` و `VERSION.txt` کنار
مستندات کپی می‌شود.

این موارد **بسته‌بندی نمی‌شوند**: `docs/screenshots` (حدود ۵۹ مگابایت)،
`docs/evidence`، `docs/history`، `handoff/`، ممیزی‌های مهندسی و ارجاع‌های بصری
تولیدشده. این پوشه‌ها در مخزن و بسته‌های انتشار دست‌نخورده می‌مانند؛ تغییر فقط
انتخاب payload نصب‌کننده است. `tests-js/installer-contract.test.js` هم allowlist را
با فایل‌های واقعی مقایسه می‌کند و هم در صورت وجود `makensis` ثابت می‌کند افزودن یک
فایل ۲ مگابایتی به `docs/screenshots` حجم Setup را تغییر نمی‌دهد.

سنجش با همان پیکربندی build (Linux cross-build، NSIS 3.11، payload ساختگی ثابت،
تنها تفاوت انتخاب مستندات):

| سنجه | قبل (کپی بازگشتی) | بعد (allowlist) |
|---|---|---|
| `docs/` در payload | ۶۲٬۳۱۶٬۰۳۳ بایت (۴۲۴ فایل) | ۷۴٬۶۱۴ بایت (۸ فایل) |
| حجم Setup تولیدشده | ۶۰٬۱۰۵٬۸۶۳ بایت | ۲٬۰۷۵٬۲۴۵ بایت |

این عدد فقط اثر انتخاب مستندات در همان build را نشان می‌دهد، نه حجم نهایی
نصب‌کننده ویندوز یا کاهش کل بسته؛ جزئیات در
`docs/evidence/shv-13-installer-docs-payload.md` است. کامپایل و اجرای واقعی روی
Windows همچنان در ردیف‌های `INSTALLER-COMPILED-WINDOWS` و `INSTALLER-EXECUTED`
گزارش می‌شود.

---

## ۳. Rollback و بازیابی پس از قطع

سه لایه:

1. **در همان اجرا**: هر شکست بعد از مرحله ۴ مسیر rollback دارد؛ نسخه قبلی از `.__previous` برمی‌گردد و اگر نصب تازه بود، رجیستری و shortcutهای نیمه‌ساخته پاک می‌شوند.
2. **قطع ناگهانی (kill / قطع برق / بستن اجباری)**: اگر بین دو rename فرایند کشته شود، `.__previous` باقی می‌ماند. اجرای بعدی (`.onInit`)، ابتدای نصب با مسیر نهایی، ابتدای uninstall/repair و بستن با خطا (`.onInstFailed`) تابع بازیابی را اجرا می‌کنند:
   - `.__previous` هست و `ShavinCalendar.exe` در پوشه نصب نیست ← نسخه قبلی برمی‌گردد.
   - `.__previous` هست و نسخه جدید سالم است ← نسخه قبلی (زائد) حذف می‌شود.
   - `.__stage` باقی‌مانده ← حذف می‌شود.
3. **داده کاربر**: هیچ‌کدام از این مسیرها به `%LOCALAPPDATA%\ShavinCalendar` دست نمی‌زند؛ داده و پشتیبان‌ها خارج از تراکنش نصب‌اند.

---

## ۴. Repair

دو سطح، هر دو بدون دست‌زدن به داده:

| مسیر | چه کاری می‌کند | چه چیزی را عوض نمی‌کند |
|---|---|---|
| `Uninstall.exe /repair` (دکمه Modify/Repair در Apps & features، از طریق `ModifyPath`) | بازسازی state نصب: Start Menu، Uninstall entry، `install.log`، `ModifyPath`/`NoRepair` | فایل‌های نصب‌شده و داده کاربر |
| `ShavinCalendar-4.12.0-preview.1-Setup.exe /repair` | تراکنش کامل (staging + swap + rollback) برای بازگرداندن فایل‌های گم‌شده یا خراب | داده کاربر |

اگر `Uninstall.exe` وجود نداشته باشد، فقط `Setup.exe /repair` می‌تواند نصب را کامل کند؛ پیام خطای repair همین را می‌گوید.

---

## ۵. Uninstall

- پیش‌فرض **حفظ داده**: پیام با `MB_DEFBUTTON2` (پاسخ پیش‌فرض «نه») و در حالت بی‌صدا `IfSilent` + `/SD IDNO`.
- فقط انتخاب صریح «Yes» پوشه `%LOCALAPPDATA%\ShavinCalendar` و کلید `HKCU\Software\ShavinCalendar` را پاک می‌کند.
- در حالت پیش‌فرض، تنظیمات کاربر (مثلاً `DockPosition` و میانبر سراسری) حفظ می‌شوند؛ فقط `InstallDir` و `Version` از رجیستری حذف می‌شوند.
- ترتیب: توقف امن برنامه ← حذف فایل‌های برنامه ← حذف ثبت/رجیستری. اگر فایل‌ها قفل باشند، ثبت حذف نمی‌شود تا کاربر بتواند دوباره تلاش کند (خروج با کد ۱۲).
- Desktop shortcut هرگز ساخته نمی‌شود؛ فقط یک shortcut باقی‌مانده از نسخه‌های قدیمی پاک می‌شود.

---

## ۶. کاربر استاندارد، مسیر غیرانگلیسی، بدون Desktop shortcut

- `RequestExecutionLevel user` و `SetShellVarContext current`: همه مسیرها per-user هستند.
- `Unicode true`: مسیر و نام کاربری فارسی/غیرانگلیسی پشتیبانی می‌شود.
- هیچ مسیر hard-code انگلیسی (`C:\Users\...`, `C:\Program Files`) وجود ندارد؛ تست قرارداد این را بررسی می‌کند.
- `.onVerifyInstDir` هنگام تایپ مسیر در صفحه Directory اعتبارسنجی می‌کند و مسیر داده/ریشه درایو را رد می‌کند.

---

## ۷. نصب بی‌صدا و لاگ

```powershell
# نصب/ارتقای بی‌صدا در مسیر دلخواه (فارسی هم مجاز است)
.\ShavinCalendar-4.12.0-preview.1-Setup.exe /S /D=C:\Apps\تقویم شاوین

# repair کامل بی‌صدا
.\ShavinCalendar-4.12.0-preview.1-Setup.exe /S /repair /D=C:\Apps\تقویم شاوین

# حذف بی‌صدا با حفظ داده
& "$env:LOCALAPPDATA\Programs\ShavinCalendar\Uninstall.exe" /S

# لاگ کامل NSIS در مسیر انتخابی
.\ShavinCalendar-4.12.0-preview.1-Setup.exe /S /LOG="%TEMP%\shavin-install.log"
```

- `/D=` باید **آخرین** پارامتر و **بدون** کوتیشن باشد (قاعده NSIS).
- همه‌ی `MessageBox`ها `/SD` دارند، پس نصب بی‌صدا هرگز منتظر کلیک نمی‌ماند.
- خلاصه‌ی نصب (mode، نسخه قبلی، WebView2، نحوه توقف برنامه، نتیجه) در `<InstallDir>\install.log` نوشته می‌شود. نصب‌کننده در پوشه داده چیزی نمی‌نویسد.

---

## ۸. WebView2

- تشخیص با رجیستری رسمی Evergreen (HKLM/HKCU، نمای ۶۴ و ۳۲ بیتی).
- اگر موجود نباشد: در حالت تعاملی پیشنهاد نصب بوت‌استرپ رسمی، در حالت بی‌صدا خروج با کد ۲ (بدون نصب ناقص).
- repair و uninstall هم همان بررسی را انجام نمی‌دهند؛ فقط نصب/ارتقا به Runtime نیاز دارد.

---

## ۹. تست‌ها و شواهد

### خودکار (Linux، همین مخزن)

```bash
node --test tests-js/installer-contract.test.js
```

قرارداد ایستا (staging/swap/rollback/repair/حفظ داده/بدون Desktop shortcut/توقف امن/پیام‌های `/SD`/کدهای خروج) و اگر `makensis` نصب باشد، **کامپایل واقعی** با payload موقت. در CI ویندوز لایه PR، `makensis` نصب نیست و این تست با پیام skip رد می‌شود.

### ویندوز (VM تمیز، کاربر استاندارد)

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File installer\tests\Invoke-InstallerScenarios.ps1 `
  -SetupPath artifacts\installer\ShavinCalendar-4.12.0-preview.1-Setup.exe `
  -PreviousSetupPath <setup نسخه قبلی> `
  -EvidencePath $env:TEMP\shavin-installer-evidence.json
```

هارنس این سناریوها را با hash درخت داده و بدون Desktop shortcut اجرا می‌کند:
fresh install در مسیر فارسی، اجرا و خروج برنامه، upgrade، ارتقا از نسخه قبلی، **ارتقای ناموفق با فایل قفل‌شده (rollback)**، **بازیابی swap نیمه‌کاره**، repair از Apps & features، `Setup /repair` برای فایل گم‌شده، uninstall بی‌صدا با حفظ داده، نصب مجدد روی همان داده، و **رد کردن نصب در پوشه داده**.

خروجی: فایل JSON با `results[]` (هر ردیف PASS/FAIL و جزئیات) و `failed`.

> **وضعیت اجرای واقعی Windows: NOT RUN.** این سند و تست‌های بالا قرارداد را تضمین می‌کنند، اما اجرای واقعی Setup/Uninstall/Repair روی ویندوز هنوز انجام نشده است. تا اجرای هارنس روی VM تمیز، هیچ ادعای تأیید Windows پذیرفته نیست.

---

## ۱۰. ماتریس پذیرش

| معیار | پیاده‌سازی | تست خودکار (Linux) | Windows |
|---|---|---|---|
| AC-1 ارتقای ناموفق نسخه قبلی را سالم نگه می‌دارد | مرحله ۴/۵ + rollback + بازیابی قطع | قرارداد: ترتیب مراحل و مسیرهای rollback | NOT RUN (سناریوی ۴ و ۵ هارنس) |
| AC-2 repair قابل اجرا است و نصب خراب را درست می‌کند | `Uninstall.exe /repair` + `Setup /repair` | قرارداد: پارس `/repair`، `ModifyPath`، شاخه repair بدون داده | NOT RUN (سناریوی ۶ و ۶ب) |
| AC-3 uninstall پیش‌فرض داده را حفظ می‌کند | `MB_DEFBUTTON2` + `/SD IDNO` + `IfSilent` | قرارداد: تنها مسیر حذف داده داخل انتخاب صریح | NOT RUN (سناریوی ۷ و ۸) |
| AC-4 بدون Desktop shortcut؛ مسیر غیرانگلیسی و کاربر استاندارد | `CreateShortcut` فقط Start Menu؛ Unicode؛ per-user | قرارداد: نبود `CreateShortcut "$DESKTOP` | NOT RUN (سناریوی ۱ و ۹) |

---

## ۱۱. محدودیت‌ها

- امضای Authenticode و انتشار نهایی کار **P8-08** است؛ این نسخه unsigned است و SmartScreen ممکن است هشدار بدهد.
- به‌روزرسانی خودکار (auto-update) وجود ندارد؛ ارتقا با اجرای Setup جدید روی همان مسیر انجام می‌شود.
- نسخه MSI و repair مبتنی بر Windows Installer وجود ندارد؛ نصب‌کننده NSIS است.
- اگر `%LOCALAPPDATA%` روی شبکه/roaming باشد، rename اتمیک تضمین نمی‌شود (هم‌والیوم بودن staging و نصب فرض قرارداد است).
- اجرای واقعی روی Windows (fresh/upgrade/rollback/repair/uninstall، WebView2 موجود/موجود نبودن) هنوز **NOT RUN** است.
