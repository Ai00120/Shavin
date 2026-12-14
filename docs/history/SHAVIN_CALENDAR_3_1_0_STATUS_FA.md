# خط مبنا و وضعیت تحویل Shavin Calendar 3.1.0

**تاریخ بسته:** 2026-12-13  
**وضعیت:** Engineering Foundation / Developer Preview — نه Release Candidate و نه نسخه تجاری

## فایل مبنا

- سورس ورودی: `ShavinCalendar-3.0.2-WebView2-Fix.zip`
- SHA-256 سورس ورودی: `24e383a8c2583ea3c8f70aea6bee1b61ef5ebcd2a300cfb2d4f7e17cf56b09a3`
- سورس این بسته از همان ZIP استخراج و اصلاح شده است؛ این بسته ادعای تطبیق با مخزن GitHub یا سورس v2.1 / HoverDock ندارد.

## چه چیزی در این بسته تحویل شده است

- اصلاح مهندسی پایه برای چرخه شروع WPF/WebView2، ثبت خطا و Single Instance.
- قرارداد پیام WebView2 نسخه 1، بررسی Origin، محدودیت Navigation و ورودی پیام‌ها.
- کاهش سطح ریسک XSS با حذف `innerHTML` در فایل‌های JavaScript رابط.
- انتقال پنجره تنظیمات به لایه مشترک و افزودن ویرایش/حذف رویداد شخصی.
- موتور مستقل تبدیل شمسی/میلادی به همراه تست‌های خودکار.
- پیش‌نویس معماری و Schema آینده و سند محصول جهانی.
- چک‌لیست اجباری تست واقعی Windows.

## شواهد تست موجود در محیط بسته‌سازی

- Node.js: نسخه 22.16.0.
- `npm test`: شش مجموعه تست موفق، صفر شکست.
- تبدیل رفت‌وبرگشت روزانه در بازه Gregorian 1900 تا 2100.
- مقایسه روزانه در همان بازه با `Intl` Persian calendar ارائه‌شده توسط ICU در محیط Node: بدون اختلاف در این محیط.
- `node --check` برای `Web/calendar-engine.js` و `Web/app.js` موفق.
- XML برای App.xaml، MainWindow.xaml، csproj و app.manifest قابل parse.
- فایل JSON پیش‌نویس Schema قابل parse.
- شناسه‌های HTML تکراری مشاهده نشدند.
- در فایل‌های JavaScript رابط، `innerHTML`، `document.write` و `eval(` یافت نشدند.

این شواهد فقط تست‌های JavaScript و بررسی ایستای محدود را اثبات می‌کنند. مقایسه ICU جایگزین Golden Fixture مستقل و مرجع رسمی برای همه کاربردهای حقوقی/مذهبی نیست.

## موارد اثبات‌نشده / باز

- محیط بسته‌سازی Linux است و `dotnet` و `pwsh` در دسترس نبودند؛ بنابراین C# / WPF Build انجام نشده است.
- برنامه روی Windows اجرا نشده و نمایش واقعی Dock، Popup، Acrylic و Startup تأیید نشده است.
- تفاوت DPI، چند مانیتور، Sleep/Resume، Taskbar edge و رفتار Drag باید روی Windows آزمایش شوند.
- طراحی کامل چندتقویمی، Week/Day/Agenda/Year، تکرار رویداد، Reminder بومی، جست‌وجو، تعطیلات جهانی و ICS هنوز پیاده‌سازی نشده‌اند.
- Schema نسخه 3 فقط Draft است؛ Runtime عمداً به JSON فعلی نسخه 2 دست نزده تا مهاجرت داده بدون فایل نمونه واقعی و Backup آزمایش‌شده انجام نشود.
- نصب‌کننده این بسته فقط برای Developer Preview است و به .NET 10 SDK نیاز دارد؛ برای مشتری نهایی مناسب نیست.
- امضای دیجیتال، Installer تجاری، Upgrade/Repair کامل و Windows CI هنوز انجام نشده‌اند.

## حفاظت از داده

مسیر داده فعلی `%LOCALAPPDATA%\\ShavinCalendar\\ShavinCalendar.data.json` حفظ شده است. نصب‌کننده Desktop Shortcut نمی‌سازد و فقط Shortcut در Startup کاربر جاری ایجاد/به‌روزرسانی می‌کند. حذف برنامه داده و Backupهای کاربر را حفظ می‌کند. با این حال قبل از هر نصب/آزمایش، از فایل داده و تمام Backupها نسخه مستقل بگیرید.

## تصمیم تحویل

این بسته برای ادامه توسعه و اعتبارسنجی مناسب است، اما برای نصب تجاری یا ادعای «تقویم جهانی کامل» مناسب نیست. Gate بعدی الزاماً Build و اجرای واقعی روی Windows، ثبت Screenshot/Log و تکمیل چک‌لیست `WINDOWS_VALIDATION_CHECKLIST_FA.md` است.
