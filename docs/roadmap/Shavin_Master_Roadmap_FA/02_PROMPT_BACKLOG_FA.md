# Backlog اجرایی پرامپت‌های Shavin — ۵۰ وظیفه اتمی

**قاعده:** در هر نوبت فقط یک ID اجرا شود. هیچ پرامپتی مجاز نیست به فاز بعد بپرد، scope را گسترش دهد یا Commit/Push انجام دهد. همه سختی‌ها حداکثر ۵/۱۰ هستند.

هر مورد در این سند «تعریف کار» است. هنگام اجرا، آن را با قالب سند `07_PROMPT_EXECUTION_TEMPLATE_FA.md` به پرامپت کامل تبدیل کنید.

## P1 — تثبیت و قابلیت‌اعتماد پایه (5 پرامپت)

**هدف فاز:** ادغام و تثبیت اصلاحات گزارش‌شده، تضمین چرخه داده و خروج امن، و بستن ریسک‌های P0 پیش از توسعه قابلیت‌های جدید.

### P1-01 — ادغام و اعتبارسنجی قرارداد Ready و داده اولیه

- **وظیفه واحد:** اصلاح گزارش‌شده مرحله ۱ را از Working Tree/گزارش کاربر به شاخه کاری مخزن منتقل/بازبینی کن؛ فقط قرارداد handshake و تحویل داده اولیه را هدف بگیر.
- **پیش‌نیاز:** main روی 2f42a97؛ گزارش کاربر از patch محلی، هنوز در main نیست.
- **محدوده مجاز:** MainWindow.xaml.cs، bridge.js، app.js و تست Host Bridge؛ بدون تغییر schema یا UI.
- **معیار پذیرش:** C# و JS دقیقاً روی یک API توافق کنند؛ init بدون Ready معتبر ادامه نیابد؛ timeout/error/retry روشن باشد؛ هیچ Save پیش از دریافت داده معتبر رخ ندهد؛ مسیر واقعی نام تابع C#↔JS در تست بررسی شود.
- **تست و شواهد:** JS unit، Host Bridge، Browser Integration، .NET و Windows WebView2 smoke؛ سناریوی cold start، reload، retry و payload نامعتبر.
- **سختی هدف:** 4/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P1-02 — یکسان‌سازی اندازه UTF-8 و مرز Import/Export

- **وظیفه واحد:** اصلاح گزارش‌شده مرحله ۲ را بازبینی و به شاخه کاری منتقل کن؛ معیار canonical حجم JSON، سقف‌ها و رفتار Legacy را یکسان کن.
- **پیش‌نیاز:** P1-01؛ گزارش patch مرحله ۲ در Working Tree، نه main.
- **محدوده مجاز:** storage.js، MainWindow.xaml.cs، DataFileStore.cs، AppPaths.cs، serialization helpers و تست‌ها؛ صرفاً مسیر اندازه/Import/Export.
- **معیار پذیرش:** فارسی/عربی/ایموجی بر مبنای UTF-8 canonical اندازه‌گیری شوند؛ ورودی Pretty/Escaped قدیمی در سقف raw مجاز parse و سپس canonical validate شود؛ خروجی نهایی سقف مشخص داشته باشد؛ اسناد زنده در خطا تغییر نکنند.
- **تست و شواهد:** تست مرزی دقیق سقف، legacy Pretty/Escaped، import failure no-mutation، export cap، .NET raw bytes و اجرای Windows file dialog/ExecuteScript.
- **سختی هدف:** 5/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P1-03 — حفظ معنای رویداد هنگام ویرایش

- **وظیفه واحد:** اصلاح گزارش‌شده مرحله ۳ را بازبینی و منتقل کن؛ مدت، یادآورهای چندگانه، RRULE و semantics override/series حفظ شوند.
- **پیش‌نیاز:** P1-01 و P1-02؛ گزارش patch مرحله ۳ محلی است، نه main.
- **محدوده مجاز:** dialogs.js، event-form.js در صورت وجود، recurrence/model و تست‌های event-edit؛ هیچ UI feature جدیدی برای یادآور چندگانه نساز.
- **معیار پذیرش:** ویرایش فیلد نامرتبط duration/reminders/recurrence/override را تغییر ندهد؛ مقدارهای 45/75/90/105 دقیقه، چند یادآور و RRULEهای پشتیبانی‌شده round-trip شوند؛ بخش پشتیبانی‌نشده بی‌صدا حذف نشود و هشدار/حفظ داده داشته باشد.
- **تست و شواهد:** Unit + Browser edit + save/reload fixture؛ رویداد تمام‌روز/چندروزه، recurrence scope و مقایسه داده قبل/بعد.
- **سختی هدف:** 5/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P1-04 — ذخیره قطعی تغییرات پیش از خروج

- **وظیفه واحد:** مسیر dirty-state و debounce را طوری اصلاح کن که خروج واقعی، بستن پنجره/خروج Tray و shutdown ویندوز، تغییرات معلق را Flush و نتیجه را مشخص کند.
- **پیش‌نیاز:** P1-01 تا P1-03؛ حفظ قرارداد Save.
- **محدوده مجاز:** app.js، bridge.js، MainWindow.xaml.cs و DataFileStore فقط در حد shutdown/save acknowledgment؛ از افزودن auto-save موازی و رقابتی پرهیز شود.
- **معیار پذیرش:** Flush واحد و idempotent؛ shutdown تا دریافت ACK یا timeout کنترل‌شده منتظر بماند؛ شکست ذخیره مانع خروج بی‌خبر شود و گزینه بازگشت/خروج آگاهانه بدهد؛ debounce و note debounce هم پوشش داده شوند.
- **تست و شواهد:** تست فوری Save→Exit زیر 350ms، چند Save پشت‌سرهم، bridge timeout/failure، process-close و Windows tray exit/restart؛ فایل اصلی و backup hash مقایسه شوند.
- **سختی هدف:** 5/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P1-05 — بازیابی تنظیمات ناسالم و شروع امن

- **وظیفه واحد:** تنظیمات ناقص/ناسالم/نسخه آینده را طوری هندل کن که برنامه crash نکند و داده رویدادها دست‌نخورده بماند.
- **پیش‌نیاز:** P1-01 و مدل داده فعلی.
- **محدوده مجاز:** storage.js، preference validation/defaults، startup path و تست؛ فقط preferences و مسیر startup.
- **معیار پذیرش:** هر کلید preference validate و default شود؛ داده ناشناخته حفظ یا گزارش شود؛ خطای preferences نباید باعث جایگزینی کل document شود؛ reset فقط با تأیید و محدوده روشن.
- **تست و شواهد:** Fixtures برای missing/null/wrong-type/out-of-range/unknown keys/future schema؛ restart، import، restore و Windows startup resilience.
- **سختی هدف:** 4/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

**Gate خروج P1:** قرارداد Host↔UI در سورس شاخه کاری یکپارچه و تست شود؛ داده اولیه فقط پس از Ready معتبر تحویل شود؛ Save در خروج Flush/تأیید شود؛ تنظیمات خراب باعث Crash نشوند؛ هیچ سند خالی/ناقص ذخیره نشود؛ تست‌های JS/.NET/Browser/Bridge و build ویندوزی پاس شوند.

---

## P2 — Dock، Hover و تعامل با موس (6 پرامپت)

**هدف فاز:** تبدیل Dock/Popup به تجربه دسکتاپ سریع، خوانا، قابل پیش‌بینی و پایدار؛ بدون Focus theft یا بسته‌شدن ناخواسته.

### P2-01 — خوانایی و مقیاس Dock

- **وظیفه واحد:** اندازه Dock، ساعت، روز و ماه را با سلسله‌مراتب بصری خوانا بازطراحی کن، بدون افزودن رفتار Hover.
- **پیش‌نیاز:** P1 کامل.
- **محدوده مجاز:** MainWindow.xaml constants و style.css/UI فقط اندازه/typography؛ layout باید با DPI هماهنگ باشد.
- **معیار پذیرش:** ساعت در اندازه عادی خوانا باشد؛ اندازه‌های کوچک/متوسط/بزرگ و 12/24h به‌صورت داده/تنظیم پایدار قابل انتخاب باشد؛ متن قطع یا روی‌هم‌افتاده نشود.
- **تست و شواهد:** Chromium screenshots فقط برای UI، سپس WPF Windows در 100/125/150/200 DPI؛ contrast/readability و bounds.
- **سختی هدف:** 3/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P2-02 — ماشین حالت Hover بازشدن Popup

- **وظیفه واحد:** Hover-open را با state machine و delay قابل تنظیم پیاده‌سازی کن؛ کلیک فعلی باید fallback فوری باقی بماند.
- **پیش‌نیاز:** P2-01، P1 Ready handshake.
- **محدوده مجاز:** MainWindow.xaml.cs window lifecycle، bridge.js و app.js فقط event bridge لازم؛ هیچ Pin/Drag/snap در این پرامپت.
- **معیار پذیرش:** Pointer enter شروع delay؛ leave قبل از پایان لغو؛ Popup بدون Activate/Focus theft باز شود؛ در Full و Modal Hover غیرفعال/مهار شود؛ setting خاموش/روشن respected.
- **تست و شواهد:** Unit state-machine (اگر pure helper)، Browser integration pointer event mock، Windows واقعی با focus/alt-tab/typing.
- **سختی هدف:** 5/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P2-03 — عبور موس Dock به Popup و Pin/Auto-close

- **وظیفه واحد:** تعامل چندسطحی Dock→Popup را کامل کن: grace period، داخل Popup ماندن، Pin و بستن هوشمند.
- **پیش‌نیاز:** P2-02.
- **محدوده مجاز:** MainWindow.xaml.cs focus/deactivated، app.js/bridge.js، popup head/footer و state flags.
- **معیار پذیرش:** حرکت موس از Dock به Popup باعث close نشود؛ leave نهایی بعد از delay تنظیم‌شده ببندد؛ Pin موقت/پایدار داشته باشد؛ modal/context menu/input مانع dismiss شود؛ Escape/Outside click semantics مستند باشد.
- **تست و شواهد:** Windows UI scenario matrix: crossing gap، slow pointer، modal، context menu، text input، pinned، Full mode و deactivation.
- **سختی هدف:** 5/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P2-04 — Drag واقعی Dock و Snap موقعیت

- **وظیفه واحد:** قابلیت جابه‌جایی خود Dock را با ناحیه drag مشخص و snap/پایداری موقعیت بساز؛ drag نباید با click یا Hover تداخل کند.
- **پیش‌نیاز:** P2-02 و P2-03.
- **محدوده مجاز:** MainWindow.xaml.cs position/DragMove، UI hit region، persisted settings/registry adapter؛ بدون multi-monitor redesign وسیع.
- **معیار پذیرش:** Drag از خود Dock انجام شود؛ click کوتاه Popup را باز کند؛ drag threshold از click تفکیک شود؛ snap به لبه با فاصله قابل تنظیم؛ موقعیت معتبر بعد restart حفظ شود.
- **تست و شواهد:** Windows real drag/drop, click-vs-drag threshold, min/max work area, persisted settings, screen edge snap, no accidental click.
- **سختی هدف:** 5/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P2-05 — منوی سریع، راست‌کلیک و چرخ موس تقویم

- **وظیفه واحد:** منوی contextual و پیمایش ماه با wheel را اضافه کن؛ عملکرد mouse wheel فقط وقتی pointer روی mini-calendar است فعال باشد.
- **پیش‌نیاز:** P2-03.
- **محدوده مجاز:** Popup mini-grid، UI event wiring و native context surface در صورت نیاز.
- **معیار پذیرش:** Right-click منوی سریع با افزودن رویداد/کار، جست‌وجو، تنظیمات و pin/close باز کند؛ wheel ماه را عوض کند؛ مصرف wheel در input/scroll areaها مختل نشود.
- **تست و شواهد:** Browser tests contextmenu/wheel target, keyboard equivalent, RTL, scroll containment و Windows pointer integration.
- **سختی هدف:** 4/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P2-06 — چندمانیتوره، Taskbar و DPI مختلط

- **وظیفه واحد:** جای‌گذاری Dock/Popup را برای چند مانیتور و نمایشگرهای DPI متفاوت robust کن.
- **پیش‌نیاز:** P2-04 و P2-03.
- **محدوده مجاز:** MainWindow.xaml.cs، monitor/work-area/DPI helpers، persistence و Windows tests.
- **معیار پذیرش:** Popup در WorkArea مانیتور Dock بماند؛ monitor disconnect/taskbar relocation/sleep-resume clamp امن؛ مختصات بین DPIها پرش نکند؛ save position فقط با مختصات canonical.
- **تست و شواهد:** Windows matrix: 1/2/3 monitors; mixed 100/125/150/200%; taskbar each edge; disconnect/reconnect; resolution change; sleep/resume.
- **سختی هدف:** 5/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

**Gate خروج P2:** Hover با تأخیر تنظیم‌پذیر و کلیک fallback کار کند؛ مسیر موس Dock→Popup پایدار باشد؛ Pin و بستن هوشمند کار کند؛ Dock از ناحیه مشخص Drag شود و موقعیت/مانیتور درست حفظ شود؛ تعامل راست‌کلیک/چرخ موس/تقویم کوچک تست شود؛ DPI و چندمانیتوره روی Windows اعتبارسنجی شود.

---

## P3 — تقویم پیشرفته و صفحه «الان و بعدش» (6 پرامپت)

**هدف فاز:** ساخت صفحه روزمحور عملیاتی که رویداد بعدی، کار مهم، زمان آزاد، جدول زمانی، تاریخچه فعالیت و داده تعطیلات معتبر را از هسته مشترک استخراج کند.

### P3-01 — صفحه «الان و بعدش»

- **وظیفه واحد:** یک صفحه روزمره بساز که اکنون، رویداد بعدی، کار مهم بعدی و فاصله زمانی را از هسته داده نمایش دهد.
- **پیش‌نیاز:** P1، P2 برای دسترسی Popup؛ Events/Tasks current schema.
- **محدوده مجاز:** UI view module جدید/موجود، selectorهای read-only و routing؛ بدون تغییر داده در این گام.
- **معیار پذیرش:** نمایش Now، next event/task با دلیل اولویت؛ empty state؛ رخداد تمام‌روز و timezone درست؛ کلیک آیتم به جزئیات موجود برود؛ عدم نمایش آیتم لغوشده/انجام‌شده طبق سیاست.
- **تست و شواهد:** Selector unit tests با داده مرزی؛ Browser interaction؛ timezone today/overnight.
- **سختی هدف:** 4/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P3-02 — خط زمانی روز و تداخل زمانی

- **وظیفه واحد:** نمایش timeline روز با رویدادها، وظایف زمان‌دار و فاصله‌های آزاد را پیاده کن.
- **پیش‌نیاز:** P3-01.
- **محدوده مجاز:** domain selectors + day view; layout و overlap geometry.
- **معیار پذیرش:** تداخل‌ها مشخص شوند؛ چند رویداد همزمان قابل مشاهده باشند؛ تمام‌روز جدا باشد؛ zoom/scroll در 24h پایدار؛ بافرها تا وقتی منبع ندارند به‌عنوان تخمین مخفی نشوند.
- **تست و شواهد:** Golden tests برای geometry, midnight crossing, multi-day, DST zone, overlaps و browser responsive.
- **سختی هدف:** 5/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P3-03 — منطقه‌های زمانی همراه و جلسات معاملاتی

- **وظیفه واحد:** نمایش دو/چند ساعت همراه و زمان جلسات قابل تعریف را به لایه زمان اضافه کن؛ هنوز دفترچه معامله را نساز.
- **پیش‌نیاز:** P3-02؛ timezone core موجود.
- **محدوده مجاز:** timezone service، settings data، day dashboard؛ عدم استفاده از offset ثابت.
- **معیار پذیرش:** IANA TZID؛ DST خودکار؛ label واضح؛ جلسات با روزهای کاری/ساعت محلی/مرز نیمه‌شب؛ خاموش/روشن‌شدن هر zone.
- **تست و شواهد:** Timezone unit tests Europe/Amsterdam, Asia/Tehran, America/New_York, Australia/Lord_Howe; DST transitions; Windows time zone mapping.
- **سختی هدف:** 5/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P3-04 — حافظه تاریخی و مرور روزهای گذشته

- **وظیفه واحد:** سابقه روزانه رویداد، کار، یادداشت و تصمیم‌های ثبت‌شده را قابل مرور و جست‌وجو کن؛ از log تشخیصی به‌عنوان تاریخچه کاربر استفاده نکن.
- **پیش‌نیاز:** P1، P3-01، P4-01 برای Inbox و داده ثبت‌شده.
- **محدوده مجاز:** activity query/view و در صورت نیاز مدل رویدادهای فعالیت با طراحی جداگانه؛ log فنی ممنوع.
- **معیار پذیرش:** روز گذشته بر اساس داده واقعی بازسازی شود؛ تغییر/حذف داده مرز تاریخچه را روشن کند؛ منبع هر فعالیت به Event/Task/Note قابل کلیک باشد؛ داده تکراری تولید نشود.
- **تست و شواهد:** Unit date range & timezone; save/reload; delete/undo; large history and privacy tests.
- **سختی هدف:** 4/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P3-05 — شاخص ظرفیت روز

- **وظیفه واحد:** ظرفیت روز را با فرمول شفاف از زمان در دسترس، رویدادهای رزروشده، مدت تخمینی کار و بافرهای تعریف‌شده محاسبه کن.
- **پیش‌نیاز:** P3-02 و P3-03؛ P5 برای duration estimates در تکمیل بعدی.
- **محدوده مجاز:** pure domain calculator و read-only UI؛ بدون AI recommendation و بدون تغییر خودکار برنامه.
- **معیار پذیرش:** تعریف denominator و بازه روز مشخص؛ ظرفیت منفی/overbooked مدیریت شود؛ زمان‌های ناشناخته به‌عنوان تخمین علامت بخورند؛ کاربر بتواند مبنا را تنظیم کند.
- **تست و شواهد:** Unit tests empty/overlap/all-day/timezone/DST/unknown durations/overbooked; compare hand-calculated fixtures.
- **سختی هدف:** 4/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P3-06 — داده تعطیلات نسخه‌دار و منطقه‌ای

- **وظیفه واحد:** سامانه holiday dataset را از نظر کشور/منطقه، نوع مناسبت، منبع، نسخه و مجوز کامل کن؛ هر dataset نامعتبر یا بدون مجوز باید partial/unavailable نمایش داده شود.
- **پیش‌نیاز:** موتور تقویم و preferences فعلی؛ منابع holiday data و مجوزها باید بررسی شوند.
- **محدوده مجاز:** holiday service, dataset manifest, source metadata, settings filters؛ هیچ تاریخ رسمی بدون مرجع معتبر اضافه نکن.
- **معیار پذیرش:** official public holiday از observance/religious/cultural جدا؛ پوشش سال/منطقه و sourceUrl/license/retrievedAt/version مشخص؛ updateها offline-safe و integrity checked؛ داده کاربر دست‌نخورده.
- **تست و شواهد:** Schema/metadata unit tests، source/license manifest review، coverage fixtures، offline startup، corrupted dataset and update rollback.
- **سختی هدف:** 5/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

**Gate خروج P3:** نمای «الان و بعدش» با اولویت‌های قابل توضیح؛ خط زمانی روز و تداخل‌ها؛ نمایش چند منطقه زمانی/جلسه؛ تاریخچه قابل جست‌وجو؛ شاخص ظرفیت روز با منطق شفاف و تست‌شده ارائه شود.

---

## P4 — ثبت سریع فارسی، صندوق ورودی و جست‌وجو (8 پرامپت)

**هدف فاز:** ثبت بی‌اصطکاک فکر/قرار/کار/یادداشت فارسی و تبدیل کنترل‌شده ورودی طبیعی به داده ساختاریافته، همراه جست‌وجوی محلی.

### P4-01 — مدل و رابط صندوق ورودی

- **وظیفه واحد:** Inbox item را برای ایده، یادداشت، کار، قرار و ورودی ناقص طراحی و پیاده کن، با حفظ سازگاری و بدون وادار کردن کاربر به تکمیل فوری.
- **پیش‌نیاز:** P1؛ data model review; schema change gate must be explicitly approved.
- **محدوده مجاز:** مدل domain/storage + Inbox view + empty states؛ تا تصویب schema فقط proposal/branch isolated.
- **معیار پذیرش:** هر آیتم ID پایدار، متن خام، نوع پیشنهادی/تأییدشده، timestamp و state دارد؛ draft ناقص ذخیره شود؛ تبدیل/حذف قابل ردیابی باشد.
- **تست و شواهد:** Schema fixture/migration design first; unit CRUD; recovery; Persian unicode; browser flow.
- **سختی هدف:** 5/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P4-02 — میانبر سراسری ثبت سریع

- **وظیفه واحد:** میانبر سراسری Windows برای باز کردن Quick Capture بساز؛ register/unregister و conflict failure باید امن باشد.
- **پیش‌نیاز:** P4-01، P2 native window lifecycle.
- **محدوده مجاز:** WPF host hotkey registration و bridge action؛ UI فقط capture panel.
- **معیار پذیرش:** Hotkey configurable/default documented؛ conflict یا permission failure واضح؛ با خروج/Startup/relaunch registration تکراری نشود؛ برنامه از tray/dock بدون focus theft غیرضروری فعال شود.
- **تست و شواهد:** Windows-only integration tests: register/unregister, collision, sleep/resume, multiple instances, startup.
- **سختی هدف:** 5/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P4-03 — تحلیل‌گر محلی تاریخ و زمان فارسی

- **وظیفه واحد:** Parser rule-based و محلی برای عبارت‌های رایج فارسی بساز که candidateهای عنوان/تاریخ/زمان/یادآور را استخراج کند.
- **پیش‌نیاز:** P4-01؛ P3 calendar/timezone domain.
- **محدوده مجاز:** pure parser module؛ بدون فراخوانی شبکه/LLM؛ پوشش فارسی و ارقام فارسی/لاتین.
- **معیار پذیرش:** عبارت نسبی با مرجع زمان و timezone مشخص resolve شود؛ ابهام به candidate بدل شود؛ هیچ save خودکار رخ ندهد؛ confidence/جزئیات قابل مشاهده باشد.
- **تست و شواهد:** Golden corpus فارسی (روزهای هفته، فردا، پس‌فردا، ساعت، نیم‌ساعت قبل، اعداد فارسی/لاتین)، boundary timezone و fuzz malformed input.
- **سختی هدف:** 5/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P4-04 — تأیید و رفع ابهام قبل از ذخیره

- **وظیفه واحد:** UI تأیید استخراج‌ها را بساز که کاربر بتواند فیلدهای استخراج‌شده را اصلاح کند یا ورودی خام را به Inbox بفرستد.
- **پیش‌نیاز:** P4-03 و P4-01.
- **محدوده مجاز:** Quick Capture UI/validation/error states؛ اتصال به Event/Task only after confirmation.
- **معیار پذیرش:** عنوان/نوع/تاریخ/زمان/zone/reminder نمایش یابد؛ مورد مبهم unresolved بماند؛ تایید کاربر تنها مسیر ساخت Event زمان‌دار باشد؛ cancel متن خام را از دست ندهد.
- **تست و شواهد:** Browser tests confirmation, edit candidates, ambiguous date, cancel, malformed parse, Persian RTL.
- **سختی هدف:** 4/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P4-05 — تبدیل Inbox به Event، Task یا Note

- **وظیفه واحد:** عملیات تبدیل دوطرفه/کنترل‌شده را بساز تا یک ورودی به Event/Task/Note تبدیل شود بدون duplicate ناخواسته.
- **پیش‌نیاز:** P4-01 و P4-04؛ P5 task model.
- **محدوده مجاز:** domain conversion functions و UI action؛ حفظ source id/link.
- **معیار پذیرش:** تبدیل atomic باشد؛ داده خام/منبع حفظ یا آرشیو شود؛ تبدیل مجدد duplicate نسازد؛ قابلیت بازگشت/لغو روشن باشد.
- **تست و شواهد:** Unit transformation, repeated conversion idempotency, persistence reload and error atomicity.
- **سختی هدف:** 4/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P4-06 — پیوست فایل، تصویر و لینک

- **وظیفه واحد:** پیوست محلی را به Inbox/Event/Task/Trade entry وصل کن؛ فقط metadata و فایل‌های کپی/مدیریت‌شده امن.
- **پیش‌نیاز:** P4-01؛ طراحی storage/backup approval؛ P8 migration/backup تکمیل نهایی.
- **محدوده مجاز:** native file picker, attachment store, safe names, size limits, metadata; no remote fetching.
- **معیار پذیرش:** فایل اصلی user بدون اجازه تغییر نکند؛ path traversal ممنوع؛ remove attachment داده اصلی را حذف نکند مگر policy صریح؛ missing file حالت قابل بازیابی داشته باشد.
- **تست و شواهد:** Unit validation file type/size/hash/path traversal; copy failure atomicity; Windows picker; backup restore incl. attachments.
- **سختی هدف:** 5/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P4-07 — جست‌وجوی دقیق یکپارچه محلی

- **وظیفه واحد:** جست‌وجوی عنوان/شرح/مکان/یادداشت/کار/Inbox/معامله را با فیلتر و مرتب‌سازی در دستگاه فراهم کن.
- **پیش‌نیاز:** P4-01 و مدل‌های P5/P6 به‌صورت incremental.
- **محدوده مجاز:** index/query service local؛ normalize Persian/Arabic forms/diacritics/digits؛ no cloud.
- **معیار پذیرش:** نتایج نوع و تاریخ و منبع را مشخص کنند؛ جست‌وجو با 5000+ records پاسخ‌گو؛ remove/update index consistency؛ no private text in logs.
- **تست و شواهد:** Unit normalization; exact search fixtures; performance 5k/50k records; rebuild index after restore.
- **سختی هدف:** 4/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P4-08 — جست‌وجوی مفهومی آفلاین

- **وظیفه واحد:** جست‌وجوی نزدیک‌معنا را فقط با موتور قابل اجرای محلی و معیار دقت/کارایی مشخص بررسی و در صورت امکان پیاده کن؛ در غیر این صورت lexical fallback را حفظ کن.
- **پیش‌نیاز:** P4-07؛ تصمیم معماری/حجم/runtime قبل از implementation.
- **محدوده مجاز:** spike محدود، offline-only; optional local embeddings/model; no network, telemetry or external API.
- **معیار پذیرش:** بدون اتصال بیرونی؛ توضیح تفاوت exact/semantic؛ مدل/وابستگی قابل حذف؛ index قابل rebuild؛ اگر وزن/هزینه غیرقابل قبول است، نتیجه تحقیق و stop report تحویل شود.
- **تست و شواهد:** Benchmark recall@k روی corpus فارسی برچسب‌خورده، memory/disk/latency cold/warm، no-network test.
- **سختی هدف:** 5/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

**Gate خروج P4:** ورودی ناقص بدون اجبار به تکمیل ذخیره شود؛ میانبر سراسری با چرخه عمر امن؛ تحلیل تاریخ/زمان/یادآور فارسی با تأیید کاربر؛ صندوق ورودی و تبدیل نوع؛ پیوست امن؛ جست‌وجوی دقیق و در صورت امکان جست‌وجوی معنایی کاملاً محلی.

---

## P5 — مدیریت کارها، یادآوری و تمرکز (6 پرامپت)

**هدف فاز:** تبدیل شاوین به ابزار پیگیری کارها و تعهدات روزانه، با اعلان قابل اقدام و تمرکز قابل اندازه‌گیری.

### P5-01 — چرخه عمر و اولویت Task

- **وظیفه واحد:** Task را از boolean done فراتر ببر: وضعیت، اولویت، موعد، مدت تخمینی، قدم بعدی و لینک به Event/Note.
- **پیش‌نیاز:** P1، P3-01؛ P4-05 برای convert.
- **محدوده مجاز:** Task domain model, editor, list/day view; schema version gate.
- **معیار پذیرش:** وضعیت‌های تعریف‌شده و transition مجاز؛ completedAt سازگار؛ اولویت نمایشی و قابل فیلتر؛ next action مستقل از title؛ Event جدا از Task بماند.
- **تست و شواهد:** Unit state transitions, migration, filters, keyboard/browser, round-trip.
- **سختی هدف:** 4/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P5-02 — وابستگی، انتظار و تعویق کارها

- **وظیفه واحد:** Dependency ساده بین Taskها و وضعیت waiting/blocked را بساز و تعویق مکرر را ثبت کن.
- **پیش‌نیاز:** P5-01.
- **محدوده مجاز:** task relation graph validation, UI indicators, counters; avoid automatic rescheduling.
- **معیار پذیرش:** cycle dependency رد شود؛ حذف task لینک‌ها را مدیریت کند؛ waiting reason ثبت شود؛ repeated postpone بر اساس تاریخچه واقعی محاسبه شود، نه حدس.
- **تست و شواهد:** Graph tests cycles/deleted refs, postpone counts, large graph, migration and restore.
- **سختی هدف:** 5/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P5-03 — سیاست یادآوری و اقدامات کاربر

- **وظیفه واحد:** Reminder interaction را با Done/Later/Snooze/Reschedule/Cancel و policy تکرار قابل تنظیم بساز.
- **پیش‌نیاز:** P5-01 و P1 data durability.
- **محدوده مجاز:** Reminder domain/service, UI notification actions; single reminder editor limitation should be intentionally resolved here.
- **معیار پذیرش:** چند یادآور ایجاد/ویرایش/حذف شوند؛ اقدام کاربر idempotent؛ snooze schedule ثبت شود؛ سیاست توقف تکرار و quiet hours روشن باشد.
- **تست و شواهد:** Unit schedule/idempotency/repeat, notification actions, event/task transitions, crash/restart.
- **سختی هدف:** 5/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P5-04 — زمان‌بندی پایدار اعلان Native

- **وظیفه واحد:** یادآورها را از polling صرفِ process-running به scheduler پایدار Windows منتقل/تکمیل کن؛ طراحی OS capability و fallback مستند شود.
- **پیش‌نیاز:** P5-03؛ Windows host; P1-04.
- **محدوده مجاز:** Windows notification/task scheduling adapter; preserve local-only.
- **معیار پذیرش:** یادآور پس از restart/login/sleep-resume دوباره محاسبه شود؛ اعلان duplicate نشود؛ click deep-link exact event/task؛ disabled system notification state توضیح داده شود.
- **تست و شواهد:** Windows real: shutdown, login, sleep, time-zone change, permission off, offline; manual evidence required.
- **سختی هدف:** 5/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P5-05 — حالت تمرکز و ثبت ایده بدون خروج

- **وظیفه واحد:** Focus session با تایمر، هدف روزانه، pause/resume/end، تاریخچه و ورود سریع ایده را اضافه کن.
- **پیش‌نیاز:** P4-01/02 و P5-01.
- **محدوده مجاز:** focus model/service, tray/dock UI, quick capture hook; no external blocking APIs initially.
- **معیار پذیرش:** session crash/restart recovery policy؛ زمان واقعی elapsed درست؛ idea capture modal مزاحم نباشد؛ Focus DND فقط اعلان‌های تعریف‌شده را ساکت کند.
- **تست و شواهد:** Unit timer state machine using injected clock; restart restore; Windows tray and accessibility tests.
- **سختی هدف:** 4/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P5-06 — مرور روزانه و برنامه‌ریزی هفتگی

- **وظیفه واحد:** مرور روز/هفته را برای انجام‌شده، عقب‌افتاده، منتظر، یادداشت و تمرکز فراهم کن.
- **پیش‌نیاز:** P3-04، P5-01 تا P5-05.
- **محدوده مجاز:** report selectors + review UI; use persisted domain data not diagnostic logs.
- **معیار پذیرش:** مرور از timezone/day boundary درست استفاده کند؛ آیتم‌های منتقل‌شده با اصل داده linked باشند؛ هیچ برنامه‌ای بدون تأیید user تغییر نکند.
- **تست و شواهد:** Snapshot fixtures day/week, DST/date boundary, complete/overdue/waiting, reload and browser flow.
- **سختی هدف:** 4/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

**Gate خروج P5:** چرخه عمر Task و قدم بعدی؛ وابستگی و انتظار/تعویق؛ سیاست یادآوری و اقدامات قابل اقدام؛ زمان‌بندی پایدار Native؛ Focus/DND؛ مرور روزانه/هفتگی با داده واقعی و بدون تکرار/گم‌شدن اعلان.

---

## P6 — دفترچه معاملاتی و نظم ترید (6 پرامپت)

**هدف فاز:** ثبت و ارزیابی انضباط معاملاتی به‌عنوان لایه‌ای از همان تقویم/کار/یادداشت؛ بدون سیگنال یا توصیه معامله.

### P6-01 — تقویم جلسات معاملاتی

- **وظیفه واحد:** جلسات/بازارها را به‌عنوان schedule مبتنی بر منطقه زمانی و روزهای کاری تعریف کن.
- **پیش‌نیاز:** P3-03، shared calendar/time engine.
- **محدوده مجاز:** trading-session model + settings; no price feed or market data.
- **معیار پذیرش:** جلسات سفارشی، timezone، روز تعطیل/تعطیل استثنا، DST درست؛ نمایش در timeline بدون تولید سیگنال.
- **تست و شواهد:** Zone transitions; overnight sessions; holiday overlaps; multiple sessions fixtures.
- **سختی هدف:** 4/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P6-02 — چک‌لیست پیش از معامله

- **وظیفه واحد:** فرم قبل معامله برای setup، دلیل ورود، شرط ابطال، ریسک برنامه‌ریزی‌شده و checklist بساز.
- **پیش‌نیاز:** P4-01 Inbox model; P6-01 schedule.
- **محدوده مجاز:** trade journal entity and editable templates; explicit no-advice.
- **معیار پذیرش:** فیلدهای مورد نیاز user configurable؛ incomplete draft محفوظ؛ ثبت نتیجه/تایید برنامه؛ هیچ entry پیشنهاد buy/sell ندهد.
- **تست و شواهد:** Validation fixtures, checklist completion, draft autosave, reload, data privacy tests.
- **سختی هدف:** 4/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P6-03 — ثبت پس از معامله و ضمیمه نمودار

- **وظیفه واحد:** خروجی/نتیجه، دلیل خروج، میزان پایبندی، آموخته‌ها و تصویر نمودار را به همان Trade record وصل کن.
- **پیش‌نیاز:** P6-02 و P4-06 attachments.
- **محدوده مجاز:** post-trade form, attachment refs, shared date/time/calendar links.
- **معیار پذیرش:** قبل/بعد یک رکورد پایدار؛ پیوست کپی محلی؛ سود/زیان با واحد صریح؛ عدم حذف checklist اولیه هنگام تکمیل پس از معامله.
- **تست و شواهد:** Round-trip record+attachments, missing-file restore, Unicode, data integrity.
- **سختی هدف:** 4/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P6-04 — قوانین و انضباط استراتژی

- **وظیفه واحد:** قوانین شخصی و setup-specific checklist را تعریف و تخطی/عدم تکمیل را ثبت کن.
- **پیش‌نیاز:** P6-02 و P6-03.
- **محدوده مجاز:** strategy/template model, rule evaluation descriptive only.
- **معیار پذیرش:** قوانین user-authored؛ عدم توصیه معامله؛ دلیل عدم پایبندی قابل ثبت؛ نسخه قالب هنگام ثبت حفظ شود تا گزارش تاریخی تحریف نشود.
- **تست و شواهد:** Versioned template tests, rule evaluation, historical immutable snapshot, migration.
- **سختی هدف:** 5/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P6-05 — گزارش رفتار و پایبندی معاملاتی

- **وظیفه واحد:** آمار توصیفی و الگوهای رفتاری را از ثبت‌های واقعی بساز؛ از تفسیر مالی/پیش‌بینی خودداری کن.
- **پیش‌نیاز:** P6-03/P6-04؛ P7 report foundation.
- **محدوده مجاز:** aggregations local; explicit definitions of rates and denominators.
- **معیار پذیرش:** نرخ پایبندی، معاملات خارج برنامه، زمان/جلسه و تکرار الگوها تعریف‌شده؛ sample size/unknown displayed؛ هیچ «بهترین زمان خرید» پیشنهاد نشود.
- **تست و شواهد:** Known-result fixtures, denominator/boundary tests, no-trade period, privacy.
- **سختی هدف:** 4/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P6-06 — خروجی و اتصال دفترچه به تقویم مشترک

- **وظیفه واحد:** Trade journal را به Event/Task/Note وصل و export قابل بازیابی فراهم کن.
- **پیش‌نیاز:** P6-01 تا P6-05؛ P8 backup/export.
- **محدوده مجاز:** shared references, CSV/JSON export, no external brokerage sync.
- **معیار پذیرش:** تاریخچه معامله با تاریخ روز و جلسه وصل شود؛ export شامل metadata لازم، schema/version؛ import/restore duplicate-safe.
- **تست و شواهد:** Export/import round-trip, linked references, file cap, backup restore.
- **سختی هدف:** 4/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

**Gate خروج P6:** جلسات معاملاتی قابل تنظیم بر اساس منطقه زمانی؛ ثبت قبل/بعد معامله؛ چک‌لیست و دلیل/ابطال/ریسک؛ پیوست نمودار؛ تحلیل پایبندی و الگوهای رفتاری؛ خروجی/حفاظت اطلاعات.

---

## P7 — شخصی‌سازی، قالب‌ها و گزارش‌ها (5 پرامپت)

**هدف فاز:** ارائه کنترل واقعی ظاهر، پروفایل‌های کاربردی، پیش‌نمایش زنده و گزارش‌های قابل فهم، بدون شکستن دسترسی‌پذیری.

### P7-01 — Design Tokens و تنظیمات ظاهری واقعی

- **وظیفه واحد:** Accent، فونت، اندازه متن، density، اندازه Dock/Popup و شفافیت را از UI کنترل‌پذیر و پایدار کن.
- **پیش‌نیاز:** P2 complete; P1 preference recovery.
- **محدوده مجاز:** settings.js, storage preferences, CSS tokens, native window sizes/effects; no preset/profile logic yet.
- **معیار پذیرش:** هر setting واقعی اعمال شود و پس از restart بماند؛ invalid values safe-default؛ contrast floor و high-contrast fallback؛ per-setting reset.
- **تست و شواهد:** Settings unit and browser live change, reload, invalid values, Windows effects/DPI.
- **سختی هدف:** 5/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P7-02 — قالب‌ها و پروفایل شخصی/کار/معامله

- **وظیفه واحد:** Presetهای آماده و profileهای قابل ذخیره/تعویض برای contextهای مختلف بساز.
- **پیش‌نیاز:** P7-01، P6 trade profile.
- **محدوده مجاز:** profile model, preference snapshot, templates registry.
- **معیار پذیرش:** پروفایل ظاهر/چیدمان را از داده رویدادها جدا نگه دارد؛ switch بدون حذف یا تغییر داده کاربر؛ import/export preset امن.
- **تست و شواهد:** Switch profile round-trip; no data mutation; corrupted profile fallback.
- **سختی هدف:** 4/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P7-03 — پیش‌نمایش زنده و بازنشانی امن

- **وظیفه واحد:** Preview تنظیمات قبل از Apply دائمی و reset scoped بساز.
- **پیش‌نیاز:** P7-01/P7-02.
- **محدوده مجاز:** settings preview state with cancel/apply/restore; no duplicate source-of-truth.
- **معیار پذیرش:** Cancel دقیقاً به مقدار قبلی برگردد؛ Apply persist شود؛ reset appearance با reset all اشتباه نشود؛ confirmation destructive.
- **تست و شواهد:** State rollback tests, app restart, concurrent setting updates and keyboard.
- **سختی هدف:** 3/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P7-04 — دسترس‌پذیری و تجربه RTL/LTR

- **وظیفه واحد:** Audit و اصلاح keyboard, focus, accessible names, contrast, screen reader semantics و reduced motion.
- **پیش‌نیاز:** P2/P3/P4/P5/P7 surfaces موجود.
- **محدوده مجاز:** shared component patterns, DOM semantics, localization.
- **معیار پذیرش:** همه controls نام/label؛ focus منطقی و قابل مشاهده؛ keyboard-only workflow؛ zoom/DPI و RTL/LTR؛ معنا فقط با رنگ منتقل نشود.
- **تست و شواهد:** Automated accessibility scan + manual NVDA/Narrator on Windows; contrast and keyboard checklist.
- **سختی هدف:** 5/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P7-05 — گزارش‌های شخصی و مرور تحلیلی

- **وظیفه واحد:** گزارش روزانه/هفتگی/ماهانه درباره برنامه، کار، تمرکز و معامله را در یک لایه تحلیلی ارائه کن.
- **پیش‌نیاز:** P3-04، P5-06، P6-05.
- **محدوده مجاز:** report selectors and presentation; no predictive or investment recommendation.
- **معیار پذیرش:** هر metric تعریف و بازه/منبع مشخص؛ empty/low sample warnings؛ drill-down به داده منبع؛ گزارش فقط local.
- **تست و شواهد:** Golden aggregate fixtures, timezone week boundaries, data missing/partial, performance.
- **سختی هدف:** 4/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

**Gate خروج P7:** رنگ/فونت/مقیاس/تراکم/شفافیت/Dock و Popup تنظیم‌پذیر؛ Preset و پروفایل شخصی/کار/معامله؛ Preview/Reset قابل بازگشت؛ دسترس‌پذیری RTL/LTR؛ گزارش‌های شخصی و مرور هفتگی/ماهانه.

---

## P8 — امنیت، پشتیبان‌گیری، بهینه‌سازی و انتشار (8 پرامپت)

**هدف فاز:** تکمیل تبادل iCalendar، حفاظت داده، مهاجرت، بازیابی، امنیت، عملکرد، نصب و QA واقعی Windows؛ عبور کنترل‌شده از Preview به Release Candidate.

### P8-01 — سازگاری و round-trip استاندارد iCalendar

- **وظیفه واحد:** سیاست import/export iCalendar را برای RRULE، timezone، all-day، reminders و properties پشتیبانی‌نشده آزمون و تقویت کن.
- **پیش‌نیاز:** P1 event preservation؛ parser/writer فعلی؛ requirementهای WORLD_CLASS_PRODUCT_SPEC.
- **محدوده مجاز:** ics.js, recurrence.js, import preview/report, fixtures؛ schema change ممنوع مگر ADR جدا.
- **معیار پذیرش:** ورودی معتبر در subset اعلام‌شده round-trip شود؛ VTIMEZONE شناخته‌شده درست؛ property ناشناخته silently drop نشود و گزارش شود؛ invalid import سند زنده را تغییر ندهد.
- **تست و شواهد:** Golden .ics fixtures از چند صادرکننده، Persian Unicode/folding/escaping، RRULE/EXDATE/RDATE/RECURRENCE-ID/VALARM، timezone/DST، duplicate UID و malformed input.
- **سختی هدف:** 5/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P8-02 — نسخه‌بندی مدل داده و Migration حوزه‌های جدید

- **وظیفه واحد:** پس از تثبیت مدل Inbox/Tasks/Attachments/Trade، طرح schema نسخه بعدی و migration idempotent را اجرا کن.
- **پیش‌نیاز:** P4/P5/P6 مدل‌های approved؛ P1 integrity.
- **محدوده مجاز:** schema docs, upgradeData, C# validation, migration runner, fixtures.
- **معیار پذیرش:** نسخه جدید فقط با ADR و backup مستقل؛ migration transaction/idempotent؛ unknown data/unsupported RRULE بی‌صدا حذف نشود؛ rollback source untouched.
- **تست و شواهد:** v3→new fixtures; repeated migration; partial/corrupt; interrupted migration; backup hash.
- **سختی هدف:** 5/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P8-03 — Backup زمان‌بندی‌شده، retention و سلامت نسخه

- **وظیفه واحد:** پشتیبان خودکار زمان‌بندی‌شده، retention policy، health checks و بازیابی تمرینی بساز.
- **پیش‌نیاز:** P1 persistence, P8-02 schema.
- **محدوده مجاز:** DataFileStore/backup scheduler/UI; no deletion until validated.
- **معیار پذیرش:** backup بعد از نوشتن کامل verify hash؛ retention با حداقل N نسخه/سن مشخص؛ آخرین backup و health visible؛ restore قبلش safety backup.
- **تست و شواهد:** Disk full/permission/read-only/corrupt backup/large data/restore rehearsal/Windows startup schedule.
- **سختی هدف:** 5/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P8-04 — ممیزی حریم خصوصی، Threat Model و Log

- **وظیفه واحد:** سطح حمله Host/WebView2/import/attachments/logging را بازبینی کن و اصلاحات محدود را با شواهد انجام بده.
- **پیش‌نیاز:** قابلیت‌های P1-P7 و P8-01 تا P8-03.
- **محدوده مجاز:** bridge allowlist/origin, CSP, file path, safe DOM, logs, permissions, local data.
- **معیار پذیرش:** no user-content logs; no network egress; malicious JSON/ICS/attachment blocked; permissions/navigation/download guarded; documented threat model.
- **تست و شواهد:** Negative/security tests, static scan, inspect log outputs, Windows WebView policy tests.
- **سختی هدف:** 5/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P8-05 — رمزگذاری اختیاری داده/پشتیبان

- **وظیفه واحد:** امکان‌سنجی و در صورت داشتن key lifecycle امن، رمزگذاری اختیاری at-rest برای backup یا داده را طراحی/پیاده کن.
- **پیش‌نیاز:** P8-02/P8-03/P8-04؛ تهدیدها و key lifecycle قبل از code مشخص شده باشند.
- **محدوده مجاز:** ADR on key management, Windows DPAPI or approved key storage; password recovery policy.
- **معیار پذیرش:** بدون کلید گمشده غیرقابل‌بازیابی کاربر را در خطر نگذار؛ passphrase/key recovery explained؛ plaintext export user-controlled؛ feature optional.
- **تست و شواهد:** Key rotation, wrong password, lost key recovery, backup copy to another user/machine, corruption tests.
- **سختی هدف:** 5/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P8-06 — پروفایل عملکرد و بهینه‌سازی هدفمند

- **وظیفه واحد:** از اعداد واقعی baseline بگیر و گلوگاه render/index/storage را بدون تغییر رفتار کاربر بهینه کن.
- **پیش‌نیاز:** P1-P7 features present; instrumentation safe and local.
- **محدوده مجاز:** app.js render gating, selectors/cache, large dataset fixtures, storage hot path.
- **معیار پذیرش:** فقط سطح فعال رندر شود؛ اندازه‌گیری CPU/RAM/startup/open Popup/search/save؛ هر optimization با before/after number و no-regression.
- **تست و شواهد:** 500/5k/50k event benchmark as relevant; 5MB doc; cold/warm; browser+Windows WPF profile.
- **سختی هدف:** 5/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P8-07 — Installer ارتقا، Repair و Rollback

- **وظیفه واحد:** چرخه نصب/ارتقا/repair/uninstall را به‌صورت transaction امن پیاده کن؛ داده کاربر و backup خارج از پوشه نصب بماند.
- **پیش‌نیاز:** P8-01/P8-02؛ Windows CI build.
- **محدوده مجاز:** installer/ShavinCalendar.nsi or selected installer tech; safe process shutdown; staged version; rollback.
- **معیار پذیرش:** upgrade خراب نسخه قبلی را حفظ کند؛ repair قابل اجرا؛ uninstall پیش‌فرض data-preserving؛ no desktop shortcut؛ non-English path and standard user.
- **تست و شواهد:** Windows clean VM fresh/upgrade/repair/rollback/uninstall/reinstall, WebView2 missing/present, silent and logs.
- **سختی هدف:** 5/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

### P8-08 — QA نهایی Windows و بسته انتشار

- **وظیفه واحد:** تمام Release Gateها را اجرا و evidence package و وضعیت واقعی Preview/RC/Stable را صادر کن.
- **پیش‌نیاز:** P1-P7 و P8-01 تا P8-07.
- **محدوده مجاز:** CI workflow, Windows validation checklist, release manifest, checksums, docs, screenshots.
- **معیار پذیرش:** تمام P0/P1 صفر؛ WPF/WebView2 واقعی، DPI/multi monitor, reminders, installer tested؛ hashes from actual artifacts؛ signing label truthful؛ limitations explicit.
- **تست و شواهد:** Full test matrix, Windows 10/11 versions claimed, fresh standard user profile, accessibility, backup/restore, performance and artifact verification.
- **سختی هدف:** 5/10
- **ممنوع:** تغییر خارج از scope، بازنویسی وسیع، حذف یا تغییر داده واقعی بدون backup/مهاجرت، تغییر `docs/history/` یا `handoff/`، Commit/Push، شروع پرامپت بعدی.

**Gate خروج P8:** هر تغییر مدل داده migration و recovery آزموده داشته باشد؛ Backup زمان‌بندی/retention/health و restore drill؛ رمزگذاری اختیاری فقط با طراحی کلید امن؛ threat/privacy review؛ performance profile و بودجه؛ installer upgrade/repair/rollback؛ تست نهایی Windows و manifest/checksum/signing status.

---

## شرط شکستن پرامپت

اگر قبل از اجرا روشن شد وظیفه بیش از یک responsibility مستقل دارد، بیش از یک لایه معماری را هم‌زمان بازنویسی می‌کند، یا در محیط اجرا سختی بیش از ۵/۱۰ دارد، آن را پیش از کدنویسی به subtaskهای کوچک‌تر تفکیک کنید و تعداد/وابستگی‌ها را در ماتریس به‌روز کنید. هیچ‌گاه برای حفظ عدد ۵۰، یک task مرکب را به زور اجرا نکنید.

## ترتیب پیشنهادی برای اجرا در فاز ۱

1. `P1-01` — ادغام/تست handshake؛
2. `P1-02` — انتقال اصلاحات حجم/Import/Export؛
3. `P1-03` — انتقال اصلاحات event edit؛
4. `P1-04` — Flush امن خروج؛
5. `P1-05` — preferences recovery؛
6. اجرای Gate خروج P1 و دریافت تأیید کاربر.

سه مورد اول بازنویسی مجدد از صفر نیستند؛ patchهای گزارش‌شده کاربر باید با سورس واقعی تطبیق، منتقل و مجدداً تست شوند.
