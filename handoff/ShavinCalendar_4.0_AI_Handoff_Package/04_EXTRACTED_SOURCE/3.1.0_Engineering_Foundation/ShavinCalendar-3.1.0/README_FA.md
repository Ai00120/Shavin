# Shavin Calendar 3.1.0 — Engineering Foundation

این بسته بر اساس `ShavinCalendar-3.0.2-WebView2-Fix.zip` ساخته شده و در اولویت اول روی پایداری راه‌اندازی، امنیت WebView2 و تست‌پذیری موتور تاریخ کار می‌کند.

## وضعیت

**Developer Preview — هنوز آماده انتشار عمومی/تجاری نیست.**

این بسته در محیط Linux از نظر JavaScript بررسی و تست شده است؛ Build و اجرای WPF/WebView2 و نصب‌کننده هنوز باید روی Windows واقعی تأیید شوند. اجرای Process به معنی نمایش موفق Dock نیست.

## تغییرات اصلی

- راه‌اندازی صریح WPF و ثبت Exception قبل از ساخته‌شدن MainWindow.
- Single Instance با Mutex و پیام Activate.
- انتظار برای `NavigationCompleted` و پیام `ready` از JavaScript.
- Timeout و ثبت مرحله شکست در Log.
- محدودکردن WebView2 به Origin محلی برنامه، همراه با محدودیت Navigation/Download/Permission.
- Bridge نسخه 1 با Actionهای مجاز و محدودیت اندازه پیام.
- حذف `innerHTML` برای متن رویدادها و یادداشت‌ها.
- انتقال Settings به Root مشترک و افزودن ویرایش/حذف رویداد.
- ذخیره اتمیک JSON، Backup و بررسی ساختار داده.
- جداسازی Calendar Engine و تست خودکار آن.
- Target .NET 10 LTS و WebView2 SDK نسخه Stable `1.0.4370.26`.

## پیش‌نیاز توسعه/Preview

- Windows 10 build 17763 یا Windows 11 x64 (محدوده واقعی پشتیبانی باید روی Windows آزمایش شود).
- .NET 10 SDK برای Build این Developer Preview.
- Microsoft Edge WebView2 Evergreen Runtime.
- Node.js 20 یا بالاتر فقط برای اجرای تست‌های JavaScript.

کاربر نهایی نسخه تجاری نباید به .NET SDK، Node.js یا Visual Studio نیاز داشته باشد. بسته فعلی هنوز Installer تجاری نیست.

## تست موتور تاریخ

از پوشه اصلی پروژه:

```powershell
node --test tests/calendar-engine.test.js
```

یا:

```powershell
npm test
```

تست‌ها شامل:
- تبدیل رفت‌وبرگشت تمام روزها در 1900 تا 2100
- مقایسه تاریخ‌های مرزی نوروز با Persian calendar در ICU
- طول سال و اسفند کبیسه
- جابه‌جایی روز و ماه در مرز سال
- شروع هفته شنبه‌محور
- رد تاریخ شمسی نامعتبر

## Build و اجرای Preview روی Windows

1. از فایل `ShavinCalendar.data.json` و Backupهای موجود نسخه پشتیبان جداگانه بگیرید.
2. همه نسخه‌های در حال اجرای تقویم را ببندید.
3. `Install-ShavinCalendar.cmd` را اجرا کنید.
4. بعد از Build/نصب، وجود Dock را روی دسکتاپ بررسی کنید.
5. نتیجه واقعی، Screenshot و `ShavinCalendar.log` را با `WINDOWS_VALIDATION_CHECKLIST_FA.md` ثبت کنید.

مسیر داده همچنان:
`%LOCALAPPDATA%\\ShavinCalendar\\ShavinCalendar.data.json`

مسیر Log:
`%LOCALAPPDATA%\\ShavinCalendar\\ShavinCalendar.log`

نصب‌کننده فقط Startup کاربر جاری را ایجاد/به‌روزرسانی می‌کند و Desktop Shortcut نمی‌سازد. Uninstall فایل داده شخصی را حذف نمی‌کند.

## اسناد همراه

- `WORLD_CLASS_PRODUCT_SPEC_FA.md` — مشخصات محصول چندتقویمی و جهانی.
- `WINDOWS_VALIDATION_CHECKLIST_FA.md` — چک‌لیست تست Windows.
- `PATCH-NOTES-3.1.0.txt` — تغییرات این بسته.
- `VERSION.txt` — نسخه و وضعیت انتشار.

## مواردی که هنوز کامل نشده‌اند

Multi-calendar UI، تعطیلات جهانی نسخه‌بندی‌شده، تقویم‌های Week/Day/Agenda/Year، recurrence کامل، Native Reminders، iCalendar import/export، Multi-monitor/DPI واقعی، Acrylic واقعی، فونت محلی و Installer امضاشده در فازهای بعدی هستند. جزئیات و Gateها در سند مشخصات محصول آمده‌اند.
