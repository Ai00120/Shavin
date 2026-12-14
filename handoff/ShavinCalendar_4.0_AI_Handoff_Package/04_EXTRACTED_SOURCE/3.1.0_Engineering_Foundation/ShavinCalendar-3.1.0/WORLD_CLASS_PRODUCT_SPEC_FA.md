# Shavin Calendar — سند محصول و مهندسی نسخه جهانی

**نسخه سند:** 1.0  
**تاریخ:** 2026-12-13  
**مبنای بررسی:** `ShavinCalendar-3.0.2-WebView2-Fix.zip` و سند تحویل مهندسی 1.0  
**وضعیت:** مشخصات هدف محصول؛ همه قابلیت‌های فهرست‌شده به معنی پیاده‌سازی فعلی نیستند.

---

## 1. تعریف محصول

Shavin Calendar باید یک تقویم دسکتاپ Windows با رویکرد **Local-first، Multi-calendar، Multi-locale و Time-zone aware** باشد. تجربه فارسی و تقویم شمسی، نقطه شروع محصول است؛ اما معماری نباید کاربر را به ایران، زبان فارسی، منطقه زمانی ایران یا یک تقویم محدود کند.

سه سطح استفاده باید یک تجربه یکپارچه داشته باشند:

1. **Dock شناور:** حضور کم‌مزاحمت و دائمی در دسکتاپ.
2. **Quick Calendar:** ماه جاری، ساعت، انتخاب روز، خلاصه رویدادها و یادداشت سریع.
3. **Full Calendar:** مرکز کامل مدیریت تقویم، رویدادها، وظایف، جست‌وجو، نماها و تنظیمات.

اصل مهم: «تقویم جهانی» به معنی نمایش تعداد زیادی مناسبت بدون منبع نیست. تاریخ، تعطیلی رسمی، مناسبت فرهنگی، رویداد شخصی و روز یادبود باید از هم تفکیک و منشأ هر داده مشخص شود.

## 2. اصول غیرقابل مذاکره

- داده شخصی به‌صورت پیش‌فرض فقط روی دستگاه کاربر باقی بماند.
- هیچ Sync ابری، حساب کاربری یا Telemetry پنهان بدون تصمیم و رضایت مستقل اضافه نشود.
- هیچ Upgrade نباید فایل داده یا Backup را حذف یا بی‌صدا بازنویسی کند.
- تاریخ قمری محاسباتی نباید به‌عنوان تاریخ رسمی قطعی معرفی شود.
- تعطیلات هر کشور باید از Dataset معتبر و نسخه‌بندی‌شده بیاید؛ فهرست مناسبت‌های ایران نباید به کل جهان تعمیم داده شود.
- زمان رویداد باید منطقه زمانی مستقل داشته باشد؛ Offset ثابت جایگزین قواعد IANA نیست.
- هیچ متن کاربر، یادداشت، عنوان رویداد یا فایل واردشده با `innerHTML` نمایش داده نشود.
- هر قابلیت با تست خودکار و معیار پذیرش مشخص تکمیل شود.
- «Build موفق»، «Process شروع شد» و «رابط کاربری واقعاً نمایش داده شد» سه وضعیت متفاوت‌اند.
- هیچ نسخه‌ای بدون تست واقعی روی Windows، ثبت شواهد و گذراندن Release Gate، Stable یا Commercial نامیده نشود.

## 3. معماری تقویم و تاریخ

### 3.1 تقویم‌های هدف

| تقویم | نقش در محصول | قاعده دقت |
|---|---|---|
| Gregorian | تقویم پایه و تبادل بین‌المللی | تاریخ مدنی استاندارد |
| Persian / Jalali | تقویم پیش‌فرض تجربه فارسی | تبدیل روزانه با Golden Fixture و Cross-check |
| Islamic Umm al-Qura | نمایش قمری برای مناطق و کاربردهای سازگار | محدوده و منبع ICU/داده مرجع شفاف؛ در صورت نیاز برچسب تقریبی |
| Islamic Civil | گزینه محاسباتی مستقل | با Umm al-Qura یکی فرض نشود |
| Buddhist / Japanese / Hebrew / Chinese و سایرین | توسعه‌پذیری چندتقویمی | از Calendar Adapter و ICU/CLDR؛ فقط پس از تست الگوریتم هر تقویم |

انتخاب تقویم نمایشی نباید تاریخ واقعی رویداد را تغییر دهد. یک رویداد واحد می‌تواند هم‌زمان در نمای شمسی، میلادی یا قمری نمایش داده شود.

### 3.2 قرارداد تاریخ داخلی

کلیدهای نسخه فعلی به شکل شمسی `yyyy/MM/dd` هستند و برای سازگاری فعلاً حفظ می‌شوند. اما در مدل داده نسخه بعدی:

- رویداد All-day باید یک تاریخ مدنی ISO (`YYYY-MM-DD`) داشته باشد و با UTC midnight ذخیره نشود.
- رویداد زمان‌دار باید `startUtc` و `endUtc` به همراه `timeZoneId` داشته باشد.
- زمان محلی شناور (Floating) فقط زمانی مجاز است که معنای رویداد واقعاً به مکان وابسته نباشد.
- یادداشت روز باید به یک `LocalDate` مشخص و تقویم/منطقه معنایی آن متصل باشد.
- همه رکوردها `id` پایدار داشته باشند؛ عنوان، تاریخ نمایشی یا شماره سطر شناسه نیست.
- تبدیل شمسی ↔ میلادی باید در Core مستقل از UI باشد.
- تمام محاسبات date-only از APIهای UTC/Calendar استفاده کنند تا DST و ساعت محلی دستگاه، یک روز جلو یا عقب ایجاد نکند.

### 3.3 آزمون دقت تقویم

- تست تبدیل رفت‌وبرگشت روزانه در بازه بلند (حداقل 1900 تا 2100 برای موتور شمسی فعلی).
- تست مرز نوروز در سال‌های عادی و کبیسه.
- تست اسفند 29/30 روزه، مرز ماه و مرز سال.
- Cross-check با موتور Persian در ICU/CLDR، همراه با Golden Fixtureهای دستی و نسخه‌گذاری‌شده.
- تست مستقل هر Calendar Adapter؛ یک الگوریتم واحد نباید برای همه تقویم‌ها استفاده شود.
- اختلاف دو مرجع باید به‌عنوان Failure یا اختلاف مستند ثبت شود؛ سیستم نباید یکی را بی‌صدا صحیح فرض کند.

## 4. تجربه کامل تقویم

### 4.1 Dock و Quick Calendar

- Dock در گوشه انتخابی نمایشگر قرار گیرد و از لبه Taskbar فاصله امن داشته باشد.
- Popup از Anchor باز شود و روی Working Area نمایشگر بماند.
- Popup شامل ساعت زنده، تاریخ اصلی، معادل میلادی و در صورت فعال بودن قمری باشد.
- ماه قبل/بعد، Today، روز انتخاب‌شده، نشانه رویداد و یادداشت در نگاه اول مشخص باشند.
- خلاصه روز، مناسبت رسمی، مناسبت فرهنگی و رویداد شخصی را با نشانه‌های متفاوت نشان دهد.
- یادداشت سریع، وضعیت ذخیره روشن و بازیابی متن در تغییر روز قابل اعتماد داشته باشد.
- Settings و Event Editor در Popup و Full یکسان و قابل دسترسی باشند.
- Drag فقط از ناحیه Header/Handle انجام شود؛ تعامل با روز، متن، دکمه یا کنترل نباید پنجره را جابه‌جا کند.
- Outside-click باید Modal و منوها را بشناسد و در نوشتن متن پنل را نبندد.

### 4.2 نماهای Full

- **Month:** شبکه ماهانه، روزهای خارج ماه، مناسبت، رویداد، یادداشت و آخرهفته.
- **Week:** هفت روز با ستون/ردیف زمان‌بندی، تمام‌روز و رویدادهای چندساعته.
- **Day:** برنامه روز، بازه‌های زمانی و خلاصه جزئیات.
- **Agenda:** فهرست زمانی آینده با گروه‌بندی روز و فیلتر.
- **Year:** نمای 12 ماه و دسترسی سریع به ماه/روز.
- **Multi-calendar:** نمایش تاریخ دوم/سوم در صورت فعال‌بودن، بدون شلوغ‌کردن نمای اصلی.
- **Mini-month navigation:** پرش سریع به سال و ماه بدون چندین بار کلیک.

### 4.3 مدیریت رویداد

هر رویداد باید در مدل داده حداقل این فیلدها را پشتیبانی کند:

| فیلد | توضیح |
|---|---|
| `id` | شناسه یکتا و پایدار |
| `title` | عنوان اجباری با محدودیت طول |
| `description` | توضیح چندخطی |
| `calendarId` | تقویم/رنگ/مجموعه متعلق به رویداد |
| `start` / `end` | بازه زمانی یا تاریخ تمام‌روز |
| `allDay` | رویداد تمام‌روز |
| `timeZoneId` | شناسه IANA برای رویداد زمان‌دار |
| `location` | مکان اختیاری |
| `category` | کار، شخصی، خانواده، سلامت، سفر و دسته‌های سفارشی |
| `color` | رنگ قابل تنظیم، با کنتراست مناسب |
| `recurrence` | قانون تکرار |
| `exceptions` | لغو یا تغییر یک نمونه از سری تکرار |
| `reminders` | یک یا چند یادآور |
| `createdAt` / `updatedAt` | زمان ایجاد و ویرایش |

عملیات لازم: Create، View، Edit، Delete، Duplicate، Move/Reschedule، جست‌وجو و حذف گروهی کنترل‌شده.

قواعد تکرار باید روزانه، هفتگی، ماهانه و سالانه را پوشش دهد؛ انتخاب روزهای هفته، فاصله تکرار، پایان در تاریخ مشخص یا تعداد رخداد و استثناءهای سری نیز لازم است. تکرار ماهانه در تقویم‌های مختلف نباید صرفاً با جمع‌کردن 30 روز شبیه‌سازی شود.

### 4.4 وظایف (Tasks)

وظیفه از رویداد زمان‌دار جدا باشد و شامل عنوان، توضیح، تاریخ سررسید، وضعیت انجام، اولویت، دسته و یادآور باشد. امکان تبدیل Task به Event و بالعکس در نسخه بعدی قابل ارزیابی است.

### 4.5 یادآورها و اعلان‌ها

- اعلان Native Windows با نام و زمان دقیق رویداد.
- Snooze با گزینه‌های قابل تنظیم.
- Quiet Hours و عدم نمایش اعلان در بازه‌های خاموشی.
- یادآور تکراری تنها یک‌بار برای هر occurrence برنامه‌ریزی شود.
- پس از Sleep/Resume، تغییر ساعت سیستم و Restart، Reminder queue دوباره محاسبه شود.
- زمان اعلان از `timeZoneId` رویداد مشتق شود؛ نه از Offset ذخیره‌شده قدیمی.

## 5. قابلیت‌های جهانی و منطقه‌ای

### 5.1 زبان و نوشتار

- فارسی RTL و انگلیسی/زبان‌های LTR با Layout واقعی، نه فقط ترجمه رشته‌ها.
- زبان UI از تقویم نمایشی مستقل باشد.
- ارقام فارسی/لاتین، قالب ساعت 12/24 و ترتیب تاریخ مستقل تنظیم شوند.
- ترکیب متن فارسی/لاتین، URL، اعداد، پرانتز و علائم در BiDi تست شود.
- فونت فارسی و لاتین با مجوز روشن و فایل‌های محلی بسته‌بندی شوند.
- متن‌ها از Resource/Localization catalog بیایند، نه از کد UI.

### 5.2 کشور، منطقه و تعطیلات

تنظیمات Region باید Country، Region/State و در صورت نیاز City را پوشش دهد. هر Dataset تعطیلات باید این Metadata را داشته باشد:

- کشور/منطقه و پوشش سال‌ها.
- دسته: `public-holiday`، `religious`، `cultural`، `observance`، `school` یا `custom`.
- مرجع رسمی یا منبع داده.
- تاریخ دریافت، نسخه داده و License.
- وضعیت اعتبار: Official، Calculated، Approximate یا User-defined.
- محدوده جغرافیایی و اینکه تعطیلی اجباری/عمومی است یا صرفاً مناسبت.

**قانون:** مناسبت‌های جهانی (مثل روزهای سازمان ملل) نباید با تعطیلی رسمی کشور اشتباه شوند. مناسبت‌های قمری که تاریخ رسمی آن‌ها با رؤیت هلال یا اعلام دولت تغییر می‌کند، باید از الگوریتم تخمینی جدا باشند.

### 5.3 منطقه زمانی

- ذخیره و تبادل با IANA TZID مانند `Europe/Amsterdam` و `Asia/Tehran`.
- نمایش هم‌زمان زمان محلی کاربر و زمان رویداد در سفر/جلسات بین‌المللی.
- DST gap/fold و زمان‌های تکراری یا ناموجود باید طبق قواعد timezone engine حل شوند.
- TZDB سیستم/Runtime باید قابل به‌روزرسانی باشد.
- در Import/Export، TZID و VTIMEZONE طبق استاندارد حفظ شود.

## 6. تبادل داده و سازگاری

- پشتیبانی از Import/Export استاندارد iCalendar `.ics`.
- پشتیبانی از UID، DTSTART، DTEND، DURATION، RRULE، RDATE، EXDATE، RECURRENCE-ID، VALARM، TZID و VTIMEZONE در حد مشخص‌شده توسط نسخه محصول.
- Import باید Preview، شمارش رکوردها، تشخیص تکراری، اعتبارسنجی، گزارش خطا و Rollback داشته باشد.
- فایل واردشده نباید خودکار جایگزین فایل اصلی شود.
- رویدادهای سریالی و استثناءها نباید به یک فهرست رویداد مستقل و بدون ارتباط تبدیل شوند.
- JSON داخلی Schema-versioned باقی بماند و هر Migration دارای Backup و تست idempotency باشد.
- Export کامل داده‌ها باید شامل Notes، Events، Tasks، Preferences و Metadata لازم باشد.

## 7. جست‌وجو، فیلتر و بهره‌وری

- جست‌وجوی عنوان، شرح، مکان، یادداشت و دسته.
- فیلتر بر اساس تقویم، رنگ، دسته، کشور، مناسبت و وضعیت Task.
- فهرست رویدادهای امروز، فردا، هفته، ماه و آینده.
- Quick Add با ورودی ساده و فرم ساختاریافته؛ تشخیص زبان طبیعی تنها قابلیت کمکی و قابل بازبینی باشد.
- میانبرهای استاندارد: Today، Search، New Event، New Task، Previous/Next، Month/Week/Day، Escape.
- Undo/Redo برای حذف یا جابه‌جایی مهم، با نگهداری تاریخچه محدود محلی.

## 8. تنظیمات و Design System

### 8.1 تنظیمات اصلی

- زبان رابط و تقویم اصلی/ثانویه.
- Country/Region و Holiday Sets.
- Time Zone اصلی و فهرست Time Zoneهای همراه.
- First day of week و Weekend definition.
- ارقام، ساعت 12/24 و تاریخ کوتاه/بلند.
- تم روشن/تیره/سیستم، شفافیت و تراکم.
- Dock location، اندازه، نمایش در Startup و رفتار Popup.
- فونت، اندازه و Zoom.
- اعلان‌ها، Quiet Hours و Snooze.
- Backup، Restore، Import، Export و محل فایل داده.

### 8.2 اصول بصری

- Design Tokens برای رنگ، فضا، Radius، Shadow، Typography، Motion و Focus.
- Windows Desktop Acrylic واقعی برای Popup در نسخه‌های سازگار و Fallback خوانا در سایر سیستم‌ها.
- In-app blur صرفاً برای لایه‌های داخل صفحه؛ جایگزین Desktop Backdrop نیست.
- سطوح متن و کنترل‌ها باید در حالت روشن/تیره کنتراست کافی داشته باشند.
- انیمیشن کوتاه، هدفمند و قابل خاموش‌کردن.
- حالت Compact/Comfortable و Zoom.
- آیکون‌ها یکپارچه و دارای Tooltip و Accessible Name.
- پنجره Full باید در اندازه نمایشگر کوچک هم قابل استفاده باشد.

## 9. مدل امنیت و حریم خصوصی

- Local-first و بدون ارسال محتوای شخصی.
- WebView2 فقط Origin محلی مورد انتظار را مجاز بداند.
- Bridge نسخه‌بندی‌شده، Action allowlist و Schema/size validation داشته باشد.
- Navigation خارجی، Download و Permission پیش‌فرض مسدود باشند.
- متن کاربر فقط با `textContent`/DOM API نمایش داده شود.
- CSP محدودکننده روی Web UI اعمال شود.
- ذخیره JSON اتمیک و Backup rotation.
- Log شامل مرحله، نسخه، Runtime، سیستم و Exception باشد، نه متن رویداد/یادداشت.
- Import فایل نامعتبر، بزرگ یا آلوده به Markup باید رد یا قرنطینه شود.
- Release نهایی Authenticode signed باشد و Hash/Release notes منتشر شود.

## 10. معماری پیشنهادی

```text
ShavinCalendar/
  src/
    ShavinCalendar.Host/
      App lifecycle, single-instance, Dock/Popup/Full windows
      WebView2 bootstrap, origin policy, bridge protocol
      Startup, tray, native backdrop, DPI and monitor behavior
      Logging and diagnostics
    ShavinCalendar.Core/
      Date-only and instant primitives
      Jalali / Gregorian / Hijri calendar adapters
      Time-zone service
      Event, Task, Reminder, Holiday domain models
      Recurrence engine and exception model
      Data schema, migration, backup and validation
      iCalendar import/export
    ShavinCalendar.Web/
      Localized resource catalogs
      RTL/LTR component system
      Dock, Popup, Month/Week/Day/Agenda/Year views
      Event/Task/Settings editors
      Keyboard and accessibility layer
  tests/
    Core.UnitTests/
    Calendar.GoldenTests/
    RecurrenceTests/
    TimeZoneDSTTests/
    ICalendarInteropTests/
    Web.UnitTests/
    Web.E2E/
    Windows.Integration/
  data/
    holidays/
      manifests/
      country-region datasets
  docs/
    Architecture, Schema, Privacy, QA, Release
  installer/
    signed package and upgrade/rollback workflow
```

WebView2 نباید مالک Storage، Startup، Window lifecycle یا امنیت پیام‌ها باشد. Windows Host مالک این مسئولیت‌هاست؛ UI وبی صرفاً نمایش و تعامل را انجام می‌دهد.

## 11. نقشه راه با Gateهای الزام‌آور

### Phase 0 — Baseline و سلامت اجرا
- حفظ Hash و نسخه ZIP مبنا.
- ثبت خطا و Log قبل از ساخت پنجره.
- اجرای واقعی Dock و تأیید Ready handshake.
- تأیید داده فعلی و Backup.
- Gate: برنامه واقعاً روی Windows بالا بیاید و Dock دیده شود.

### Phase 1 — Reliability/Security
- Single Instance، handshake، Origin allowlist، validation و ذخیره اتمیک.
- رفع XSS، تنظیمات Popup و چرخه Focus.
- Gate: حداقل 20 بار اجرای متوالی، Restart و Save/Reload موفق؛ بدون P0 باز.

### Phase 2 — Windows Shell
- Dock/Popup anchor، Drag، outside-click، Tray.
- Multi-monitor/DPI و Sleep/Resume.
- مقایسه WPF Composition با WinUI 3 برای Acrylic.
- Gate: ماتریس واقعی Windows و شواهد Screenshot/Log.

### Phase 3 — Design System
- فونت بسته‌بندی‌شده و License.
- Acrylic واقعی + fallback، RTL/LTR، اندازه‌ها، Focus و Accessibility.
- طراحی Full و Popup نهایی.
- Gate: Screenshotهای DPI/رزولوشن مختلف و تأیید خوانایی.

### Phase 4 — Calendar Foundation
- Calendar adapters، تاریخ canonical، منطقه زمانی و روز آغاز هفته.
- روز/هفته/ماه/سال/Agenda.
- Gate: Golden tests و آزمون مرز سال/ماه/منطقه زمانی.

### Phase 5 — Events/Tasks/Reminders
- CRUD کامل، تکرار، استثناء، دسته، رنگ، Task و اعلان.
- Gate: تست recurrence، DST و جلوگیری از Duplicate notification.

### Phase 6 — Global Data
- Region/holiday providers و Dataset manifest.
- ICU/CLDR localization و IANA TZDB.
- Gate: منبع و License تمام داده‌های نمایش‌داده‌شده روشن باشد.

### Phase 7 — Import/Export/Data Safety
- iCalendar، JSON Export/Import، migration و Restore.
- Gate: Round-trip fixtureها و Rollback موفق.

### Phase 8 — Commercial Release
- Build و تست Windows CI.
- Self-contained/Runtime deployment.
- Installer با Upgrade/Repair/Uninstall/Rollback.
- امضای دیجیتال، Hash، Privacy، Accessibility و Performance.
- Gate: هیچ P0/P1 باز نماند و تمام شواهد Release ثبت شود.

## 12. معیار پذیرش محصول نهایی

نسخه فقط زمانی Release Candidate است که:

- Dock پس از Login قابل مشاهده و فقط یک Instance باشد.
- Popup به Dock متصل باشد و در Working Area جا بگیرد.
- UI در Windows 10/11، DPI و مانیتورهای تست‌شده پایدار باشد.
- WebView2 navigation + JS ready handshake واقعی ثبت شود.
- فارسی و انگلیسی بدون شکست RTL/LTR نمایش داده شوند.
- تقویم شمسی با Golden Fixture و موتور مستقل مقایسه شده باشد.
- تاریخ قمری با مدل محاسبه و میزان دقت روشن نمایش داده شود.
- زمان‌های IANA/DST و رویدادهای تکراری آزمون شوند.
- CRUD رویداد/وظیفه، Reminder، Search و Agenda کار کنند.
- Import/Export و Backup/Restore داده را حفظ کنند.
- هیچ P0/P1 امنیتی یا Reliability باز نباشد.
- نصب/Update/Repair/Uninstall روی User Standard آزمایش شده باشد.
- Log و Crash recovery بررسی شده باشد.
- Setup و EXE امضا شده و Hash انتشار ثبت شده باشد.
- یک کاربر غیرتوسعه‌دهنده بدون Visual Studio، SDK یا Node بتواند نسخه Release را نصب و اجرا کند.

---

## 13. وضعیت فعلی بعد از تغییرات مهندسی 3.1.0

### تغییراتی که در این بسته کدنویسی شده‌اند

- App-level logging قبل از ساخت MainWindow/XAML.
- ثبت Dispatcher، AppDomain و Unobserved Task exceptions.
- Named Mutex و signal برای فعال‌کردن Instance اول.
- WebView2 `NavigationCompleted` و JavaScript `ready` handshake با Timeout.
- بررسی Origin پیام، نسخه پروتکل و سقف اندازه پیام.
- محدودسازی Navigation، New Window، Download و Permission.
- حذف تزریق Event title به `innerHTML` و استفاده از DOM/textContent.
- انتقال Settings به Root مشترک تا از Popup و Full قابل مشاهده باشد.
- افزودن ویرایش و حذف رویدادهای شخصی.
- ذخیره اتمیک با Backup و اعتبارسنجی ساختار پایه JSON.
- افزودن موتور مستقل تاریخ و تست خودکار.
- ارتقای Target به .NET 10 LTS و WebView2 Stable 1.0.4370.26.
- نسخه واحد 3.1.0 در پروژه و Metadata.

### مواردی که هنوز پیاده‌سازی یا روی Windows تأیید نشده‌اند

- اجرای واقعی Dock/Popup و Startup پس از نصب.
- Acrylic واقعی، فونت محلی و بازطراحی کامل Premium.
- Multi-monitor و Per-monitor DPI با اثبات واقعی.
- Multi-calendar UI (Gregorian/Jalali/Hijri و سایر تقویم‌ها).
- Week/Day/Agenda/Year.
- Event recurrence کامل، Exceptions و Reminders Native.
- Country/Region holiday providers.
- Import/Export واقعی iCalendar.
- Installer تجاری بدون نیاز SDK و امضای دیجیتال.
- Windows E2E، Accessibility و Performance.

**نتیجه وضعیت:** این بسته یک Engineering Foundation برای ادامه کار است، نه محصول آماده انتشار. اجرای Node tests در محیط توسعه تأیید می‌شود؛ WPF/WebView2 و Installer باید روی Windows تست شوند.
