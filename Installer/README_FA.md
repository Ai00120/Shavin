# نصب‌کننده

فایل نصب‌کننده ساخته‌شده:

`../Setup/ShavinCalendar-4.12.0-preview.1-Setup.exe`

سورس NSIS، بوت‌استرپ WebView2 و هارنس سناریوها:

`../Source/installer/`

وضعیت: ساخته‌شده با NSIS روی Linux (cross-build)، **اجرا نشده روی Windows**. امضای Authenticode ندارد. برای نصب، به Windows 10 1809+ x64 و WebView2 Evergreen Runtime نیاز است.

چرخه نصب/ارتقا/repair/uninstall تراکنشی است: نسخه جدید در `<InstallDir>.__stage` آماده و بررسی می‌شود، نسخه فعلی به `<InstallDir>.__previous` منتقل و سپس با rename اتمیک جایگزین می‌شود. اگر هر مرحله شکست بخورد یا فرایند بین دو rename کشته شود، نسخه قبلی برمی‌گردد (rollback). Repair دو سطح دارد: `Uninstall.exe /repair` (دکمه Modify/Repair در Apps & features) و `Setup.exe /repair`.

نصب‌کننده Desktop shortcut نمی‌سازد؛ Start Menu و Startup اختیاری (HKCU) دارد و داده کاربر (`%LOCALAPPDATA%\ShavinCalendar`) را در حذف به‌طور پیش‌فرض نگه می‌دارد. نصب‌کننده هیچ فایلی در پوشه داده نمی‌نویسد.

قرارداد کامل، کدهای خروج و ماتریس تأیید Windows: `docs/INSTALLER_LIFECYCLE_FA.md`.
