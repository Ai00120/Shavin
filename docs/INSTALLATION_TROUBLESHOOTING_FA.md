# عیب‌یابی نصب و اجرا — Shavin Calendar 4.0

## برنامه باز نمی‌شود

1. `%LOCALAPPDATA%\ShavinCalendar\ShavinCalendar.log` را ببینید.
2. مطمئن شوید Microsoft Edge WebView2 Evergreen Runtime نصب است:
   - Windows Settings → Apps → Microsoft Edge WebView2 Runtime.
   - یا از `https://developer.microsoft.com/microsoft-edge/webview2/` نصب کنید.
3. اگر پیام «WebView2 Runtime is not installed» دیدید، Setup را دوباره اجرا کنید و نصب Runtime را بپذیرید.
4. مطمئن شوید Windows 10 build 17763 یا جدیدتر و x64 است.

## SmartScreen یا Defender هشدار می‌دهد

فایل **امضای Authenticode ندارد**. این مورد در `SIGNING_FA.md` توضیح داده شده است. تا زمانی که امضا نشده، SmartScreen ممکن است هشدار دهد. هرگز Defender یا SmartScreen را برای همیشه غیرفعال نکنید؛ فقط اگر فایل را از منبع مورد اعتماد گرفته‌اید، «More info → Run anyway» را انتخاب کنید و SHA-256 را با `SHA256SUMS.txt` مقایسه کنید.

## نصب انجام می‌شود اما Start Menu خالی است

- مسیر Start Menu: `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Shavin Calendar`
- نصب‌کننده per-user است؛ اگر با کاربر دیگری نصب شده، shortcut در پروفایل همان کاربر است.
- Desktop shortcut عمداً ساخته نمی‌شود.

## داده قبلی پیدا نمی‌شود

- داده در `%LOCALAPPDATA%\ShavinCalendar\ShavinCalendar.data.json` است، نه در پوشه نصب.
- اگر داده اصلی خراب باشد، برنامه آن را با نام `*.corrupt-*` قرنطینه می‌کند و `.bak` معتبر را بارگذاری می‌کند.
- از تنظیمات → پشتیبان‌گیری/بازیابی استفاده کنید.

## بازیابی پشتیبان

1. تنظیمات → «بازیابی» را باز کنید.
2. یک فایل زمان‌دار انتخاب کنید.
3. قبل از بازیابی، Host یک نسخه ایمنی `pre-restore` می‌سازد.
4. پس از بازیابی، برنامه داده را دوباره ذخیره می‌کند.

## ارتقا از 3.x

1. از داده نسخه فعلی backup بگیرید.
2. Setup نسخه ۴ را روی همان مسیر نصب اجرا کنید.
3. اگر برنامه در حال اجراست، نصب‌کننده ابتدا `ShavinCalendar.exe --quit` را صدا می‌زند و در صورت نیاز `taskkill` می‌کند.
4. داده در `%LOCALAPPDATA%\ShavinCalendar` دست‌نخورده می‌ماند.
5. در اولین اجرا، مهاجرت v2→v3 با پشتیبان `pre-migration` انجام می‌شود.

## حذف نصب

- Windows Settings → Apps → Shavin Calendar → Uninstall.
- یا `Uninstall.exe` در پوشه نصب.
- داده به‌طور پیش‌فرض حفظ می‌شود. حذف داده فقط با تأیید صریح در حذف‌کننده انجام می‌شود.

## نصب بی‌صدا

```powershell
.\ShavinCalendar-4.0.0-preview.1-Setup.exe /S /D=C:\Apps\ShavinCalendar
```

پارامتر `/S` بی‌صدا و `/D=` مسیر نصب است. اگر WebView2 نصب نباشد، نصب بی‌صدا متوقف می‌شود؛ ابتدا Runtime را نصب کنید.

## محدودیت

این سند دستورالعمل است، نه شاهد اجرای واقعی روی Windows. نصب/ارتقا/حذف باید طبق `WINDOWS_VALIDATION_CHECKLIST_FA.md` روی Windows واقعی تأیید شود.
