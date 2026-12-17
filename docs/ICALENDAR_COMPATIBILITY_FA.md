# سازگاری iCalendar — Shavin Calendar 4.0

پیاده‌سازی بر پایه RFC 5545 است، اما **زیرمجموعه‌ای مستند** است؛ ادعای پشتیبانی کامل از تمام extensionها را نمی‌کند.
سیاست P8-01 (ICAL-01، DAT-08، CAL-03): هر ورودی معتبر در همین زیرمجموعه باید import → export → import را بدون تغییر بگذراند، و هر چیزی که ذخیره نمی‌شود باید در گزارش import و در هشدار export دیده شود. هیچ propertyای بی‌صدا حذف نمی‌شود (ADR-006).

## ورودی پشتیبانی‌شده

| مورد | وضعیت |
|---|---|
| `VCALENDAR`, `VEVENT`, `VALARM` | پشتیبانی |
| `UID`, `DTSTAMP`, `DTSTART`, `DTEND`, `DURATION` | پشتیبانی |
| `SUMMARY`, `DESCRIPTION`, `LOCATION`, `URL` | پشتیبانی |
| `CATEGORIES` (اولین دسته؛ ویرگول escape‌شده جدا نمی‌شود) | پشتیبانی |
| `PRIORITY` | پشتیبانی (نگاشت به urgent/high/normal/low) |
| `STATUS` | پشتیبانی (CONFIRMED/TENTATIVE/CANCELLED) |
| `COLOR` | پشتیبانی اگر `#rrggbb` باشد؛ در غیر این صورت گزارش می‌شود |
| `CREATED` | پشتیبانی (به `createdAt` نگاشت و در export نوشته می‌شود) |
| `RRULE` با `FREQ` (DAILY/WEEKLY/MONTHLY/YEARLY)، `INTERVAL`, `COUNT`, `UNTIL`, `BYDAY`, `BYMONTHDAY`, `BYMONTH`, `WKST` | پشتیبانی |
| `RRULE` با سایر بخش‌ها (مثل `BYHOUR`, `BYSETPOS`, `BYYEARDAY`) | بخش ناشناخته **حفظ** می‌شود و به‌صورت `RRULE:BYHOUR` گزارش می‌شود |
| `RRULE` با `FREQ=HOURLY/MINUTELY/SECONDLY` یا قاعدهٔ ناخوانا | رویداد با یک رخداد (بدون تکرار) import می‌شود، `RRULE` گزارش و در warning نام‌بردار می‌شود |
| `RDATE`, `EXDATE`, `RECURRENCE-ID` | پشتیبانی |
| `VALUE=DATE` برای تمام‌روز | پشتیبانی (تاریخ فقط‌روز؛ هرگز به instant تبدیل نمی‌شود) |
| `TZID` | IANA، شناسهٔ ویندوز (`W. Europe Standard Time`) و شناسهٔ پیشونددار (`/mozilla.org/20050126_1/Asia/Tehran`) به IANA نگاشت می‌شوند؛ نگاشت در گزارش به‌صورت warning می‌آید |
| `VTIMEZONE` | تعریف بازخوانی نمی‌شود؛ منبع حقیقت `TZID` و پایگاه‌دادهٔ IANA است (به «محدودیت‌ها» نگاه کنید) |
| `VALARM` با `ACTION:DISPLAY` و `TRIGGER` منفی (`-PT15M`, `-P1D`) | پشتیبانی |
| `VALARM` با `TRIGGER;RELATED=END` | پشتیبانی (به آفست نسبت به شروع تبدیل می‌شود) |
| `VALARM` با `ACTION:DISPLAY`، `TRIGGER` و `DESCRIPTION` | تنها propertyهای خوانده‌شده؛ هر property دیگر (مثل `REPEAT`/`DURATION`/`ATTENDEE`) به‌صورت `VALARM:<NAME>` گزارش می‌شود |
| `METHOD:PUBLISH` | پذیرفته و گزارش نمی‌شود؛ ورود یک فایل دقیقاً همان معنای انتشار است |
| `VERSION:2.0` | پذیرفته؛ نسخهٔ دیگر (مثلاً `VERSION:1.0`) به‌صورت `VERSION:<value>` گزارش می‌شود |
| UTF-8، فارسی، escape، line folding | پشتیبانی |
| UID تکراری | گزارش و تغییر UID برای جلوگیری از بازنویسی |
| `RECURRENCE-ID` پیش از master خود در فایل | درست به master متصل می‌شود (ترتیب کامپوننت‌ها اهمیت ندارد) |
| `RECURRENCE-ID` بدون master در همان فایل | به‌عنوان یک رخداد مستقل نمایش داده می‌شود و در warning گزارش می‌شود |

## ورودی گزارش‌شده اما پشتیبانی‌نشده

این موارد import نمی‌شوند، اما **در گزارش import و در فهرست `unsupported` دیده می‌شوند**؛ propertyهای سطح رویداد و آلارم روی خود رویداد (`unsupportedProperties`) ذخیره می‌شوند تا در export هم تکرار شوند، و متادیتای سطح تقویم فقط در گزارش (`unsupportedCalendar`) می‌آید:

- `ATTENDEE`, `ORGANIZER`, `CONFERENCE`, `GEO`, `ATTACH`, `RELATED-TO`.
- `SEQUENCE`, `CLASS`, `TRANSP`, `LAST-MODIFIED` (مدل داده جای ذخیرهٔ آن‌ها را ندارد).
- `VALARM` با `ACTION:EMAIL`/`AUDIO` (`VALARM:EMAIL`).
- `VALARM` با `REPEAT`/`DURATION` (`VALARM:REPEAT`, `VALARM:DURATION`) و هر property دیگر آلارم (`VALARM:<NAME>`)؛ یک یادآوری ذخیره می‌شود و تکرار آن گزارش می‌شود، نه اینکه بی‌صدا تک‌بار شود.
- `TRIGGER` مثبت (پس از شروع) یا absolute (`VALARM:TRIGGER`)؛ جابه‌جا کردن آن به «قبل از شروع» انجام نمی‌شود.
- `RECURRENCE-ID` با `RANGE=THISANDFUTURE` (`RECURRENCE-ID:RANGE`)؛ فقط همان رخداد جایگزین می‌شود.
- کامپوننت‌های غیرپشتیبانی‌شده (`VTODO`, `VJOURNAL`, `VFREEBUSY`, …) در `unsupportedComponents`.
- `TZID` ناشناخته: رویداد با خطای صریح import نمی‌شود (هیچ منطقه‌ای حدس زده نمی‌شود).
- propertyهای ناشناخته (`X-…`): در `unsupported` گزارش می‌شوند.
- propertyهای سطح `VCALENDAR` (`X-WR-TIMEZONE`, `REFRESH-INTERVAL`, `SOURCE`, `X-PUBLISHED-TTL`, …) و `METHOD` غیر از `PUBLISH` (`METHOD:REQUEST`, `METHOD:CANCEL`, `METHOD:REPLY`): در فهرست `unsupportedCalendar` گزارش می‌شوند و در `unsupported` هم می‌آیند. سند هیچ فیلدی برای متادیتای تقویم ندارد، پس این‌ها فقط در گزارش import دیده می‌شوند و روی رکورد ذخیره نمی‌شوند؛ در export هم نوشته نمی‌شوند (یک فایل `METHOD:CANCEL` به‌عنوان تقویم عادی بازمنتشر نمی‌شود).

## خروجی

- `VCALENDAR` با `VERSION:2.0` و `PRODID`.
- `VEVENT` با `UID`، `DTSTAMP`، `CREATED`، `DTSTART`/`DTEND`.
- رویداد زمان‌دار با `TZID` و `VTIMEZONE` تولیدشده برای منطقهٔ استفاده‌شده؛ `DTSTART` هر تغییر ساعت به وقت محلیِ **قبل از تغییر** نوشته می‌شود (مثل `DTSTART:19700329T020000` برای اروپا/آمستردام) و آفست‌ها با `zoneOffsetMinutes` بررسی می‌شوند.
- رویداد UTC با `Z`.
- `DTEND` از `durationMinutes` (دقیقهٔ واقعی) ساخته می‌شود، نه از `end` تقویمی؛ بنابراین رویدادی که از تغییر ساعت عبور می‌کند طول خود را از دست نمی‌دهد.
- تمام‌روز با `VALUE=DATE` (و `DTEND` انحصاری = روز بعد).
- `RRULE` (به‌همراه بخش‌های ناشناختهٔ حفظ‌شده)، `EXDATE`, `RDATE`, `RECURRENCE-ID`.
- `EXDATE`/`RDATE`/`RECURRENCE-ID` بر اساس نوع مقدار: `;VALUE=DATE` برای تاریخ فقط‌روز، `;TZID=` برای زمان‌دار، `Z` برای UTC.
- `SUMMARY`, `DESCRIPTION`, `LOCATION`, `URL`, `CATEGORIES`, `COLOR`, `PRIORITY`, `STATUS`.
- `VALARM` برای هر reminder.
- fold کردن خطوط بر اساس بایت UTF-8 (حداکثر ۷۵ بایت).
- propertyهای پشتیبانی‌نشده **نوشته نمی‌شوند**؛ رابط کاربری پس از export یک هشدار با نام آن‌ها نشان می‌دهد (`icsExportUnsupported`).

## جریان ورود

1. انتخاب فایل از دیالوگ Native (حداکثر ۵ مگابایت).
2. parse و گزارش خطا/unsupported/کامپوننت‌های ناشناخته/UID تکراری/warningهای DST.
3. پیش‌نمایش با تعداد رویداد و strategy: skip/replace/duplicate. اگر هیچ رویداد معتبری نباشد، دکمهٔ تأیید غیرفعال است و سند دست‌نخورده می‌ماند.
4. انتخاب تقویم مقصد.
5. **پشتیبان‌گیری خودکار قبل از merge** (اگر داده موجود باشد).
6. merge و گزارش نتیجه.

## آزمون‌ها

- `tests-js/ics-roundtrip.test.js` — golden round-trip روی fixtureهای `tests-js/fixtures/ics/` (Google، Outlook، Outlook با `METHOD:CANCEL`، Apple، Mozilla) و آزمون‌های AC-1…AC-4 و CAL-03، از جمله گزارش متادیتای سطح تقویم و آلارم تکرارشونده.
- `tests-js/ics.test.js` — رفتار پایهٔ parser/writer.
- `tests-js/browser/ics-import.mjs` — پیش‌نمایش، گزارش، غیرفعال بودن تأیید برای فایل بی‌استفاده، عدم تغییر سند و هشدار export.

## محدودیت‌های واقعی

- تعریف کامل `VTIMEZONE` ورودی بازخوانی نمی‌شود؛ `TZID` به IANA نگاشت می‌شود. اگر فایلی فقط `VTIMEZONE` سفارشی بدون `TZID` قابل نگاشت داشته باشد، رویداد import نمی‌شود و خطا گزارش می‌شود.
- متادیتای سطح تقویم (`METHOD`, `X-WR-TIMEZONE`, `REFRESH-INTERVAL`, …) و تکرار آلارم (`REPEAT`/`DURATION`) جایی در سند ندارند: در گزارش import نام برده می‌شوند، اما در export بازنویسی نمی‌شوند؛ ادعای round-trip برای آن‌ها وجود ندارد.
- propertyهای پشتیبانی‌نشده حفظ نمی‌شوند (فقط گزارش می‌شوند)؛ ادعای round-trip فقط برای زیرمجموعهٔ بالا معتبر است.
- `VALARM` فقط `ACTION:DISPLAY` را می‌پذیرد؛ آفست absolute یا «پس از شروع» پشتیبانی نمی‌شود.
- `RANGE=THISANDFUTURE` پشتیبانی نمی‌شود.
- همهٔ propertyهای امنیتی/حضور/پیوست پشتیبانی نمی‌شوند.
- fixtureها بازسازی‌شده از شکل خروجی چند صادرکنندهٔ شناخته‌شده‌اند، نه export واقعی یک حساب کاربری؛ تعامل با Outlook/Google واقعی همچنان باید با فایل واقعی آزموده شود.
- آزمون Windows/WebView2 برای این مسیر انجام نشده است؛ دیالوگ فایل Native در Linux اجرا نمی‌شود.
