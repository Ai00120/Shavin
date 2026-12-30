# راهنمای مهاجرت — Shavin Calendar 4.0

## مسیر داده

- اصلی: `%LOCALAPPDATA%\ShavinCalendar\ShavinCalendar.data.json`
- چرخشی: `ShavinCalendar.data.json.bak`
- زمان‌دار: `ShavinCalendar.data.json.YYYYMMDD-HHMMSS-fff.<reason>.bak`
- قرنطینه: `ShavinCalendar.data.json.corrupt-*`

## نسخه ۴ و مهاجرت نسخه ۳ به ۴ (P8-02 / ADR-014)

`schemaVersion` از ۳ به ۴ رفت تا قرارداد بخش‌های P4–P6 (`inbox`، `trades`، `focus`
و `attachments` هر رکورد) و سیاست داده‌ی ناشناخته یک‌بار و برای همیشه صریح شود.
مهاجرت `migrateV3ToV4` در `js/core/storage.js` انجام می‌شود و `upgradeData` زنجیره
`v2 → v3 → v4` را یک‌گام‌به‌یک‌گام اجرا می‌کند.

### ترتیب امن نوشتن

1. سند v3 خوانده می‌شود و **دست‌نخورده** در حافظه می‌ماند.
2. `migrateV3ToV4` یک candidate تازه می‌سازد (ورودی هرگز تغییر نمی‌کند).
3. `validateData` روی candidate اجرا می‌شود؛ اگر رد شود، هیچ نوشتنی رخ نمی‌دهد.
4. اولین ذخیره با `reason=migration` به Host می‌رود.
5. `DataFileStore` فایل `pre-migration` می‌سازد و SHA-256 مبدأ و کپی را مقایسه
   می‌کند؛ اگر برابر نباشند، کپی حذف و ذخیره متوقف می‌شود.
6. فایل موقت نوشته و با `File.Replace` جایگزین می‌شود؛ نسخه‌ی قبلی به `.bak` می‌رود.
7. پس از تأیید ذخیره، ورودی دفتر مهاجرت از `backup: "pending"` به
   `backup: "verified"` می‌رود (`confirmMigrationBackup`، idempotent).

### دفتر مهاجرت (`meta.schemaMigrations`)

```json
"schemaMigrations": [
  { "key": "v3-to-v4", "from": 3, "to": 4, "at": "2026-12-17T09:00:00.000Z",
    "backup": "verified",
    "unknownTopLevelKeys": ["x-legacyWidget"],
    "unknownRecordKeys": { "events": ["x-legacyColor"], "tasks": [], "inbox": [], "trades": [] } }
]
```

- `key` کلید idempotency است؛ گام اجراشده دوباره اجرا نمی‌شود و `at` بازنویسی نمی‌شود.
- کلید ناشناخته‌ی سطح‌بالا با مقدارش در سند می‌ماند؛ فقط نامش گزارش می‌شود.
- نام فیلد ناشناخته‌ی هر رکورد گزارش می‌شود؛ مقدارها هرگز در گزارش کپی نمی‌شوند.

### سیاست داده‌ی ناشناخته و RRULE

- کلید سطح‌بالای ناشناخته حفظ می‌شود و در `unknownTopLevelKeys` نام برده می‌شود.
- بخش‌های RRULE خارج از زیرمجموعه (`BYSETPOS` و مانند آن) در
  `recurrence.unsupported` می‌مانند و در خروجی دوباره نوشته می‌شوند (ADR-006).
- رکورد غیرقابل‌بازیابی حذف نمی‌شود؛ با `raw` و `reason` در
  `meta.invalidEvents`/`meta.invalidTasks`/`meta.invalidInboxItems`/
  `meta.invalidTradeEntries`/`meta.invalidFocusSessions` قرنطینه می‌شود.
- شناسه‌ی تکراری با شناسه‌ی تازه جایگزین می‌شود، اما هیچ رکوردی حذف نمی‌شود.

### idempotent بودن

مهاجرت یک **fixed point** است: اجرای دوم (حتی با ساعت متفاوت) هیچ بایتی را جز
`updatedAt`هایی که `normalizeEvent`/`normalizeTask` در هر بارگذاری تازه می‌کنند
تغییر نمی‌دهد، ورودی دفتر تکرار یا دوباره‌تاریخ نمی‌شود و سند خروجی
`serializeData` یکسان است. اثبات در `tests-js/schema-migration.test.js` با
fixtureهای `tests-js/fixtures/schema/` است.

### rollback

1. برنامه را ببندید.
2. فایل `ShavinCalendar.data.json.<timestamp>.pre-migration.bak` را روی
   `ShavinCalendar.data.json` کپی کنید.
3. برنامه را اجرا کنید. اگر فایل اصلی خراب باشد، Host آن را قرنطینه می‌کند و `.bak`
   معتبر را بارگذاری می‌کند.
4. سند v3 بازگردانده‌شده دوباره با همین مسیر به v4 می‌رود؛ مهاجرت idempotent است،
   پس این چرخه داده‌ی تازه تولید نمی‌کند.

### محدودیت

مهاجرت v3→v4 روی داده‌ی واقعی v3 در Windows اجرا نشده است. تست‌های JS (fixtureها،
idempotency، شکست/قطع) و تست‌های Core (backup تأییدشده، دست‌نخوردن فایل اصلی در
شکست) اجرا شده‌اند؛ سناریوی end-to-end باید طبق
`WINDOWS_VALIDATION_CHECKLIST_FA.md` تأیید شود.

## مهاجرت v4 → v5 (sharding سالانه — ADR-016، پیاده‌شده در SHV-07)

`schemaVersion` در این ساخت برابر **۵** است و مهاجرت v4 → v5 در
`ShardedDocumentStore` و `migrateV4ToV5` اجرا می‌شود. قرارداد:

1. سند v4 معتبر خوانده می‌شود؛ یک candidate تازه با `schemaVersion: 5` ساخته
   می‌شود. این گام **هیچ ورودی دفتری** به `meta.schemaMigrations` اضافه نمی‌کند،
   چون شکل سند عوض نمی‌شود و فقط چیدمان فیزیکی تغییر می‌کند؛ ورودی `v3-to-v4`
   دست‌نخورده می‌ماند.
2. `events` و `trades` بر اساس سال جلالی تاریخ خود رکورد (`isoToJalali`) به
   `shards/g000001/<collection>-<JYYYY>.json` تقسیم می‌شوند؛ master و overrideهایش
   با تاریخ master. بقیه‌ی بخش‌ها در سند اصلی می‌مانند.
3. هر shard و سند منطقی ادغام‌شده با `validateData` امروز اعتبارسنجی می‌شوند.
4. backup تأییدشده‌ی `pre-migration` **پیش از** هر نوشتن ساخته و SHA-256 آن مقایسه
   می‌شود (همان مکانیزم امروز).
5. shardها با `.tmp` → fsync → SHA-256 → rename نوشته می‌شوند، سپس سند اصلی با
   `File.Replace` جایگزین می‌شود؛ **سند اصلی تنها نقطه‌ی commit است**.
6. بازخوانی و تأیید هش همه‌ی فایل‌ها، سپس `confirmMigrationBackup` وضعیت را
   `verified` می‌کند.
7. اجرای دوباره fixed point است: نه ورودی دفتری اضافه می‌شود و نه فایلی بازنویسی
   می‌شود.

rollback همان rollback امروز است: فایل `*.pre-migration.bak` روی سند اصلی کپی
می‌شود و پوشه‌ی `shards/` رها یا پاک می‌شود؛ سند v4 دوباره یک‌بار به v5 می‌رود.
ساخت v4 که سند v5 را باز کند، آن را **فقط‌خواندنی** می‌بیند (ADR-014) و هیچ نوشتنی
نمی‌کند. قرارداد کامل (ماتریس قطع، GC نسل‌ها، پشتیبان مجموعه‌ای و ظرفیت) در
`docs/STORAGE_GROWTH_FA.md` است.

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
