# سازگاری iCalendar — Shavin Calendar 4.0

پیاده‌سازی بر پایه RFC 5545 است، اما **زیرمجموعه‌ای مستند** است؛ ادعای پشتیبانی کامل از تمام extensionها را نمی‌کند.

## ورودی پشتیبانی‌شده

| مورد | وضعیت |
|---|---|
| `VCALENDAR`, `VEVENT`, `VALARM` | پشتیبانی |
| `UID`, `DTSTAMP`, `DTSTART`, `DTEND`, `DURATION` | پشتیبانی |
| `SUMMARY`, `DESCRIPTION`, `LOCATION`, `URL` | پشتیبانی |
| `RRULE` با `FREQ`, `INTERVAL`, `COUNT`, `UNTIL`, `BYDAY`, `BYMONTHDAY`, `BYMONTH`, `WKST` | پشتیبانی |
| `RDATE`, `EXDATE`, `RECURRENCE-ID` | پشتیبانی |
| `VALUE=DATE` برای تمام‌روز | پشتیبانی |
| `TZID` و `VTIMEZONE` | `TZID`های IANA پشتیبانی می‌شوند؛ تعریف کامل `VTIMEZONE` بازخوانی نمی‌شود |
| `VALARM` با `ACTION:DISPLAY` و `TRIGGER` | پشتیبانی |
| UTF-8، فارسی، escape، line folding | پشتیبانی |
| UID تکراری | گزارش و تغییر UID برای جلوگیری از بازنویسی |

## ورودی گزارش‌شده اما پشتیبانی‌نشده

- `ATTENDEE`/`ORGANIZER` (ذخیره نمی‌شوند؛ در گزارش unsupported می‌آیند).
- `VTIMEZONE` سفارشی خارج از IANA.
- `RECURRENCE-ID` با `RANGE=THISANDFUTURE` به‌صورت کامل.
- `VALARM` با `ACTION:EMAIL`/`AUDIO`.
- `GEO`, `ATTACH`, `RELATED-TO`, `CONFERENCE`.
- propertyهای ناشناخته: نادیده گرفته نمی‌شوند؛ در `unsupported` گزارش می‌شوند.

## خروجی

- `VCALENDAR` با `VERSION:2.0` و `PRODID`.
- `VEVENT` با UID، DTSTAMP، DTSTART/DTEND.
- رویداد زمان‌دار با `TZID` و `VTIMEZONE` تولیدشده برای منطقه استفاده‌شده.
- رویداد UTC با `Z`.
- تمام‌روز با `VALUE=DATE`.
- `RRULE`, `EXDATE`, `RDATE`, `RECURRENCE-ID`.
- `VALARM` برای reminderها.
- fold کردن خطوط بر اساس بایت UTF-8.

## جریان ورود

1. انتخاب فایل از دیالوگ Native (حداکثر ۵ مگابایت).
2. parse و گزارش خطا/unsupported/duplicate.
3. پیش‌نمایش با تعداد رویداد و strategy: skip/replace/duplicate.
4. انتخاب تقویم مقصد.
5. **پشتیبان‌گیری خودکار قبل از merge** (اگر داده موجود باشد).
6. merge و گزارش نتیجه.

## محدودیت‌های واقعی

- import/export round-trip با چند پیاده‌سازی مستقل به‌طور کامل تست نشده است.
- `VTIMEZONE` ورودی به IANA نگاشت نمی‌شود؛ TZID ناشناخته خطا می‌دهد.
- همه propertyهای امنیتی/حضور/پیوست پشتیبانی نمی‌شوند.
- تست‌های موجود روی fixtureهای داخلی اجرا شده‌اند، نه مجموعهٔ گستردهٔ خارجی.
