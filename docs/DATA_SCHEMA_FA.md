# طرح داده نسخه ۴ — Shavin Calendar 4.0

> **به‌روزرسانی (ADR-016):** `SCHEMA_VERSION` فعلی **۵** است. نسخهٔ ۴ همان طرح
> بخش‌های این سند است؛ نسخهٔ ۵ فقط برای شارد‌بندی سالانهٔ `events`/`trades`
> اضافه شد و هیچ رکوردی را مهاجرت نداد (migrateV4ToV5 یک گام نسخه‌ای و
> fixed point است). جزئیات در `docs/STORAGE_GROWTH_FA.md` و ADR-016؛
> نمونه‌های `"schemaVersion": 4` در این سند نمونه‌های تاریخی‌اند.

سند داده یک فایل JSON UTF-8 با سقف ۵ مگابایت (بایت UTF-8 شکل canonical) است. مسیر اصلی:

`%LOCALAPPDATA%\ShavinCalendar\ShavinCalendar.data.json`

## ساختار سطح بالا

```json
{
  "schemaVersion": 4,
  "appVersion": "4.0.0-preview.1",
  "preferences": {},
  "calendars": [],
  "categories": [],
  "events": [],
  "tasks": [],
  "notes": {},
  "inbox": [],
  "focus": { "targetMinutes": 120, "sessions": [], "active": null },
  "trades": [],
  "holidays": { "userOverrides": {}, "disabledDatasets": [] },
  "meta": {}
}
```

| فیلد | نوع | توضیح |
|---|---|---|
| `schemaVersion` | number | باید `4` باشد (ADR-014). سند با عدد بزرگ‌تر فقط‌خواندنی باز می‌شود. |
| `preferences` | object | زبان، تقویم اصلی/فرعی، منطقه زمانی، اولین روز هفته، ارقام، تم، چگالی، شماره هفته، تعطیلات، یادآورها، Startup. |
| `calendars` | array | تقویم‌های قابل نمایش؛ هر آیتم `id`، `nameFa`، `nameEn`، `color`، `visible`، `readonly`. |
| `categories` | array | دسته‌ها با `id`، نام فارسی/انگلیسی و رنگ. |
| `events` | array | رویدادهای master و overrideها. |
| `tasks` | array | وظایف مستقل از رویداد. |
| `notes` | object | کلید `YYYY/MM/DD` جلالی، مقدار متن. |
| `inbox` | array | صندوق ورودی: متن خام و آیتم ناقص. بخش افزودنی و اختیاری است؛ سندی که این کلید را ندارد با `[]` بارگذاری می‌شود. |
| `focus` | object | جلسه‌ی تمرکز (P5-05): هدف روزانه، تاریخچه‌ی جلسه‌های بسته‌شده و جلسه‌ی باز. بخش افزودنی و اختیاری است؛ سندی که این کلید را ندارد با پیش‌فرض بارگذاری می‌شود. |
| `trades` | array | طرح پیش از معامله (P6-02) و نتیجه‌ی پس از معامله (P6-03): ستاپ، دلیل ورود، شرط ابطال، ریسک برنامه‌ریزی‌شده، چک‌لیست و تصمیم کاربر، و بخش اختیاری `postTrade` (نتیجه، سود/زیان با واحد، دلیل خروج، میزان پایبندی، آموخته‌ها و ارجاع پیوست/نمودار). بخش افزودنی و اختیاری است؛ سندی که این کلید را ندارد با `[]` بارگذاری می‌شود. |
| `holidays` | object | override کاربر و datasetهای غیرفعال. |
| `meta` | object | زمان ساخت/به‌روزرسانی، دفتر مهاجرت `schemaMigrations`، `firedReminders`، `reminderActions`، خطاهای مهاجرت، `invalidEvents`/`invalidTasks`/`invalidInboxItems`/`invalidFocusSessions`/`invalidTradeEntries`. |

## دفتر مهاجرت و داده‌ی ناشناخته (v4)

`schemaVersion` از ۳ به ۴ رفت تا قرارداد بخش‌های P4–P6 و سیاست داده‌ی ناشناخته
یک‌بار و برای همیشه صریح شود (ADR-014). مهاجرت `migrateV3ToV4` pure، تراکنشی و
idempotent است: سند ورودی را تغییر نمی‌دهد، در اجرای دوم حتی یک بایت را عوض نمی‌کند
و هر گام اجراشده را در دفتر ثبت می‌کند.

```json
"meta": {
  "createdAt": "2026-12-01T08:00:00.000Z",
  "updatedAt": "2026-12-17T09:00:00.000Z",
  "schemaMigrations": [
    {
      "key": "v3-to-v4",
      "from": 3,
      "to": 4,
      "at": "2026-12-17T09:00:00.000Z",
      "backup": "pending",
      "unknownTopLevelKeys": ["x-legacyWidget"],
      "unknownRecordKeys": { "events": ["x-legacyColor"], "tasks": [], "inbox": [], "trades": [] }
    }
  ]
}
```

- `key` کلید idempotency است (`v2-to-v3`، `v3-to-v4`). یک گام دوباره اجرا نمی‌شود و
  `at` موجود هرگز بازنویسی نمی‌شود.
- `backup` تا تأیید Host روی `pending` است و پس از ذخیره‌ی موفق با
  `reason=migration` و مقایسه‌ی SHA-256 فایل `pre-migration`، به `verified` می‌رود
  (`confirmMigrationBackup`، idempotent).
- `unknownTopLevelKeys` فقط **نام** کلیدهای سطح‌بالایی است که این نسخه نمی‌شناسد؛
  خودِ کلید و مقدارش بدون تغییر در سند می‌مانند.
- `unknownRecordKeys` فقط **نام** فیلدهای ناشناخته‌ی هر رکورد است. مقدارها هرگز در
  گزارش کپی نمی‌شوند (SEC-02) و گزارش حداکثر ۴۰ نام در هر مجموعه نگه می‌دارد.
- سندی که `schemaVersion` آن بزرگ‌تر از ۴ باشد فقط‌خواندنی می‌ماند و هیچ ورودی
  مهاجرت برایش ساخته نمی‌شود؛ پس هیچ نوشتنی روی آن رخ نمی‌دهد.
- سندی که `schemaVersion: 4` دارد ولی ورودی `v3-to-v4` را ندارد (مثلاً فایل
  دست‌ویرایش‌شده یا نوشته‌شده با نسخه‌ای که دفتر نداشت) هنگام بارگذاری همان ورودی
  را با `backup: "pending"` می‌گیرد؛ یعنی تا تأیید Host، اولین نوشتن یک نوشتن
  مهاجرت با backup تأییدشده است. سند عادی این برنامه همیشه ورودی `verified` را
  همراه دارد و در حالت پایدار هیچ نوشتن اضافه‌ای رخ نمی‌دهد.

> یادداشت مستندات: سندهای قابلیت‌هایی که پیش از P8-02 نوشته شده‌اند
> (`TASK_LIFECYCLE_FA.md`، `INBOX_FA.md`، `FOCUS_MODE_FA.md`، `TRADE_JOURNAL_FA.md`
> و مانند آن‌ها) عبارت «`schemaVersion` همان ۳ می‌ماند» را دارند، چون آن وظیفه‌ها
> واقعاً نسخه را بالا نبردند. از ADR-014 به بعد، مرجع نسخه همین سند و
> `docs/MIGRATION_GUIDE_FA.md` است و نسخه‌ی جاری **۴** است.

## رویداد

```json
{
  "id": "evt_...",
  "uid": "evt_...@shavin.calendar",
  "calendarId": "personal",
  "title": "جلسه",
  "description": "",
  "location": "",
  "url": "",
  "allDay": false,
  "start": { "date": "2026-12-13", "time": "09:00", "tz": "Asia/Tehran" },
  "end": { "date": "2026-12-13", "time": "10:00", "tz": null },
  "durationMinutes": 60,
  "timeZoneId": "Asia/Tehran",
  "recurrence": {
    "freq": "WEEKLY", "interval": 1, "count": 12, "until": null,
    "byDay": [{ "day": "MO", "ordinal": null }],
    "byMonth": [], "byMonthDay": [], "wkst": "MO", "unsupported": []
  },
  "exdates": [],
  "rdates": [],
  "overrides": [],
  "recurrenceId": null,
  "reminders": [{ "minutesBefore": 15, "method": "popup" }],
  "category": "work",
  "color": "#4f8cff",
  "priority": "normal",
  "status": "confirmed",
  "attendees": [],
  "createdAt": "2026-12-13T00:00:00.000Z",
  "updatedAt": "2026-12-13T00:00:00.000Z"
}
```

قواعد:

- `allDay=true` یعنی `start.time=null` و `end` تاریخ‌محور؛ زمان midnight ذخیره نمی‌شود.
- رویداد زمان‌دار `start.tz` دارد و `durationMinutes` مدت واقعی است.
- `recurrence` در فضای ساعت دیواری محاسبه می‌شود تا ۰۹:۰۰ دوشنبه در DST ثابت بماند.
- `overrides` رخدادهای استثنا با `recurrenceId` هستند.
- `exdates` و `rdates` تاریخ یا `YYYY-MM-DDTHH:mm` هستند.
- `status=cancelled` در رخدادهای master نادیده گرفته می‌شود؛ override لغوشده نمایش داده نمی‌شود.
- `recurrence.unsupported` بخش‌های RRULE خارج از زیرمجموعه پشتیبانی‌شده (مثل `BYSETPOS`) را به‌صورت متن خام نگه می‌دارد و در خروجی دوباره نوشته می‌شود؛ حذف نمی‌شوند.
- `unsupportedProperties` (اختیاری، فقط وقتی خالی نیست) نام خصیصه‌های `.ics` پشتیبانی‌نشده را برای گزارش نگه می‌دارد.
- ویرایش رویداد فقط فیلدهای فرم را بازنویسی می‌کند؛ `durationMinutes`، همه‌ی `reminders`، `recurrence` (شامل `byMonth`/`byMonthDay`/`wkst`/`unsupported`)، `exdates`، `rdates` و `overrides` از رویداد ذخیره‌شده برداشته می‌شوند.

## وظیفه

```json
{
  "id": "task_...",
  "title": "خرید کتاب",
  "notes": "",
  "status": "todo",
  "done": false,
  "completedAt": null,
  "dueDate": "2026-12-13",
  "dueTime": null,
  "priority": "normal",
  "category": null,
  "estimateMinutes": 45,
  "nextAction": "سفارش از کتاب‌فروشی",
  "links": [{ "kind": "event", "id": "evt_..." }, { "kind": "note", "id": "1405/09/25" }],
  "reminderMinutes": null,
  "createdAt": "...",
  "updatedAt": "..."
}
```

قواعد:

- `status` یکی از `todo`، `in_progress`، `done`، `cancelled` است و منبع حقیقت وضعیت. جدول transition در `docs/TASK_LIFECYCLE_FA.md` آمده است.
- `done` آینه‌ی سازگاری `status === 'done'` است تا نسخه‌ای که فقط boolean v3 را می‌شناسد همان وضعیت را نشان دهد؛ هرگز مستقل از `status` خوانده نمی‌شود.
- `completedAt` با `status` سازگار است: فقط برای `done` مقدار دارد، در `todo`/`in_progress`/`cancelled` برابر `null` است و `validateData` سند ناسازگار را رد می‌کند.
- `estimateMinutes` عدد صحیح ۰ تا ۱۰۰۸۰ (یک هفته) یا `null`؛ مدت واقعی نیست، تخمین است.
- `nextAction` (حداکثر ۵۰۰ نویسه) قدم بعدی را مستقل از `title` نگه می‌دارد.
- `links` حداکثر ۸ ارجاع `{ kind, id }` با `kind` برابر `event` یا `note` است؛ ارجاع است نه کپی (ADR-002). `id` رویداد `evt_...` و `id` یادداشت کلید جلالی `YYYY/MM/DD` است.
- وظیفه‌ای که پیش از این مدل نوشته شده فقط `done` دارد؛ هنگام بارگذاری `status` از آن مشتق می‌شود (idempotent) و این مدل به‌تنهایی نسخه‌ی سند را بالا نمی‌برد. جزئیات در `docs/TASK_LIFECYCLE_FA.md`.
- رویداد و وظیفه دو مدل جدا می‌مانند: فیلدهای رویداد (`start`، `durationMinutes`، `recurrence`، `uid`، `attendees`) در وظیفه وجود ندارد و برعکس.

## صندوق ورودی (Inbox)

```json
{
  "id": "inbox_...",
  "rawText": "زنگ به دکتر — یا فقط یک ایده خام",
  "suggestedKind": "task",
  "kind": null,
  "state": "draft",
  "createdAt": "2026-12-16T09:00:00.000Z",
  "updatedAt": "2026-12-16T09:00:00.000Z",
  "convertedTo": null,
  "deletedAt": null
}
```

قواعد:

- `rawText` همان چیزی است که کاربر نوشت (۱ تا ۲۰۰۰ نویسه، فاصله‌های ابتدا/انتها حذف می‌شود)؛ هیچ تحلیل یا بازنویسی روی آن انجام نمی‌شود.
- `suggestedKind` پیشنهاد است و `kind` تصمیم تأییدشده‌ی کاربر. `kind = null` یعنی هنوز تأیید نشده و `suggestedKind` تنها راهنماست (ADR-007).
- مقادیر مجاز `suggestedKind`/`kind`: `idea | note | task | event | unsure`.
- `state`: `draft` (ناقص، بدون الزام به تکمیل) → `open` (نوع تأیید شد) → `converted` (به رویداد/کار/یادداشت تبدیل شد) یا `deleted` (حذف نرم).
- `convertedTo = { type, id, at }` فقط ارجاع به رکورد ساخته‌شده است؛ نسخه‌ی کپی‌شده از رویداد/کار در صندوق ورودی ذخیره نمی‌شود (ADR-002).
- `deletedAt` زمان حذف نرم است؛ رکورد باقی می‌ماند تا تبدیل/حذف ردیابی‌پذیر باشد.
- تبدیل به رویداد/وظیفه/یادداشت (P4-05) فیلد تازه‌ای اضافه نمی‌کند: `kind` روی نوع انتخاب‌شده تأیید و `convertedTo` پر می‌شود. شناسه‌ی هدف از شناسه‌ی منبع مشتق می‌شود (`evt_inbox_<uuid>` / `task_inbox_<uuid>`) و برای یادداشت، کلید جلالی روز است.
- سقف ۳۰۰ آیتم؛ آیتم اضافه در `meta.invalidInboxItems` با دلیل `inbox-over-limit` نگه داشته می‌شود و دور ریخته نمی‌شود.
- ورودی غیرقابل‌بازیابی (غیر‌شیء، متن بیش از سقف) در `meta.invalidInboxItems` با `raw` و `reason` قرنطینه می‌شود؛ بقیه‌ی سند سالم می‌ماند.
- `preferences.inboxDraftText` متن نیمه‌کاره‌ی کادر ورودی است (حداکثر ۲۰۰۰ نویسه، پیش‌فرض خالی)؛ این یک بافر است، نه آیتم.

## تمرکز

```json
{
  "targetMinutes": 120,
  "sessions": [
    {
      "id": "focus_...",
      "startedAt": "2026-12-16T08:00:00.000Z",
      "endedAt": "2026-12-16T08:45:00.000Z",
      "elapsedMs": 2400000,
      "targetMinutes": 120,
      "pauses": 1,
      "endReason": "ended"
    }
  ],
  "active": null
}
```

- `targetMinutes` بین ۵ و ۷۲۰ دقیقه؛ مقدار خارج از بازه یا نامعتبر به پیش‌فرض ۱۲۰ برمی‌گردد.
- `sessions` فقط جلسه‌های **بسته‌شده** را نگه می‌دارد (حداکثر ۵۰۰ مورد، جدیدترین در انتها). `elapsedMs` زمان واقعی تمرکز است و زمان pause در آن نیست.
- `active` جلسه‌ی باز است یا `null`. فیلدهای آن: `state` (`running|paused`)، `startedAt`، `lastResumedAt`، `lastSeenAt` (heartbeat ۳۰ ثانیه‌ای برای recovery)، `accumulatedMs`، `pauses`، `targetMinutes`، `recovered`.
- `endReason` یکی از `ended` (پایان دستی) یا `stale` (جلسه‌ی رهاشده پس از restart). سیاست recovery در `docs/FOCUS_MODE_FA.md` است.
- این بخش هیچ ارجاعی به رویداد/کار ذخیره نمی‌کند و اعلان‌ها را جایی ثبت نمی‌کند؛ DND فقط تحویل یادآور را به تعویق می‌اندازد و دفتر `meta.firedReminders` دست‌نخورده می‌ماند.
- `preferences.focusDndEnabled` (پیش‌فرض `true`) تنها کلید تنظیمات این قابلیت است.

## اعتبارسنجی

- `schemaVersion=4`.
- `preferences.timeZoneId` باید IANA معتبر باشد.
- `primaryCalendar` یکی از `jalali|gregorian|hijri`.
- هر رویداد باید `id`، `start.date` معتبر، ساعت معتبر برای رویداد زمان‌دار و `start.tz` معتبر داشته باشد.
- UID تکراری در ورودی گزارش می‌شود و id جدید می‌گیرد.
- داده معتبر ولی ناقص با مقادیر پیش‌فرض نرمال می‌شود؛ رکورد غیرقابل‌بازیابی در `meta.invalidEvents` نگه داشته می‌شود.
- `inbox` اختیاری است؛ اگر وجود داشته باشد باید آرایه باشد. آیتم خراب کل سند را رد نمی‌کند و در `meta.invalidInboxItems` قرنطینه می‌شود.
- `focus` اختیاری است؛ اگر وجود داشته باشد باید شیء باشد (`targetMinutes` عدد، `sessions` آرایه، `active` شیء یا `null`). جلسه‌ی خراب در `meta.invalidFocusSessions` قرنطینه می‌شود و هرگز تایمر جعلی نمی‌سازد.
- `trades` اختیاری است؛ اگر وجود داشته باشد باید آرایه باشد. طرح خراب کل سند را رد نمی‌کند و در `meta.invalidTradeEntries` قرنطینه می‌شود؛ سقف ۲۰۰ طرح دارد.
- `trades[].postTrade` اختیاری است؛ اگر وجود داشته باشد باید شیء باشد و واحد سود/زیان (`percent|amount|pip|r`)، سطح پایبندی، متن‌ها و ارجاع نمودار/پیوست‌ها معتبر باشند. نبود آن شکل رکورد قدیمی را تغییر نمی‌دهد.
- `meta.schemaMigrations` اختیاری است؛ اگر وجود داشته باشد باید آرایه‌ای از ورودی‌های `{ key, from, to }` معتبر باشد. ورودی خراب روی بارگذاری ترمیم می‌شود، اما `validateData` اجازه‌ی نوشتن آن را نمی‌دهد.
- سقف ۵ مگابایت canonical قبل از نوشتن و هنگام خواندن بررسی می‌شود؛ فایل قدیمی Pretty/Escaped تا ۲۰ مگابایت خوانده و پس از تبدیل به شکل canonical دوباره سنجیده می‌شود.

## قرارداد رشد ذخیره‌سازی (ADR-016، پیاده‌شده در SHV-07)

سقف ۵ مگابایت روی **کل** سند اعمال می‌شود و با اندازه‌گیری همین مخزن حدوداً در
۵٬۳۰۰ رویداد یا ۱۷٬۰۰۰ طرح معامله پر می‌شود. تصمیم ADR-016 (SHV-06) این است که
`events` و `trades` به فایل‌های سالانه شکسته شوند؛ **در این ساخت
`schemaVersion` برابر ۵ است، `ShardedDocumentStore` فایل‌های shard را می‌نویسد و
شکل رکوردها تغییری نمی‌کند.** خلاصه‌ی قرارداد:

| مورد | قاعده |
|---|---|
| مجموعه‌های shard شده | فقط `events` و `trades`؛ بقیه در سند اصلی می‌مانند |
| نسخه | `schemaVersion: 5` در زمان پیاده‌سازی، تا خواننده‌ی v4 سند را فقط‌خواندنی باز کند |
| کلید سال | سال جلالی `start.date` (رویداد) یا `date` (معامله) با `isoToJalali`؛ master و overrideهایش با تاریخ master |
| فایل | `shards/g<NNNNNN>/<collection>-<JYYYY>.json`، تغییرناپذیر |
| manifest | بخش `shards` در سند اصلی (`layout: "year"`، `generation`، `files[]` با `path`/`bytes`/`sha256`/`records`) |
| سقف | ۵ مگابایت برای هر فایل (بدون تغییر) و ۲۰ مگابایت برای مجموع |
| سند منطقی | UI و import/export همیشه یک سند کامل می‌بینند؛ خروجی JSON همیشه inline است |

قرارداد کامل (ترتیب تراکنش، ماتریس قطع، پشتیبان مجموعه‌ای، ظرفیت، rollback و
non-goals) در `docs/STORAGE_GROWTH_FA.md` است.
