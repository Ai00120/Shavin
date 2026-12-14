# ممیزی baseline مخزن Shavin

**تاریخ بررسی:** 2026-12-14  
**مخزن:** `Ai00120/Shavin` (Private)  
**Remote branch:** `main`  
**HEAD:** `2f42a97f5b1e5aedf5a1815665b55287c78787cf`  
**آخرین GitHub Actions:** Run `49315571801` — conclusion `success`.

> ممیزی Remote به‌صورت read-only انجام شد. گزارش‌های Working Tree محلی کاربر، وضعیت GitHub main محسوب نمی‌شوند.

## 1. معماری قابل مشاهده

- Windows Host: WPF + WebView2CompositionControl؛ lifecycle، Dock/Popup/Full، Tray، Startup، file dialogs و bridge در `src/ShavinCalendar.App`.
- Web UI: Vanilla JavaScript ES modules در `src/ShavinCalendar.App/Web`; تاریخ/تقویم، timezone، recurrence، model، storage، ICS و holidays در `js/core`.
- .NET Core: ذخیره‌سازی، اعتبارسنجی پیام، مسیر داده و logging در `src/ShavinCalendar.Core`.
- تست‌ها: `tests-js`, `src/ShavinCalendar.Core.Tests`, Browser Integration و Host Bridge mock.
- schema فعلی v3؛ ذخیره محلی در `%LOCALAPPDATA%\ShavinCalendar`؛ سقف مستند ۵MB.

## 2. شکاف‌های مهم تأییدشده در Remote main

1. **P0 — قرارداد داده اولیه:** `MainWindow.xaml.cs` در `PushInitialDataAsync()` تابع `window.receiveData(...)` را صدا می‌زند؛ `bridge.js` در مقابل `window.ShavinHost.receiveData(...)` را تعریف می‌کند. قرارداد Ready/initial data یکپارچه نیست.
2. **P0 — خروج امن:** `app.js` ذخیره را با debounce زمان‌بندی می‌کند؛ `OnClosing` در Host فقط به Dock برمی‌گردد و Flush/ACK صریح برای خروج نهایی در مسیر قابل مشاهده نیست.
3. **P1 — حفظ رویداد هنگام ویرایش:** `dialogs.js` مدت را از مقدار ساعت گرد می‌کند، reminders را از یک select واحد بازسازی می‌کند و recurrence را با `byMonth=[]`, `byMonthDay=[]`, `wkst='MO'` می‌سازد. ویرایش عنوان/شرح می‌تواند فیلدهای نامرتبط را تغییر دهد.
4. **P1 — Import تراکنشی:** مسیرهای `importJson()` و `importICS()` در `app.js` `mergeEvents(this.data, ...)` را فراخوانی می‌کنند؛ helper هدف را mutate می‌کند. Candidate-copy/preflight باید در caller اثبات شود.
5. **P1 — Preferences ناسالم:** defaulting وجود دارد، اما recovery برای ساختارهای خراب و startup باید با fixtureهای ناسالم اثبات شود.
6. **P2 — Dock/Hover:** `dockBtn` فقط click handler دارد؛ pointer hover state/timer در مسیر UI مشاهده نشد. `bridge.drag()` موجود است، اما wiring جابه‌جایی خود Dock از سورس UI اثبات نشده است.
7. **P2 — خوانایی Dock:** اندازه native فعلی 72×72 و CSS ساعت/ماه Dock برابر 8.5px است.
8. **P2 — عملکرد:** `refresh()` در `app.js` هر سه سطح Dock/Popup/Full را render می‌کند؛ profiling واقعی هنوز لازم است. بهینه‌سازی قبل از baseline ممنوع.
9. **یادآورها:** مدل تا ۸ reminder را می‌پذیرد، اما فرم رویداد یک reminder را نمایش می‌دهد؛ Tray balloon جایگزین Windows Toast/Action Center یا scheduler پایدار OS نیست.
10. **iCalendar/holidays:** import کامل custom `VTIMEZONE` و بعضی RRULEهای پیشرفته محدودند؛ Holiday ایران در اسناد فعلی غیررسمی و مجوز بازتوزیع تأییدنشده توصیف شده است.

## 3. وضعیت تست و شواهد

- Remote docs گزارش تاریخی 69 JS / 23 .NET و Browser Chromium را می‌دهند؛ بخش‌های raw همان اسناد شمارش‌های دیگری (68 JS / 21 .NET) نیز نشان می‌دهند. بنابراین این اعداد فقط سابقه سند هستند، نه نتیجه baseline تازه.
- آخرین Actions Run روی Windows runner با conclusion موفق است؛ workflow build، test، publish و installer pipeline را اجرا می‌کند. Comment خود workflow تصریح می‌کند smoke test تعاملی WPF/WebView2 نیازمند اعتبارسنجی دستی است.
- گزارش Working Tree محلی کاربر (خارج از Remote main): JS 80/80، .NET 36/36، Host Bridge 19 پیام، Browser Integration شامل 12 screenshot و صفر console errors. این نتایج باید پس از ادغام و روی snapshot دقیق دوباره اجرا شوند.
- اجرای واقعی WPF/WebView2، focus، DPI مختلط، چندمانیتوره، notification actions و نصب/ارتقا/حذف باید با شواهد Windows ثبت شود؛ CI موفق به‌تنهایی این‌ها را اثبات نمی‌کند.

## 4. سابقه تثبیت محلی گزارش‌شده

- مرحله ۱: قرارداد Host/UI و Ready/initial data handshake، timeout/retry و جلوگیری از Save سند خالی.
- مرحله ۲: معیار canonical UTF-8، پذیرش legacy pretty/escaped، Import candidate و atomic export/write؛ اصلاح تکمیلی سقف raw legacy و import transactional نیز گزارش شده است.
- مرحله ۳: حفظ duration، همه reminders و RRULE در event edit هنوز در انتظار اجرا/گزارش است.

این موارد فقط بر اساس گزارش کاربر ثبت شده‌اند؛ تا مشاهده diff/snapshot محلی، نباید به Remote `main` نسبت داده شوند.

## 5. تصمیم اجرایی

ابتدا P1: تطبیق snapshot محلی با Remote، تأیید handshake و persistence، حفظ event metadata، Import/Export، Flush خروج و recovery preferences. پس از بستن P1، P2 Dock/Hover آغاز شود. هیچ migration schema بدون ADR، backup verified و fixtureهای legacy اجرا نشود.
