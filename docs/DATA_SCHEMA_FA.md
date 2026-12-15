# طرح داده نسخه ۳ — Shavin Calendar 4.0

سند داده یک فایل JSON UTF-8 با سقف ۵ مگابایت (بایت UTF-8 شکل canonical) است. مسیر اصلی:

`%LOCALAPPDATA%\ShavinCalendar\ShavinCalendar.data.json`

## ساختار سطح بالا

```json
{
  "schemaVersion": 3,
  "appVersion": "4.0.0-preview.1",
  "preferences": {},
  "calendars": [],
  "categories": [],
  "events": [],
  "tasks": [],
  "notes": {},
  "holidays": { "userOverrides": {}, "disabledDatasets": [] },
  "meta": {}
}
```

| فیلد | نوع | توضیح |
|---|---|---|
| `schemaVersion` | number | باید `3` باشد. |
| `preferences` | object | زبان، تقویم اصلی/فرعی، منطقه زمانی، اولین روز هفته، ارقام، تم، چگالی، شماره هفته، تعطیلات، یادآورها، Startup. |
| `calendars` | array | تقویم‌های قابل نمایش؛ هر آیتم `id`، `nameFa`، `nameEn`، `color`، `visible`، `readonly`. |
| `categories` | array | دسته‌ها با `id`، نام فارسی/انگلیسی و رنگ. |
| `events` | array | رویدادهای master و overrideها. |
| `tasks` | array | وظایف مستقل از رویداد. |
| `notes` | object | کلید `YYYY/MM/DD` جلالی، مقدار متن. |
| `holidays` | object | override کاربر و datasetهای غیرفعال. |
| `meta` | object | زمان ساخت/به‌روزرسانی، نسخه مهاجرت، `firedReminders`، خطاهای مهاجرت. |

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
  "dueDate": "2026-12-13",
  "dueTime": null,
  "done": false,
  "completedAt": null,
  "priority": "normal",
  "category": null,
  "reminderMinutes": null,
  "createdAt": "...",
  "updatedAt": "..."
}
```

## اعتبارسنجی

- `schemaVersion=3`.
- `preferences.timeZoneId` باید IANA معتبر باشد.
- `primaryCalendar` یکی از `jalali|gregorian|hijri`.
- هر رویداد باید `id`، `start.date` معتبر، ساعت معتبر برای رویداد زمان‌دار و `start.tz` معتبر داشته باشد.
- UID تکراری در ورودی گزارش می‌شود و id جدید می‌گیرد.
- داده معتبر ولی ناقص با مقادیر پیش‌فرض نرمال می‌شود؛ رکورد غیرقابل‌بازیابی در `meta.invalidEvents` نگه داشته می‌شود.
- سقف ۵ مگابایت canonical قبل از نوشتن و هنگام خواندن بررسی می‌شود؛ فایل قدیمی Pretty/Escaped تا ۲۰ مگابایت خوانده و پس از تبدیل به شکل canonical دوباره سنجیده می‌شود.
