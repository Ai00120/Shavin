# راهنمای مهاجرت — Shavin Calendar 4.0

## مسیر داده

- اصلی: `%LOCALAPPDATA%\ShavinCalendar\ShavinCalendar.data.json`
- چرخشی: `ShavinCalendar.data.json.bak`
- زمان‌دار: `ShavinCalendar.data.json.YYYYMMDD-HHMMSS-fff.<reason>.bak`
- قرنطینه: `ShavinCalendar.data.json.corrupt-*`

## مهاجرت نسخه ۲ به ۳

1. سند نسخه ۲ خوانده می‌شود (`version`/`schemaVersion` کمتر از ۳).
2. `migrateV2ToV3` در JavaScript به‌صورت pure و idempotent اجرا می‌شود.
3. رویدادها، یادداشت‌ها، وظایف و تنظیمات به شکل نسخه ۳ نگاشت می‌شوند.
4. `meta.migratedFrom=2` و `meta.migratedAt` ثبت می‌شود.
5. اولین ذخیره با `reason=migration` به Host می‌رود.
6. `DataFileStore` قبل از جایگزینی یک فایل زمان‌دار `pre-migration` می‌سازد و **SHA-256 فایل مبدأ و کپی را مقایسه می‌کند**.
7. فقط پس از موفقیت نوشتن، `meta.migrationBackedUp=true` ذخیره می‌شود.
8. اگر نوشتن شکست بخورد، فایل اصلی دست‌نخورده می‌ماند و پیام خطا نمایش داده می‌شود.

## بازیابی

1. برنامه را ببندید.
2. از پوشه داده، یک فایل `pre-migration` یا `.bak` را کپی کنید.
3. آن را روی `ShavinCalendar.data.json` بگذارید (نام اصلی).
4. برنامه را اجرا کنید؛ اگر فایل اصلی خراب باشد، Host آن را قرنطینه می‌کند و `.bak` معتبر را بارگذاری می‌کند.
5. از تنظیمات → «بازیابی» هم می‌توانید بدون دست‌کاری دستی فایل، یک backup را برگردانید. قبل از بازیابی، Host یک نسخه ایمنی `pre-restore` می‌سازد.

## قواعد ایمنی

- فایل اصلی هرگز با فایل خالی یا ناقص بازنویسی نمی‌شود.
- `.bak` سالم قبل از نوشتن نسخه جدید قربانی نمی‌شود؛ فایل خراب ابتدا قرنطینه می‌شود.
- مهاجرت دوباره روی سند نسخه ۳ اجرا نمی‌شود.
- داده ناشناخته حذف نمی‌شود؛ در `meta.invalidEvents`/`unparsedLegacyEvents` نگه داشته می‌شود.
- پشتیبان‌ها کنار داده و خارج از پوشه نصب هستند.

## محدودیت

مهاجرت با داده واقعی نسخه ۲ روی Windows اجرا نشده است. تست‌های JS مهاجرت و تست‌های .NET پشتیبان/قرنطینه اجرا شده‌اند، اما سناریوی end-to-end روی Windows باید طبق `WINDOWS_VALIDATION_CHECKLIST_FA.md` تأیید شود.
