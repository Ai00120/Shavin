# راهنمای نصب و حذف — تقویم شاوین ۴.۱۲

نسخه: `4.12.0-preview.1`  
وضعیت: پیش‌نمایش بدون امضای دیجیتال؛ بسته نصب 4.12 هنوز ساخته نشده است

---

> شماره نسخه هدف 4.12.0-preview.1 است. تا زمان تولید بسته جدید، نام فایل Setup در این راهنما صرفاً نام مورد انتظار است و فایل اجرایی نسخه قبلی معادل 4.12 نیست.

## ۱. پیش‌نیازها

- Windows 10 نسخه 1809 (Build 17763) یا جدیدتر، یا Windows 11.
- معماری x64.
- Microsoft Edge WebView2 Evergreen Runtime.
- ۲۵۰ مگابایت فضای آزاد.
- دسترسی کاربر عادی کافی است؛ نصب‌کننده درخواست Administrator نمی‌کند.

### بررسی WebView2

در PowerShell:

```powershell
$guid = '{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
$paths = @(
  "HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\$guid",
  "HKLM:\SOFTWARE\Microsoft\EdgeUpdate\Clients\$guid",
  "HKCU:\SOFTWARE\Microsoft\EdgeUpdate\Clients\$guid"
)
foreach ($p in $paths) {
  if (Test-Path $p) { (Get-ItemProperty $p).pv }
}
```

اگر خروجی خالی بود، Runtime نصب نیست. نسخه Evergreen Bootstrapper یا Standalone x64 را از صفحه رسمی مایکروسافت تهیه کنید. نصب‌کننده شاوین بوت‌استرپ رسمی را همراه دارد و در صورت نیاز اجرا می‌کند.

---

## ۲. نصب با Setup

1. `ShavinCalendar-4.12.0-preview.1-Setup.exe` را اجرا کنید.
2. اگر SmartScreen هشدار داد، چون فایل امضا نشده است: **More info** → **Run anyway**.
3. مسیر پیش‌فرض: `%LOCALAPPDATA%\Programs\ShavinCalendar`.
4. مؤلفه‌ها:
   - **Shavin Calendar** (اجباری): برنامه، فونت، داده تعطیلات، راهنمای کاربر و اعلان‌های مجوز.
   - **Start with Windows** (اختیاری): اجرای خودکار هنگام ورود.
5. نصب‌کننده وجود WebView2 را بررسی می‌کند. در صورت نبود، پیشنهاد نصب بوت‌استرپ می‌دهد (نیازمند اینترنت). اگر انصراف دهید، نصب متوقف می‌شود چون برنامه بدون Runtime اجرا نمی‌شود.
6. پس از پایان، می‌توانید برنامه را اجرا کنید یا README فارسی را باز کنید.

داخل `docs` نصب‌شده فقط مستندات کاربر نهایی هست: README، راهنمای نصب و رفع اشکال،
راهنمای کاربر، حریم خصوصی، اعلان‌های شخص ثالث، یادداشت انتشار و محدودیت‌های
شناخته‌شده؛ به‌همراه `LICENSES` و `VERSION.txt`. تصاویر، شواهد تست، تاریخچه و
ممیزی‌های مهندسی داخل بسته نصب نیستند و در بسته سورس/انتشار می‌مانند (SHV-13).

### مسیرهای نصب

| مورد | مسیر |
|---|---|
| برنامه | `%LOCALAPPDATA%\Programs\ShavinCalendar` |
| EXE | `%LOCALAPPDATA%\Programs\ShavinCalendar\ShavinCalendar.exe` |
| حذف‌کننده | `%LOCALAPPDATA%\Programs\ShavinCalendar\Uninstall.exe` |
| Start Menu | `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Shavin Calendar` |
| داده کاربر | `%LOCALAPPDATA%\ShavinCalendar` |

داده کاربر عمداً بیرون از پوشه نصب است تا حذف/ارتقای برنامه آن را از بین نبرد.

---

## ۳. نسخه Portable

1. `ShavinCalendar-Portable-win-x64.zip` را در پوشه‌ای قابل نوشتن استخراج کنید.
2. `ShavinCalendar.exe` را اجرا کنید.
3. WebView2 Runtime باید نصب باشد.
4. داده در `%LOCALAPPDATA%\ShavinCalendar` ذخیره می‌شود؛ برای انتقال به رایانه دیگر از پشتیبان JSON یا خروجی `.ics` استفاده کنید.

نسخه Portable را روی شبکه اشتراکی یا پوشه فقط‌خواندنی اجرا نکنید؛ WebView2 به پوشه داده قابل نوشتن نیاز دارد.

---

## ۴. ارتقا از نسخه ۳.x

1. از تنظیمات نسخه فعلی یک پشتیبان بگیرید یا پوشه `%LOCALAPPDATA%\ShavinCalendar` را کپی کنید.
2. Setup نسخه ۴ را اجرا کنید. نصب‌کننده از `InstallDir` ثبت‌شده در HKCU استفاده می‌کند، نسخه جدید را ابتدا در `<InstallDir>.__stage` آماده و بررسی می‌کند و سپس با دو rename اتمیک جایگزین می‌کند (`<InstallDir>.__previous`).
3. اگر برنامه در حال اجراست، نصب‌کننده با `--quit` آن را می‌بندد تا ذخیره معوق flush شود؛ `taskkill` فقط پس از ۱۰ ثانیه و به‌عنوان آخرین راه انجام می‌شود.
4. فایل‌های برنامه جایگزین می‌شوند؛ داده کاربر دست‌نخورده می‌ماند. اگر هر مرحله شکست بخورد، نسخه قبلی برمی‌گردد (rollback) و کد خروج غیرصفر گزارش می‌شود.
5. در اولین اجرا، داده نسخه ۲ به ۳ مهاجرت می‌کند (اگر لازم باشد). قبل از مهاجرت، Host یک پشتیبان `pre-migration` می‌سازد.

### بازگشت به نسخه قبل

1. اگر ارتقا ناموفق بود، نصب‌کننده خودش نسخه قبلی را برمی‌گرداند؛ فقط کافی است فایل‌های در حال استفاده را ببندید و دوباره تلاش کنید.
2. اگر ارتقا موفق بود و می‌خواهید به نسخه قبل برگردید، Setup نسخه قبلی را روی همان مسیر نصب اجرا کنید.
3. اگر داده با نسخه جدید سازگار نبود، از پشتیبان تهیه‌شده بازیابی کنید.
4. فایل‌های `ShavinCalendar.data.json.*.bak` را نگه دارید تا بازیابی ممکن باشد.
5. جزئیات تراکنش، کدهای خروج و بازیابی پس از قطع ناگهانی در `INSTALLER_LIFECYCLE_FA.md` آمده است.

---

## ۵. حذف

از یکی از روش‌ها:

- Start Menu → Uninstall Shavin Calendar
- Windows Settings → Apps → Shavin Calendar → Uninstall
- اجرای `Uninstall.exe` از پوشه نصب

حذف‌کننده:

- برنامه و فایل‌های آن را حذف می‌کند.
- Shortcutها و مقدار Startup را پاک می‌کند.
- **داده کاربر را به‌طور پیش‌فرض نگه می‌دارد.**
- فقط اگر صریحاً تأیید کنید، `%LOCALAPPDATA%\ShavinCalendar` را پاک می‌کند.
- تنظیمات کاربر (مثلاً موقعیت Dock و میانبر سراسری) در حالت پیش‌فرض حفظ می‌شود.

---

## ۵-الف. Repair

| مسیر | کار | داده کاربر |
|---|---|---|
| Windows Settings → Apps → Shavin Calendar → Modify/Repair (`Uninstall.exe /repair`) | بازسازی Start Menu، Uninstall entry و `install.log` | دست‌نخورده |
| `Setup.exe /S /repair /D=<مسیر>` | تراکنش کامل: فایل‌های گم‌شده یا خراب بازگردانده می‌شوند | دست‌نخورده |

اگر `Uninstall.exe` وجود نداشته باشد، فقط `Setup.exe /repair` می‌تواند نصب را کامل کند. قرارداد کامل: `INSTALLER_LIFECYCLE_FA.md`.

---

## ۶. نصب بی‌صدا (برای مدیران)

```powershell
.\ShavinCalendar-4.12.0-preview.1-Setup.exe /S /D=C:\Apps\ShavinCalendar
```

نکته‌ها:

- `/S` حالت بی‌صدا است.
- `/repair` همان تراکنش را برای تعمیر نصب موجود اجرا می‌کند.
- `/LOG="<مسیر>"` لاگ کامل NSIS را در مسیر دلخواه می‌نویسد.
- `/D` باید آخرین پارامتر باشد و مسیر بدون کوتیشن باشد.
- اگر WebView2 نصب نباشد، نصب بی‌صدا متوقف می‌شود؛ ابتدا Runtime را نصب کنید.
- برای نصب در Program Files به دسترسی Administrator نیاز است و باید از یک فرآیند elevated اجرا شود. پیش‌فرض طراحی‌شده per-user است.

حذف بی‌صدا:

```powershell
& "$env:LOCALAPPDATA\Programs\ShavinCalendar\Uninstall.exe" /S
```

در حذف بی‌صدا، پیام حفظ داده نمایش داده نمی‌شود و داده کاربر حفظ می‌شود.

---

## ۷. عیب‌یابی نصب

| مشکل | علت احتمالی | راه‌حل |
|---|---|---|
| «WebView2 Runtime is required» | Runtime نصب نیست | بوت‌استرپ را اجرا کنید یا Standalone نصب کنید |
| نصب با خطای دسترسی متوقف شد | مسیر نیازمند Admin | مسیر پیش‌فرض per-user را انتخاب کنید |
| برنامه بعد از نصب باز نمی‌شود | SmartScreen/آنتی‌ویروس | فایل را از بسته رسمی تهیه و بررسی SHA-256 کنید |
| پنجره سفید | Runtime قدیمی یا WebView2 خراب | Runtime را به‌روزرسانی و «تشخیص» را اجرا کنید |
| داده قبلی دیده نمی‌شود | پروفایل کاربر دیگر | با همان کاربر ویندوز وارد شوید؛ داده در LocalAppData همان کاربر است |
| Startup کار نمی‌کند | مقدار Run حذف شده | تنظیمات برنامه → «اجرای خودکار» را دوباره فعال کنید |

گزارش نصب در `<InstallDir>\install.log` (پیش‌فرض `%LOCALAPPDATA%\Programs\ShavinCalendar\install.log`) و گزارش برنامه در `%LOCALAPPDATA%\ShavinCalendar\ShavinCalendar.log` است. نصب‌کننده هیچ فایلی در پوشه داده نمی‌نویسد؛ برای لاگ کامل در مسیر دلخواه از `/LOG="<مسیر>"` استفاده کنید.
