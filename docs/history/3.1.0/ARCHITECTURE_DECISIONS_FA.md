# تصمیم‌های معماری — Shavin Calendar 3.1.0

**تاریخ:** 2026-12-13

## ADR-001 — Host فعلی WPF/WebView2 حفظ می‌شود تا زمان Spike

**تصمیم:** در این بسته مهاجرت به WinUI 3 انجام نمی‌شود.

**دلیل:** پروژه موجود WPF + WebView2CompositionControl دارد. قبل از مهاجرت Host باید ثابت شود مشکل اصلی با ترتیب initialization، lifecycle و Acrylic قابل حل نیست. تغییر پلتفرم قبل از Gate اجرایی ریسک بزرگی است.

**Gate باز:** مقایسه WPF Composition با WinUI 3 روی Windows واقعی از نظر Acrylic، شفافیت، Topmost، Drag، multi-monitor، DPI و startup.

## ADR-002 — .NET 10 LTS هدف نسخه جدید است

**تصمیم:** Target به `net10.0-windows10.0.17763.0` تغییر یافت.

**دلیل:** .NET 10 LTS در زمان تهیه بسته فعال است و انتخاب محافظه‌کارانه‌تری برای پشتیبانی بلندمدت نسبت به .NET 8 خارج از پشتیبانی است.

**ریسک باز:** Build و Runtime باید روی Windows CI/سیستم واقعی انجام شود؛ این محیط فاقد Windows/.NET SDK است.

## ADR-003 — WebView2 فقط پس از Navigation + JS Ready آماده است

**تصمیم:** Host از دو شرط مستقل استفاده می‌کند: NavigationCompleted موفق و پیام `ready` از JavaScript با Protocol version 1.

**دلیل:** شروع Process یا تنظیم `Browser.Source` به معنی آماده بودن DOM و کنترل‌های تقویم نیست.

## ADR-004 — Current-user Single Instance

**تصمیم:** Named Mutex و Activation Event با نام وابسته به SID کاربر جاری استفاده می‌شود.

**دلیل:** جلوگیری از Dock تکراری، نوشتن هم‌زمان JSON و دسترسی هم‌زمان به WebView2 User Data folder.

## ADR-005 — JSON v2 فعلاً حفظ می‌شود

**تصمیم:** Runtime در 3.1.0 همچنان داده‌های قبلی را با شکل v2 می‌خواند/می‌نویسد؛ تغییر Schema به v3 در این بسته انجام نشده است.

**دلیل:** نمونه واقعی فایل داده کاربر همراه ZIP موجود نبود. ساخت Migration بدون fixture واقعی می‌تواند به از دست رفتن یادداشت/رویداد منجر شود.

**اقدام بعدی:** دریافت یک کپی Sanitized از JSON (بدون محتوای شخصی) یا تولید fixture ساختگی سازگار، تدوین Migration idempotent و تست کامل قبل از فعال‌سازی v3.

## ADR-006 — تاریخ داخلی محصول چندتقویمی خواهد شد

**تصمیم پیشنهادی برای نسخه بعد:** تاریخ‌های تمام‌روز به‌صورت date-only Gregorian ISO؛ رویدادهای زمان‌دار به‌صورت UTC instants همراه IANA TZID؛ نمایش شمسی/قمری/Gregorian فقط در لایه Adapter.

**وضعیت:** در 3.1.0 هنوز پیاده‌سازی نشده است؛ طرح در `DATA_SCHEMA_V3_DRAFT.json` آمده است.

## ADR-007 — Local-first و تبادل استاندارد

**تصمیم محصول:** داده شخصی به‌صورت Local-first، بدون Sync پنهان. تبادل فایل `.ics` با پشتیبانی زمان و recurrence طبق RFC 5545 در فاز جداگانه.

**وضعیت:** در 3.1.0 هنوز Import/Export عملیاتی نیست.
