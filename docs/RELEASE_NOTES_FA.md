# یادداشت انتشار — Shavin Calendar 4.12.0-preview.1

**تاریخ به‌روزرسانی نسخه:** ۲۰۲۶-۱۲-۲۶  
**وضعیت:** Developer Preview (unsigned)  
**امضا:** خیر  
**پلتفرم:** Windows 10 1809+ / Windows 11، x64

---

> **دامنه این به‌روزرسانی:** 4.12.0-preview.1 در این تغییر صرفاً شماره نسخه و فراداده انتشار است. قابلیت‌های فهرست‌شده و نتایج آزمون پایین مربوط به baseline قبلی هستند؛ بسته اجرایی، نصب‌کننده و شواهد تست تازه برای 4.12 هنوز تولید نشده‌اند.

## چه چیزی در این نسخه هست

- محصول کامل تقویم با تقویم جلالی، هجری قمری و میلادی.
- رابط سه‌سطحی Dock/Popup/Full با نماهای ماه، هفته، روز، سال و فهرست.
- رویداد، وظیفه، یادداشت، تکرار، یادآور، جست‌وجو و فیلتر.
- ورود/خروجی `.ics`، پشتیبان JSON، بازیابی نسخه پشتیبان.
- تعطیلات ایران با منبع، نسخه و هشدار مجوز/اعتبار (غیررسمی)، مناسبت‌های بین‌المللی جدا.
- نصب‌کننده per-user، نسخه Portable، مستندات فارسی و گزارش تست.

## چه چیزی در این نسخه نیست

- همگام‌سازی ابری (Google/Outlook).
- چاپ/PDF.
- Drag & drop رویداد.
- امضای دیجیتال در بسته‌ی این نسخه (مسیر امضا در CI آماده است: `docs/SIGNING_FA.md`).
- تأیید کامل اجرای واقعی روی Windows توسط تیم (در محیط Linux ساخته شده)؛ کاربر نصب موفق را گزارش کرده است.
- شکاف‌های UX گزارش‌شده: Dock/Hover، خوانایی ساعت، تنظیمات/شخصی‌سازی و سرعت. تحلیل: `AI_AUDIT_AND_IMPROVEMENT_BRIEF_FA.md`.

---

## نصب

```text
Setup/ShavinCalendar-4.12.0-preview.1-Setup.exe
```

- پیش‌نیاز: WebView2 Evergreen Runtime.
- نصب در `%LOCALAPPDATA%\Programs\ShavinCalendar`.
- داده در `%LOCALAPPDATA%\ShavinCalendar` (جدا از برنامه).
- نصب‌کننده در صورت نبود WebView2، بوت‌استرپ رسمی Microsoft را پیشنهاد می‌دهد.

نسخه Portable:

```text
Portable/ShavinCalendar-Portable-win-x64.zip
```

---

## ارتقا از 3.1.0

1. از داده فعلی پشتیبان بگیرید.
2. Setup نسخه ۴ را اجرا کنید.
3. داده کاربر حفظ می‌شود؛ مهاجرت خودکار با پشتیبان `pre-migration` انجام می‌شود.
4. اگر برنامه 3.1.0 نصب نشده بود، فایل‌های داده قبلی در LocalAppData همچنان خوانده می‌شوند.

---

## آزمون‌های انجام‌شده

> این جدول snapshot تاریخ ۲۰۲۶-۱۲-۱۳ همین یادداشت انتشار است و بازنویسی نشده است؛ شمارش فعلی در `README.md`/`README_FA.md` و CI است (آخرین اجرای خودکار: run `51396768610`، ۲۰۲۶-۱۲-۲۳).

| آزمون | نتیجه |
|---|---|
| JS unit | ۶۹/۶۹ |
| .NET Core unit | ۲۳/۲۳ |
| Chromium UI integration | موفق، ۱۲ اسکرین‌شات |
| Host bridge mock | موفق |
| win-x64 self-contained publish | موفق |
| NSIS installer build | موفق |

آزمون‌های انجام‌نشده توسط تیم: اجرای WPF/WebView2 روی Windows، اجرای Setup/Uninstall، SmartScreen، Tray واقعی، DPI مختلط، نوتیفیکیشن ویندوز، Startup ویندوز. گزارش میدانی کاربر: نصب و اجرا موفق بوده، اما شواهد کامل و چک‌لیست ویندوز هنوز ضمیمه نشده است.

---

## اثر انگشت فایل‌ها

پس از ساخت نهایی، مقادیر SHA-256 در `SHA256SUMS.txt` و `RELEASE_MANIFEST.json` ثبت شده‌اند. قبل از اجرا بررسی کنید:

```powershell
Get-FileHash .\Setup\ShavinCalendar-4.12.0-preview.1-Setup.exe -Algorithm SHA256
```

---

## ارتقا به Stable

برای رسیدن به Stable باید:

1. چک‌لیست `WINDOWS_VALIDATION_CHECKLIST_FA.md` روی Windows واقعی اجرا و مستند شود.
2. نصب/ارتقا/حذف/بازیابی روی Windows تأیید شود.
3. آزمون WebView2 absent/present و Runtime نصب‌شده انجام شود.
4. گواهی Authenticode تهیه شود و Secretها روی محیط `release-signing` تنظیم شوند تا EXE/DLL/Setup با `signtool verify` تأیید شوند (`docs/SIGNING_FA.md`).
5. حداقل یک آزمون بارگذاری داده بزرگ و یک آزمون مهاجرت واقعی انجام شود.
6. یافته‌های آزمون در `TEST_REPORT_FA.md` به‌روزرسانی شوند.
7. محدودیت‌های Snooze/OS reminder و Repair/Rollback برطرف یا به‌صراحت پذیرفته شوند.
