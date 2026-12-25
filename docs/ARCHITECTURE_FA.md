# معماری — تقویم شاوین ۴.۰

---

## ۱. نمای کلی

```
┌──────────────────────────────────────────────────────────────┐
│ WPF Shell (net10.0-windows)                                  │
│  App / SingleInstance / Tray / Startup / Logging             │
│  MainWindow: dock | popup | full, monitor placement, acrylic │
│  DataFileStore (atomic save, backup, quarantine)             │
│  BridgeMessageValidator + origin policy + action allowlist   │
└──────────────────────────────┬───────────────────────────────┘
                               │ WebView2 (https://shavin.local)
┌──────────────────────────────▼───────────────────────────────┐
│ Web UI (vanilla ES modules, no framework, strict CSP)        │
│  js/core: civil, jalali, hijri, calendar-system, timezone,   │
│           recurrence, model, storage, ics, holidays, i18n    │
│  js/ui: bridge, dom, views, dialogs, settings, app           │
│  data/holidays: versioned, licensed datasets                 │
└──────────────────────────────────────────────────────────────┘
```

- **Native** مسئول پنجره، Tray، Startup، تک‌نمونه‌ای، DPI، جای‌گذاری روی مانیتور، نوتیفیکیشن، دیالوگ فایل و ذخیره‌سازی است.
- **WebView2** فقط رابط را رندر می‌کند و از طریق پل نسخه‌دار با Native صحبت می‌کند.
- **Core** کتابخانه cross-platform برای ذخیره‌سازی، اعتبارسنجی، لاگ و پیام پل است و در Linux تست می‌شود.

---

## ۲. تصمیم‌های معماری

### ADR-001: حفظ WPF + WebView2CompositionControl

گزینه‌ها: WPF، WinUI 3/Windows App SDK، Electron.

تصمیم: WPF + WebView2CompositionControl حفظ شد.

دلایل:

- baseline 3.1.0 همین است و ریسک بازنویسی بزرگ در محیط بدون Windows توجیه ندارد.
- WPF برای پنجره شفاف، Tray، DPI و جای‌گذاری چند‌مانیتوری کفایت می‌کند.
- WebView2 موتور رندر مدرن و به‌روز را فراهم می‌کند و CSP سخت‌گیرانه را پشتیبانی می‌کند.
- Electron حجم و سطح حمله بزرگ‌تری دارد و برای این محصول لازم نیست.

ریسک باقی‌مانده: رفتار واقعی WebView2CompositionControl با شفافیت/Acrylic و DPI مختلط باید روی Windows تأیید شود. اگر در چک‌لیست ویندوز شکست بخورد، گزینه بعدی WinUI 3 + WebView2 است. این تصمیم در `WINDOWS_VALIDATION_CHECKLIST_FA.md` یک gate دارد.

### ADR-002: Vanilla ES Modules به‌جای فریم‌ورک

- بدون build step برای رابط؛ سورس خوانا و قابل audit.
- CSP سخت‌گیرانه بدون inline script.
- حجم کم و بارگذاری سریع در WebView2.
- هزینه: مدیریت دستی DOM؛ با helperهای امن `dom.js` و رندرکننده‌های مستقل جبران شده است.

### ADR-003: ذخیره‌سازی Native به‌جای localStorage

- داده در LocalAppData و جدا از پوشه نصب.
- ذخیره اتمیک، backup rotation، قرنطینه و سقف اندازه.
- مرورگر fallback فقط برای تست/Portable وب است و در Host استفاده نمی‌شود.

### ADR-004: تقویم جلالی و هجری در JavaScript

- جلالی با الگوریتم قطعی و تست‌شده روی بازه ۱۶۰۰–۲۴۰۰ میلادی.
- هجری: Umm al-Qura وقتی ICU در دسترس است؛ محاسبه جدولی به‌عنوان fallback با تنظیم ±۲ روز.
- هجری observational است؛ هیچ ادعای قطعیت مذهبی نمی‌شود و منبع/روش در UI نمایش داده می‌شود.

### ADR-005: تعطیلات به‌صورت داده نسخه‌دار

- هر dataset: `id`, `version`, `provider`, `sourceUrl`, `license`, `retrievedAt`, `effectiveYears`, `notesFa`.
- تعطیلات رسمی از مناسبت‌های بین‌المللی جدا هستند.
- برای کشورهای بدون dataset کامل، فقط observances نمایش داده می‌شود و UI صریحاً می‌گوید پوشش کامل نیست.

### ADR-006: چرخه‌ی عمر وظیفه به‌صورت افزودنی در schema v3

- `done` boolean تنها منبع وضعیت وظیفه نبود: «در جریان» و «انجام‌نشده» یکی دیده
  می‌شدند و تخمین، قدم بعدی و لینک به رویداد/یادداشت جایی نداشتند.
- تصمیم: `status` (`todo`/`in_progress`/`done`/`cancelled`) با جدول transition
  صریح، `estimateMinutes`، `nextAction` و `links` به‌صورت **افزودنی و اختیاری** به
  همان آیتم `tasks[]` اضافه می‌شوند. `done` آینه‌ی سازگاری می‌ماند.
- چرا schema بالا نمی‌رود: هیچ فیلد موجودی معنا یا نوعش عوض نمی‌شود، سند قدیمی بدون
  این کلیدها با مقادیر پیش‌فرض بارگذاری می‌شود و نسخه‌ی قدیمی‌تر هم `done` را
  درست می‌خواند. این همان الگوی افزودنی `inbox` است؛ بنابراین migration اجباری،
  بازنویسی داده و ریسک rollback لازم نیست.
- gateها: `normalizeTask` وضعیت را از `done` مشتق می‌کند (idempotent)،
  `validateData` سازگاری `status`/`done`/`completedAt` را پیش از نوشتن بررسی
  می‌کند و سند با `schemaVersion` بزرگ‌تر از ۳ فقط‌خواندنی می‌ماند.
- اگر روزی وضعیت‌ها نیاز به داده‌ی مهاجرت‌پذیر یا تغییر نوع داشته باشند، آن تغییر
  باید با proposal، ADR جدید، migration idempotent، backup تأییدشده و fixture
  بیاید (ADR-003).

### ADR-014: نسخه ۴ مدل داده و مهاجرت idempotent (P8-02 / DAT-02، DAT-04، DAT-09)

- زمینه: در P4 تا P6 بخش‌های تازه یکی‌یکی و به‌صورت «افزودنی» به سند v3 اضافه شدند
  (`inbox`، `trades`، `focus`، `attachments`). نتیجه این بود که یک سند v3 می‌توانست
  چند شکل معتبر داشته باشد و خودِ سند هیچ سابقه‌ای از مهاجرت‌های اجراشده نداشت؛
  بازگردانی یک backup قدیمی یا اجرای دوباره‌ی مهاجرت قابل اثبات نبود.
- تصمیم: `schemaVersion` به **۴** می‌رود و قرارداد یک‌بار برای همیشه صریح می‌شود:
  - `inbox`، `trades` و `focus` بخش‌های صریح v4 هستند؛ سندی که آن‌ها را ندارد با
    مقدار خالی/پیش‌فرض بارگذاری می‌شود، پس هیچ سند v3 رد نمی‌شود.
  - `meta.schemaMigrations` دفتر ترتیبی و فقط‌افزودنی مهاجرت‌ها است:
    `{ key, from, to, at, backup, unknownTopLevelKeys, unknownRecordKeys }`.
    `key` همان کلید idempotency است؛ اجرای دوم یک گام، ورودی دفتر را بازنویسی یا
    دوباره‌تاریخ نمی‌کند.
  - کلید ناشناخته‌ی سطح‌بالا **بدون تغییر** در سند می‌ماند و فقط نامش در دفتر
    گزارش می‌شود؛ نام فیلد ناشناخته‌ی هر رکورد (رویداد/کار/صندوق/معامله) هم در دفتر
    گزارش می‌شود. مقدارها هرگز در گزارش کپی نمی‌شوند (SEC-02).
  - `migrateV3ToV4` در `storage.js` pure و **fixed point** است: نه ورودی را تغییر
    می‌دهد و نه در اجرای دوم چیزی را عوض می‌کند؛ `upgradeData` زنجیره
    v2→v3→v4 را یک‌گام‌به‌یک‌گام اجرا می‌کند و هر گام را در دفتر ثبت می‌کند.
  - ترتیب امن نوشتن: backup تأییدشده → کپی candidate → validate → جایگزینی اتمیک.
    اولین ذخیره با `reason=migration` می‌رود، Host فایل `pre-migration` را می‌سازد و
    SHA-256 مبدأ و کپی را مقایسه می‌کند؛ تا تأیید Host، ورودی دفتر
    `backup: "pending"` است و `confirmMigrationBackup` آن را idempotent به
    `verified` می‌برد. در هر شکست، سند اصلی و backup بایت‌به‌بایت دست‌نخورده‌اند و
    rollback همان فایل `pre-migration` است.
  - سندی که `schemaVersion` آن بزرگ‌تر از ۴ باشد فقط‌خواندنی می‌ماند و هیچ ورودی
    مهاجرت برایش ساخته نمی‌شود (هیچ نوشتنی رخ نمی‌دهد).
- چرا نسخه بالا رفت: برخلاف ADR-006، این تغییر فقط یک فیلد افزودنی نیست؛ قرارداد
  بخش‌ها، دفتر مهاجرت و سیاست داده‌ی ناشناخته با هم تثبیت می‌شوند و باید از یک
  نسخه به بعد قابل استناد باشند. نسخه‌ی قدیمی‌تر این سند را فقط‌خواندنی می‌خواند،
  پس هیچ داده‌ای در چرخه‌ی رفت‌وبرگشت حذف نمی‌شود.
- gateها: `tests-js/schema-migration.test.js` با fixtureهای
  `tests-js/fixtures/schema/` (سالم، حداقلی، کلید ناشناخته، RRULE پشتیبانی‌نشده،
  رکورد خراب، شناسه تکراری، فایل نیمه‌کاره)، تست‌های Core برای backup تأییدشده و
  نگه‌داشتن فایل اصلی در شکست، و تست‌های رگرسیون v3/Import/Export.
- ریسک باقی‌مانده: اجرای واقعی مهاجرت روی داده‌ی v3 واقعی در Windows انجام نشده است
  (`WINDOWS_VALIDATION_CHECKLIST_FA.md`).

### ADR-015: رمزگذاری اختیاری پشتیبان با کلید مشتق‌شده از گذرواژه (P8-05 / SEC-04)

- زمینه: پشتیبان‌های P8-03 بایت‌به‌بایت همان سند JSON هستند و کنار سند می‌نشینند. هر
  کسی که به پروفایل کاربر دسترسی داشته باشد (کپی پوشه، سینک، دیسک بیرونی، پشتیبان
  شبکه) محتوای شخصی را plaintext می‌بیند. درخواست محصول یک لایه‌ی **اختیاری** at-rest
  است، بدون اینکه کاربر بی‌هشدار در معرض از دست رفتن غیرقابل‌بازیابی قرار بگیرد.
- تصمیم: یک **کانتینر پشتیبان رمزشده** به‌صورت افزودنی و پیش‌فرض **خاموش**:
  - فقط **پشتیبان** رمز می‌شود، نه سند زنده. سند زنده در هر ذخیره توسط Host خوانده و
    نوشته می‌شود؛ رمزگذاری آن نیازمند مسیر خواندن/نوشتن نیتیو و پرسش گذرواژه در
    استارتاپ است و خطای آن مستقیماً داده‌ی اصلی را از دست می‌دهد. سند زنده و
    `schemaVersion` (۴) دست‌نخورده می‌مانند و هیچ مهاجرتی اجرا نمی‌شود.
  - کانتینر `...bak.enc` کنار همان پشتیبان تأییدشده ساخته می‌شود؛ منبع فقط **خوانده**
    می‌شود. این سرویس هیچ فایل پشتیبان و هیچ سند زنده‌ای را حذف یا بازنویسی نمی‌کند.
  - قالب v1: هدر ۶۴ بایتی (`magic`، نسخه، شناسه‌ی KDF/رمز، تعداد تکرار، salt، nonce،
    key check، طول plaintext) + ciphertext + tag. کل هدر AAD است، پس تغییر هدر
    احراز هویت را می‌شکند و نمی‌تواند بی‌صدا کلید را عوض کند.
  - KDF: PBKDF2-HMAC-SHA256 با ۶۰۰٬۰۰۰ تکرار و salt تصادفی ۱۶ بایتی برای هر کانتینر؛
    رمز: AES-256-GCM با nonce تصادفی ۱۲ بایتی و tag ۱۶ بایتی.
  - `key check` = HMAC-SHA256 از یک برچسب عمومی با کلید مشتق‌شده. این مقدار به مهاجم
    چیزی نمی‌دهد که tag خود GCM نمی‌دهد (آزمایش آفلاین گذرواژه از قبل ممکن است) و فقط
    پیام خطا را دقیق می‌کند: «گذرواژه اشتباه» در برابر «فایل آسیب دیده».
- **چرخه‌ی عمر کلید**: گذرواژه تنها کلید است. برنامه هیچ کلید، salt مشترک، فایل کلید،
  escrow یا کد بازیابی ذخیره نمی‌کند؛ گذرواژه در سند، sidecar، لاگ یا پیام پل نیست و
  فقط در حافظه‌ی همان عملیات می‌ماند. هر کانتینر salt و nonce خودش را دارد.
- **سیاست گم‌شدن کلید (صریح)**: هیچ بازیابی وجود ندارد. گم شدن گذرواژه یعنی همان
  کانتینرها باز نمی‌شوند. مسیر بازیابی رسمی، **پشتیبان plaintext** است که این ویژگی
  هرگز حذفش نمی‌کند و P8-03 هم همیشه جدیدترین پشتیبان تأییدشده را نگه می‌دارد؛ پس
  گم شدن گذرواژه فقط کانتینرها را از دست می‌دهد، نه سند را. کاربر پیش از روشن کردن
  باید هشدارها را ببیند و صریحاً تأیید کند (`acknowledgeUnrecoverable`)، و
  `CreateAsync` بدون همان تأیید و بدون پشتیبان تأییدشده کار نمی‌کند.
- **چرخش کلید**: `RotateAsync` با گذرواژه‌ی قدیم باز می‌کند، با گذرواژه‌ی جدید و
  salt/nonce تازه دوباره می‌بندد، نتیجه‌ی staged را با گذرواژه‌ی جدید باز و مقایسه
  می‌کند و تنها بعد فایل را اتمیک جایگزین می‌کند. گذرواژه‌ی قدیم اشتباه، گذرواژه‌ی
  جدید نامعتبر یا شکست تأیید، فایل و sidecar را بایت‌به‌بایت دست‌نخورده می‌گذارد.
  چرخش کلید **جایگزین بازیابی نیست**: اگر گذرواژه‌ی قدیم گم شده باشد، چرخش ممکن نیست.
- **خروجی plaintext تحت کنترل کاربر**: تنها مسیر تولید plaintext از کانتینر،
  `ExportPlaintextAsync` است: تأیید جداگانه‌ی خودش را می‌خواهد، مقصد باید مطلق، بیرون
  از پوشه‌ی داده‌ی برنامه و نبوده باشد، محتوا پیش از نوشتن دوباره اعتبارسنجی می‌شود و
  هیچ فایلی بازنویسی نمی‌شود. هیچ مسیر دیگری (باز کردن، چرخش، فهرست) چیزی روی دیسک
  نمی‌نویسد.
- **رد شدن DPAPI** (گزینه‌ی جایگزین بررسی و رد شد): DPAPI رمز را به کاربر و معمولاً
  ماشین یک Windows گره می‌زند. برای پشتیبانی که کاربر آگاهانه کپی می‌کند، این دقیقاً
  همان «از دست رفتن غیرقابل‌بازیابی» است که SEC-04 منع می‌کند: کپی روی ماشین یا
  پروفایل دیگر باز نمی‌شود و هیچ بازیابی‌ای ندارد. علاوه بر آن، تنها مسیر
  Windows-only این تغییر می‌شد و در این محیط Linux قابل تأیید نبود. اگر روزی لازم شد،
  DPAPI فقط می‌تواند یک **لایه‌ی دوم** روی یک کانتینر با کلید گذرواژه‌ای باشد، هرگز
  تنها منبع کلید؛ چنین تغییری ADR جدید می‌خواهد.
- **معیارهای توقف**: اگر گذرواژه‌ی تنها-کلید با هشدار صریح و مسیر بازیابی plaintext
  کافی نباشد، یا اگر محصول بخواهد سند زنده هم رمز شود، این تصمیم باید با ADR جدید و
  مسیر بازیابی اثبات‌شده بازبینی شود. رمزگذاری هرگز نباید پیش‌فرض روشن شود.
- gateها: `src/ShavinCalendar.Core.Tests/BackupEncryptionTests.cs` (پیش‌فرض خاموش،
  تأیید اجباری، چرخش کلید، گذرواژه‌ی اشتباه، فایل خراب/بریده/نسخه‌ی ناشناخته،
  قابل‌حمل بودن کانتینر، گم شدن گذرواژه و بازیابی از پشتیبان plaintext، خروجی
  plaintext، فهرست و sidecar) و رگرسیون P8-03 (`BackupServiceTests`). مستند کاربر:
  `docs/BACKUP_ENCRYPTION_FA.md`.
- ریسک باقی‌مانده: هیچ سطح کاربری (UI) برای این قابلیت وجود ندارد؛ سرویس در Host صدا
  زده نمی‌شود و روشن/خاموش کردن آن تا وظیفه‌ی UI بعدی از مسیر کد ممکن نیست. ورود
  گذرواژه از پل مرورگر عمداً انجام نشده تا وقتی مسیر اعتبارنامه با اثبات «بدون لاگ»
  وجود ندارد. تأیید Windows انجام نشده است (کد cross-platform است و در Linux تست
  می‌شود؛ DPAPI استفاده نمی‌شود).

---

## ۳. مدل داده

`storage.js` قرارداد نسخه ۴ را تعریف می‌کند (ADR-014):

- `schemaVersion: 4`
- `preferences`
- `notes` (کلید جلالی)
- `events[]` (هر رویداد می‌تواند `attachments[]` و `recurrence.unsupported` داشته باشد)
- `tasks[]`
- `inbox[]`
- `trades[]`
- `focus`
- `categories[]`
- `calendars[]`
- `holidays` (overrides)
- `meta` (شامل `schemaMigrations`)

`normalizeEvent` و `normalizeTask` مقادیر پیش‌فرض، UID، timestamp و اعتبارسنجی را اعمال می‌کنند. `upgradeData` زنجیره v2→v3→v4 را idempotent و pure اجرا می‌کند و هر گام را در `meta.schemaMigrations` ثبت می‌کند. `validateData` قبل از ذخیره اجرا می‌شود و سندِ مهاجرت‌شده‌ی نامعتبر هرگز نوشته نمی‌شود.

---

## ۴. موتور تقویم

### `civil.js`

- تبدیل Gregorian ↔ JDN، ISO ↔ JDN.
- محاسبه روز هفته، شماره هفته ISO، روزهای ماه، کبیسه.
- عملیات تاریخ بدون وابستگی به `Date` محلی.

### `jalali.js`

- تبدیل JDN ↔ Jalali با الگوریتم قطعی.
- fixtures طلایی: نوروز، تاریخ‌های تاریخی، بازه ۱۶۰۰–۲۴۰۰.
- مقایسه با ICU در بازه ۱۹۰۰–۲۱۰۰.

### `hijri.js`

- Umm al-Qura از `Intl.DateTimeFormat` وقتی در دسترس است.
- محاسبه جدولی (arithmetic) به‌عنوان fallback.
- `normalizeOptions` برای provider و adjustment.
- اعتبارسنجی metadata.

### `timezone.js`

- تبدیل زمان دیواری به instant با `Intl.DateTimeFormat` و منطقه IANA.
- تشخیص gap (بهار) و overlap (پاییز) و گزارش به‌جای حدس.
- پشتیبانی از منطقه‌های نیم‌ساعته/DST غیرمعمول.
- ساعت‌های همراه: `companionClocks(instant, zones)` برای هر zone روشن، ساعت دیواری،
  تاریخ، روز هفته و offset را از `Intl` می‌خواند؛ offset ثابت ذخیره نمی‌شود.
- جلسات معاملاتی: `sessionWindowsForDate` / `sessionStateAt` /
  `nextSessionTransition` با ساعت محلی، روزهای کاری و مرز نیمه‌شب (پایان روی
  تاریخ محلی بعدی حل می‌شود). gap/fold هر مرز در `startStatus`/`endStatus`
  گزارش می‌شود. تاریخ‌های تعطیل جلسه (`exceptions`) پنجره‌ای را می‌بندند که در
  همان تاریخ محلی شروع می‌شود؛ `js/core/trading-sessions.js` این پنجره‌ها را روی
  روز مرجع می‌برد و `sessionBands` خط زمانی را می‌سازد
  (`docs/TRADING_SESSIONS_FA.md`).
- نگاشت `WINDOWS_TIME_ZONES` برای تبدیل شناسه‌های Windows به IANA؛
  `resolveTimeZoneId` فقط IANA معتبر برمی‌گرداند و نام ناشناخته را رد می‌کند.

### `recurrence.js`

- `parseRRule` / `buildRRule` / `expandOccurrences`.
- پشتیبانی `FREQ`, `INTERVAL`, `COUNT`, `UNTIL`, `BYDAY`, `BYMONTH`, `BYMONTHDAY`, `WKST`.
- `EXDATE`, `RDATE`, `RECURRENCE-ID` override.
- سقف تعداد رخداد برای جلوگیری از انفجار محاسباتی.

### `ics.js`

- unfold خطوط، unescape، parse/serialize.
- پشتیبانی `VEVENT`, `VTODO`, `VALARM`, `RRULE`, `EXDATE`, `RDATE`, `RECURRENCE-ID`.
- گزارش `unsupportedProperties` و `errors` بدون دور ریختن بی‌صدا.

### `holidays.js`

- سرویس dataset با cache و override کاربر.
- `entriesForISO` با فیلتر کشور/دسته/سال.
- `coverage(country)` وضعیت پوشش را صریح برمی‌گرداند.
- `metadata()` برای نمایش منبع/مجوز/نسخه.

---

## ۵. پل Native ↔ Web

### قالب پیام

```json
{ "protocol": 1, "action": "save", "requestId": "req_...", "reason": "change", "data": { } }
```

### قواعد امنیتی

- فقط پیام‌های document با origin `https://shavin.local` پذیرفته می‌شوند.
- `protocol` باید ۱ باشد.
- `action` در allowlist و حداکثر ۳۲ کاراکتر.
- کل پیام حداکثر ۱۲ مگابایت: دو برابر سقف فایل خروجی (۵.۵ مگابایت) به‌علاوه envelope، چون محتوای فایل خروجی به‌صورت رشته JSON داخل پیام قرار می‌گیرد و کاراکترهای `"`، `\` و newline می‌توانند دو برابر شوند.
- JSON با max depth 32/64 parse می‌شود.
- ناوبری به هر origin دیگری مسدود است.
- پنجره جدید، permission، download و devtools غیرفعال‌اند.
- هر درخواست منبع `http|https|ws|wss|ftp|file` به میزبان دیگر با `WebResourceRequested` و پاسخ ۴۰۳ لغو می‌شود.
- دیالوگ فایل فقط از طریق Native؛ ورود JSON تا ۲۰ مگابایت متن خام (legacy Pretty/Escaped) و `.ics` تا ۵ مگابایت، و فایل خروجی تا ۵.۵ مگابایت.
- داده ورودی (`.ics`, JSON, dataset) به‌عنوان ورودی غیرقابل‌اعتماد اعتبارسنجی می‌شود.
- CSP: `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; media-src 'none'; worker-src 'none'; manifest-src 'none'; object-src 'none'; base-uri 'none'; frame-src 'none'; form-action 'none'`.

### پاسخ‌ها

Native پاسخ را با `window.ShavinHost.hostEvent({requestId, ...})` برمی‌گرداند. `bridge.js` درخواست‌های هم‌زمان را با `requestId` و timeout مدیریت می‌کند.

### قرارداد Ready و داده اولیه

1. UI به‌محض نصب پل، `{"protocol":1,"action":"ready","handshakeId":"hs_<n>_<ts>","bridgeVersion":1}` را می‌فرستد.
2. Host فقط پس از `ready` معتبر، سند را با `window.ShavinHost.receiveData(payload, handshakeId)` تحویل می‌دهد و همان `handshakeId` را بازمی‌گرداند؛ پاسخ مربوط به handshake کهنه نادیده گرفته می‌شود.
3. `payload` باید شیء JSON با `schemaVersion` بین ۲ و ۳، `preferences` شیء، `notes` شیء، `events` آرایه/شیء و `tasks` آرایه باشد؛ سند نامعتبر هرگز به UI نمی‌رسد.
4. تا پیش از `ready` معتبر، `bridge.save()` مقدار `{ok:false,error:'handshake-not-ready'}` برمی‌گرداند و Host نیز ذخیره را رد می‌کند؛ بنابراین سند خالی روی داده واقعی نوشته نمی‌شود.
5. timeout هر تلاش ۸۰۰۰ms و حداکثر ۳ تلاش با فاصله ۴۰۰ms است. Host در خطا `handshakeError({error,retryable})` می‌فرستد تا UI بی‌درنگ retry کند.
6. پس از پایان تلاش‌ها، init متوقف می‌شود و خطای قابل‌مشاهده (به‌همراه دلیل و تعداد تلاش) نمایش داده می‌شود.
7. با هر reload، Host وضعیت `_uiReady`/`_initialDataSent` را صفر می‌کند تا handshake جدید انجام شود.

---

## ۶. چرخه ذخیره

1. تغییر در UI → `scheduleSave()` با debounce ۳۵۰ms.
2. `serializeData` + `validateData`.
3. `postMessage({action:'save', data, reason})`.
4. Native: `DataShapeValidator` → `DataFileStore.SaveAsync`.
5. پاسخ `saveConfirmed(ok, info)`.
6. UI وضعیت «ذخیره شد» یا خطا را نشان می‌دهد.

مهاجرت: اولین ذخیره با `reason='migration'` و پشتیبان `pre-migration`.

### Flush پیش از خروج

- بستن پنجره در حالت معمول فقط به Dock برمی‌گردد و ذخیره‌ای را تحمیل نمی‌کند.
- خروج واقعی (منوی Tray، پیام `exit` یا سیگنال `--quit`) و shutdown/logoff ویندوز مسیر Flush دارند.
- Host با `window.ShavinHost.prepareForShutdown()` یک Flush واحد و idempotent می‌خواهد؛ UI ابتدا debounce یادداشت را با آرگومان‌های معلق اجرا می‌کند، debounce سند را لغو می‌کند و فقط اگر تغییری ذخیره‌نشده باشد یک ذخیره انجام می‌دهد، سپس `shutdownComplete(ok)` را می‌فرستد.
- Host تا ۸ ثانیه (و در `SessionEnding` حداکثر ۵ ثانیه داخل یک `DispatcherFrame`) منتظر ACK می‌ماند. شکست یا timeout خروج بی‌خبر نیست: در خروج تعاملی دیالوگ بازگشت/خروج نمایش داده می‌شود و در shutdown ویندوز نتیجه در لاگ تشخیصی ثبت می‌شود.

---

## ۷. چرخه یادآور

- هر ۶۰ ثانیه، رخدادهای بازه دیروز تا فردا بررسی می‌شوند.
- زمان شروع با منطقه رویداد به instant تبدیل می‌شود.
- `fireAt = start - minutesBefore`.
- کلید یکتا در `meta.firedReminders` ذخیره می‌شود تا پس از restart تکرار نشود.
- نوتیفیکیشن از Native/Tray نمایش داده می‌شود.
- پنجره ۲۴ ساعته برای یادآورهای ازدست‌رفته.

---

## ۸. چرخه پنجره

- Dock: کپسول لبه‌ای ۱۲۶×۶۶ / ۱۴۸×۷۲ / ۱۶۴×۸۰ DIP بر اساس `dockSize`، بدون فعال‌سازی، Topmost (UI-08).
- Popup: ۳۶۰×۶۰۰ / ۴۰۰×۶۵۰ / ۴۶۰×۷۲۰ بر اساس `popupSize`؛ پیش‌فرض بالای Dock، و پس از Drag همان `PopupPosition` ذخیره‌شده (در صورت معتبر بودن) بازیابی می‌شود. با از دست دادن فوکوس بسته می‌شود (مگر modal باز باشد).
- Full: ۱۱۰۰×۷۸۰، مرکز مانیتور، قابل تغییر اندازه.
- جای‌گذاری با `DockGeometry` و `MonitorMap` در مختصات canonical پیکسل دستگاه انجام می‌شود؛ `DockPosition`/`PopupPosition` در Registry نگهداری می‌شوند و Clamp چند‌مانیتوری/DPI دارند.
- Region گرد با `CreateRoundRectRgn`؛ در حالت Dock یک کپسول با قطر برابر ارتفاع پنجره و در Popup با شعاع ۴۴ DIP.
- Acrylic/DWM best-effort؛ در صورت پشتیبانی نشدن، پس‌زمینه جایگزین.

---

## ۹. تست‌پذیری

- موتور تقویم بدون DOM تست می‌شود (`node --test`).
- Core دات‌نت با xUnit و فایل‌های موقت تست می‌شود.
- UI با Playwright در Chromium و با mock پل Host تست می‌شود.
- قرارداد پل (نام تابع، allowlist اکشن‌ها، نسخه پروتکل و شکل payload) با `tests-js/bridge-contract.test.js` و handshake با `tests-js/bridge-handshake.test.js` و `tests-js/browser/handshake.mjs` بررسی می‌شود.
- رفتار واقعی WPF/WebView2 نیازمند Windows است و در چک‌لیست جداگانه آمده است.

---

## ۱۰. ساخت

```bash
# JS
node --test tests-js/*.test.js

# .NET
dotnet test src/ShavinCalendar.Core.Tests
dotnet publish src/ShavinCalendar.App -c Release -r win-x64 --self-contained true

# Installer
makensis installer/ShavinCalendar.nsi
```

جزئیات در `DEVELOPER_GUIDE_FA.md`.
