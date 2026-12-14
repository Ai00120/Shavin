# چک‌لیست اعتبارسنجی Windows — Shavin Calendar 3.1.0

**این چک‌لیست باید روی Windows واقعی اجرا و تکمیل شود.** اجرای تست‌های Node به‌تنهایی جای این شواهد را نمی‌گیرد.

## قبل از Build
- [ ] از `ShavinCalendar.data.json` و تمام `.bak`ها نسخه پشتیبان مستقل گرفته شد.
- [ ] نسخه .NET SDK 10 و نسخه WebView2 Runtime ثبت شد.
- [ ] ZIP و Source SHA-256 ثبت شد.
- [ ] برنامه قبلی به‌طور کامل بسته شده است.

## Build و نصب
- [ ] `Install-ShavinCalendar.cmd` با .NET 10 SDK اجرا شد.
- [ ] Restore/Build/Publish بدون خطا انجام شد.
- [ ] EXE در `%LOCALAPPDATA%\Programs\ShavinCalendar` وجود دارد.
- [ ] Startup link فقط در پوشه Startup کاربر جاری ایجاد شد.
- [ ] هیچ Desktop Shortcut ساخته نشد.
- [ ] داده و Backup قبلی بدون تغییر باقی ماندند.

## Startup / WebView2
- [ ] Dock واقعاً روی دسکتاپ دیده می‌شود.
- [ ] Log شامل NavigationCompleted و Ready handshake است.
- [ ] WebView2 خطای XAML/Composition ندارد.
- [ ] اجرای دوم، Instance دوم نمی‌سازد و پنجره اول را فعال می‌کند.
- [ ] بستن Popup با کلیک بیرون، Modal را ناخواسته نمی‌بندد.
- [ ] Settings از Popup و Full باز می‌شود.
- [ ] Drag از Header عمل می‌کند و دکمه‌ها/تقویم Drag ایجاد نمی‌کنند.

## داده
- [ ] یادداشت جدید ذخیره و پس از Restart بازیابی شد.
- [ ] رویداد جدید ثبت شد.
- [ ] رویداد موجود ویرایش شد.
- [ ] رویداد حذف شد.
- [ ] فایل اصلی و `.bak` با JSON parser معتبرند.
- [ ] تست قطع اجباری در زمان نوشتن فقط روی کپی داده انجام شد و بازیابی بررسی شد.

## Windows Matrix
- [ ] 100% DPI
- [ ] 125% DPI
- [ ] 150% DPI
- [ ] 200% DPI
- [ ] یک مانیتور
- [ ] دو مانیتور با DPI یکسان
- [ ] دو مانیتور با DPI متفاوت
- [ ] جابه‌جایی مانیتور / Sleep / Resume
- [ ] Taskbar پایین و Auto-hide
- [ ] Restart / Logoff / Login

## Evidence
- [ ] Screenshot Dock
- [ ] Screenshot Popup
- [ ] Screenshot Full
- [ ] Screenshot Settings from Popup
- [ ] Screenshot event edit
- [ ] Log startup
- [ ] Event Viewer errors after latest run
- [ ] Build/Publish output
- [ ] Result of every failed case with reproduction steps
