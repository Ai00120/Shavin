# ممیزی جامع به‌روزشده Shavin Calendar 4.0

**نسخه گزارش:** 2.0 — به‌روزرسانی ممیزی جامع  
**تاریخ بررسی:** 2026-12-15  
**مخزن:** `Ai00120/Shavin` (Public)  
**نسخه محصول مستندشده:** `4.0.0-preview.1`  
**مرجع اصلی:** Remote `main` در commit `2f42a97f5b1e5aedf5a1815665b55287c78787cf`  
**شاخه اصلاحات بررسی‌شده:** `fix/audit-p0-bridge-shutdown`  
**آخرین commit شاخه اصلاحات هنگام بررسی:** `0a3398efef1df4a178d7f3815ddda0215a15512f`  
**PR مرتبط:** [#2 — اصلاح یافته‌های بحرانی Bridge و Persistence](https://github.com/Ai00120/Shavin/pull/2)  
**نوع بررسی:** ممیزی ایستا و مستندمحور، همراه با بازبینی تغییرات PR؛ بدون اجرای مستقل روی Windows واقعی و بدون Penetration Test.

---

## 1. خلاصه مدیریتی

این نسخه، ادامه و به‌روزرسانی گزارش ممیزی جامع قبلی است. شناسه‌های یافته‌های قبلی (RP-01 تا RP-10، SEC و REL) حفظ شده‌اند تا پیگیری اصلاحات و ارتباط با PRها قابل ردیابی بماند.

### نتیجه در یک نگاه

- PR شماره 2 بخشی از اصلاحات RP-01 و RP-02 و RP-04 را روی یک شاخه مستقل پیاده‌سازی کرده است؛ این تغییرات هنوز وارد `main` نشده‌اند.
- RP-01 در سطح کد تا حد زیادی اصلاح شده است: میزبان اکنون callback canonical را فراخوانی می‌کند و Promise دریافت داده اولیه timeout دارد. آزمون واقعی WebView2 هنوز لازم است.
- RP-02 در وضعیت فعلی PR هنوز کامل نیست: پیام `shutdownComplete` در switch میزبان اضافه شده، اما در allowlist کلاس `BridgeMessageValidator` قرار نگرفته است. بنابراین پیام پیش از رسیدن به switch رد می‌شود و ACK خاموش‌شدن به میزبان نمی‌رسد. این یک مانع P0 برای ادعای تکمیل RP-02 است.
- RP-04 بهبود یافته، اما تضمین کامل تراکنش تا مرحله ذخیره پایدار هنوز اثبات نشده است. تابع merge داده را در حافظه commit می‌کند و ذخیره‌سازی بعدی به‌صورت جداگانه زمان‌بندی می‌شود؛ شکست write لزوماً state حافظه را rollback نمی‌کند.
- RP-03 و RP-05 همچنان از مهم‌ترین ریسک‌های یکپارچگی داده هستند.
- محدودیت‌های یادآور، داده تعطیلات، iCalendar، امضای کد، مجوز پروژه، نصب/ارتقا و آزمون امنیتی مستقل همچنان باز هستند یا فقط مستند شده‌اند.
- اجرای GitHub Actions شماره 5 برای PR #2 انجام شده و شکست خورده است: Build و .NET tests موفق بوده‌اند، اما JavaScript tests با 69 pass و 1 fail متوقف شده‌اند. تست جدید transactional merge در خط 132 فایل `tests-js/storage.test.js` به‌دلیل `Missing expected exception` شکست خورده است. مراحل بعدی workflow اجرا نشده‌اند.
- مخزن همچنان در وضعیت Developer Preview است؛ مستندات خود پروژه unsigned بودن بسته و اجرا نشدن مستقل Windows Runtime و Installer را اعلام می‌کنند.

**حکم ممیزی:** برای ادامه توسعه و Preview مناسب؛ برای Stable Release هنوز توصیه نمی‌شود. ابتدا باید مانع RP-02 در PR رفع، RP-03 و RP-05 رسیدگی و آزمون‌های Windows/WebView2 و ذخیره‌سازی واقعی اجرا شوند.

## 2. دامنه و روش بررسی

### 2.1 منابع بررسی‌شده

- ساختار Remote repository و شاخه‌های قابل مشاهده.
- فایل‌های میزبان WPF و WebView2، به‌ویژه `MainWindow.xaml.cs`.
- Bridge جاوااسکریپت و اعتبارسنجی پیام‌های Native.
- Event Editor، مدل داده، recurrence، reminder، storage و iCalendar.
- داده‌ها و مستندات تعطیلات.
- تست‌های JavaScript و .NET، گزارش تست و evidence logs.
- GitHub Actions، NSIS installer، release manifest، signing و مستندات مجوز.
- diff و فایل‌های تغییر‌یافته در PR شماره 2.

### 2.2 محدودیت‌ها

1. بررسی پایه Remote `main` در commit ذکرشده است؛ تغییرات محلی خارج از GitHub قابل مشاهده نیستند.
2. شاخه PR به‌صورت جداگانه بررسی شده و نباید وضعیت آن با `main` یکی فرض شود.
3. کد و evidence logs بررسی شدند؛ علاوه بر آن، خروجی واقعی GitHub Actions برای PR #2 و وضعیت job/stepها بررسی شد.
4. اجرای workflow مربوط به PR #2 در run شماره 5 شکست خورده است؛ اجرای workflow مربوط به PR #3 هنگام آخرین بررسی هنوز در حال اجرا بود.
5. اجرای تعاملی WPF/WebView2 روی Windows واقعی، آزمون نصب/ارتقا/Repair/Uninstall و آزمون Penetration انجام نشد.
6. این گزارش ممیزی ایستا است و جایگزین ممیزی امنیتی مستقل یا آزمون میدانی نیست.

### 2.3 وضعیت شاخه‌ها و PR

| مورد | وضعیت مشاهده‌شده |
|---|---|
| `main` | commit مبنای گزارش: `2f42a97f...` |
| `fix/audit-p0-bridge-shutdown` | دو commit جلوتر از main هنگام بررسی؛ شامل تغییرات PR #2 |
| `docs/master-roadmap-2026-12-14` | شاخه مستندات نقشه راه موجود است؛ محتوای آن در main ادغام نشده است |
| `import/shavin-calendar-4.0-full` | شاخه واردسازی اولیه موجود است |
| PR #2 | باز، Draft؛ mergeable از نظر تداخل Git؛ آخرین workflow شکست‌خورده |
| GitHub Releases | در endpoint بررسی‌شده release منتشرشده‌ای برنگشت |

> mergeable بودن PR صرفاً وضعیت تعارض شاخه‌ها را توصیف می‌کند و به معنی موفقیت تست‌ها یا تأیید فنی نیست.

## 3. وضعیت به‌روزرسانی یافته‌های قبلی

| شناسه | شدت | وضعیت در شاخه PR #2 | ارزیابی به‌روز |
|---|---:|---|---|
| RP-01 — Host/UI initial handshake | P0 | اصلاح کد در PR | قرارداد callback همسان شده و timeout اضافه شده؛ Integration واقعی لازم است |
| RP-02 — Flush هنگام خروج | P0 | ناقص / مانع جدید | ACK خروج به‌دلیل نبود action در allowlist رد می‌شود |
| RP-03 — حفظ Event metadata | P1 | باز | فرم هنوز مدل را بازسازی می‌کند و فقط یک reminder را نگه می‌دارد |
| RP-04 — Transactional import/merge | P1 | بهبود ناقص در PR | candidate و validation اضافه شده؛ atomicity تا durable write و rollback هنوز برقرار/اثبات نشده |
| RP-05 — Native data validation | P1 | باز | اعتبارسنجی C# همچنان عمدتاً سطح بالا است |
| RP-06 — رندر Viewهای غیرفعال | P2 | نیازمند اندازه‌گیری | refresh هر سه renderer را فراخوانی می‌کند؛ guardهای render وجود دارند؛ افت عملکرد قطعی اثبات نشده |
| RP-07 — Dock UX/configuration | P2 | باز | نیازمندی‌های hover/snap/resize/state machine کامل اثبات نشده‌اند |
| RP-08 — یادآور هنگام بسته بودن برنامه | P1 | باز، محدودیت مستند | زمان‌بندی با interval داخل فرآیند انجام می‌شود |
| RP-09 — پوشش و مجوز تعطیلات | P2 | باز، محدودیت مستند | پوشش ایران ۱۴۰۳ تا ۱۴۰۵ و مجوز بازتوزیع نامشخص است |
| RP-10 — iCalendar interoperability | P2 | محدودیت مستند | زیرمجموعه پشتیبانی به‌صراحت مستند شده؛ round-trip با محصولات خارجی نیازمند آزمون است |

---

## 4. یافته‌های تفصیلی

## RP-01 — P0: قرارداد اولیه Host/UI

**وضعیت:** اصلاح کد در شاخه PR؛ تأیید عملیاتی باز.

در commit مبنای قبلی، میزبان `window.receiveData` را صدا می‌زد، در حالی که Bridge تابع `window.ShavinHost.receiveData` را ارائه می‌کرد.

در شاخه PR #2، فراخوانی میزبان به `window.ShavinHost.receiveData(...)` تغییر کرده و Promise داده اولیه پس از ۱۵ ثانیه reject می‌شود. در `main.js` نیز خطای `app.init()` به پیام قابل مشاهده در صفحه تبدیل می‌شود.

**نتیجه:** ناسازگاری نام callback در diff اصلاح شده است. با این حال، موفقیت اجرای WebView2 واقعی، ترتیب Navigation/Ready و تعیین تکلیف Promise در سناریوهای خطا هنوز با تست Native/WebView2 واقعی اثبات نشده است.

**معیار بستن:** تست Integration باید از پیام `ready` میزبان تا دریافت داده اولیه و resolve شدن Promise را در WebView2 واقعی پوشش دهد؛ مسیر timeout و خطای navigation نیز باید تست شود.

## RP-02 — P0: Flush ذخیره‌سازی هنگام خروج

**وضعیت:** ناقص؛ مانع P0 شناسایی‌شده در بازبینی PR.

PR #2 پروتکل prepare/flush/ack را اضافه کرده است: میزبان `prepareForShutdown()` را فراخوانی می‌کند، رابط debounce یادداشت و ذخیره را flush/cancel می‌کند، ذخیره را await می‌کند و نتیجه را با `shutdownComplete` بازمی‌گرداند. میزبان نیز حداکثر ۸ ثانیه منتظر می‌ماند و در صورت شکست/timeout از کاربر تأیید می‌گیرد.

**مانع قطعی در کد فعلی شاخه PR:**

- `MainWindow.xaml.cs` برای `shutdownComplete` یک case دارد.
- اما `BridgeMessageValidator.AllowedActions` فقط actionهای فهرست‌شده را می‌پذیرد و `shutdownComplete` در آن وجود ندارد.
- اعتبارسنجی قبل از switch اجرا می‌شود؛ بنابراین پیام ACK پیش از رسیدن به case مربوطه رد می‌شود.
- در نتیجه، میزبان ACK را دریافت نمی‌کند و مسیر shutdown به timeout و هشدار ذخیره‌سازی می‌رسد.

**اقدام الزامی:**

1. افزودن `shutdownComplete` به allowlist با تست اختصاصی.
2. تست میزبان برای پذیرش پیام معتبر و رد پیام غیرمجاز.
3. تست خروج پس از تغییر فوری، خطای ذخیره، timeout و لغو خروج.
4. اطمینان از اینکه تمام مسیرهای خروج برنامه از همین پروتکل عبور می‌کنند.

تا انجام موارد بالا RP-02 بسته نیست.

## RP-03 — P1: از دست رفتن metadata هنگام ویرایش رویداد

**وضعیت:** باز؛ در PR #2 اصلاح نشده است.

بازبینی فعلی `dialogs.js` همچنان این رفتارها را نشان می‌دهد:

- مدت اولیه با `Math.round(durationMinutes / 60)` به ساعت گرد می‌شود؛ مدت ۴۵ دقیقه می‌تواند به ۶۰ دقیقه تبدیل شود.
- فقط `source.reminders[0]` به فرم وارد می‌شود و ذخیره فرم reminderها را به صفر یا یک مورد تبدیل می‌کند.
- recurrence هنگام ذخیره از فرم بازسازی می‌شود؛ `byMonth`، `byMonthDay` و `wkst` می‌توانند با مقدارهای پیش‌فرض جایگزین شوند.
- در مسیر فرم، BYDAY به weekdayهای انتخابی ساده تبدیل می‌شود و ordinalهای BYDAY حفظ نمی‌شوند.

**اقدام:** به‌جای بازسازی کل مدل، فقط فیلدهای تغییرکرده patch شوند؛ reminderها و RRULE اصلی حفظ شوند؛ duration بر حسب دقیقه و با دقت کامل نگهداری شود.

**معیار پذیرش:** round-trip رویدادی با مدت ۴۵ دقیقه، چند reminder، recurrence پیشرفته و ordinalهای مثبت/منفی BYDAY بدون تغییر ناخواسته.

## RP-04 — P1: Transactional Import/Merge

**وضعیت:** بهبود کد در PR؛ معیار تراکنش کامل هنوز برآورده نشده است.

در شاخه PR، `mergeEvents` روی candidate کپی‌شده کار می‌کند، candidate را validate می‌کند و پس از موفقیت آن را روی target اعمال می‌کند. یک regression test برای شکست در میانه merge اضافه شده است.

**محدودیت باقی‌مانده:**

- commit candidate به target در حافظه پیش از ذخیره پایدار انجام می‌شود.
- caller پس از merge، `scheduleSave()` را اجرا می‌کند؛ write به‌صورت جداگانه و debounce‌شده انجام می‌شود.
- اگر ذخیره Native یا فایل شکست بخورد، state حافظه قبلاً جایگزین شده است و در مسیر مشاهده‌شده rollback تراکنشی به state قبلی تضمین نشده است.
- تست افزوده‌شده شکست در normalization/merge را پوشش می‌دهد، نه fault injection برای write failure.
- برای تکمیل تراکنش، لازم است candidate تا موفقیت durable write جدا بماند و سپس state جاری publish شود؛ یا در صورت شکست write rollback صریح انجام شود.

**اقدام:** جداسازی prepare/validate/persist/commit، تزریق خطای write در تست، و اثبات عدم تغییر state و فایل اصلی در شکست ذخیره.

## RP-05 — P1: Native DataShapeValidator کم‌عمق

**وضعیت:** باز.

در `DataShapeValidator.cs` موارد زیر بررسی می‌شوند: root object، نوع schemaVersion، notes object، events object/array، preferences/prefs object و tasks array. عمق فیلدهای Event، Task، Reminder، recurrence، تاریخ، زمان و timezone در این کلاس enforce نمی‌شود.

وجود `BridgeMessageValidator` با origin check، allowlist، سقف اندازه پیام و محدودیت عمق JSON کنترل مثبت است؛ اما envelope validation جایگزین schema validation محتوای تقویم نیست.

**اقدام:** schema نسخه‌دار برای تمام موجودیت‌ها، محدودیت طول و range، تاریخ/زمان/timezone، reminder و recurrence؛ خطاهای دارای JSON path؛ تست ورودی ناقص، malformed و ناسازگار.

## RP-06 — P2: رندر Viewهای غیرفعال

**وضعیت:** نیازمند profiling؛ افت عملکرد قطعی اثبات نشده است.

تابع `refresh()` هر سه `renderDock()`، `renderPopup()` و `renderFull()` را فراخوانی می‌کند. مسیر `render()` برای Viewهای غیرفعال guard دارد، بنابراین صرف فراخوانی متدها اثبات‌کننده render کامل یا افت محسوس نیست.

**اقدام:** شمارش فراخوانی و اندازه‌گیری زمان render در حجم داده واقعی، حداقل ۵۰۰۰ رویداد و تغییر مکرر ماه؛ سپس تصمیم درباره render فقط View فعال.

## RP-07 — P2: شکاف‌های Dock UX

**وضعیت:** باز.

مستندات و کد بررسی‌شده وجود Dock و تغییر mode را نشان می‌دهند؛ اما پیاده‌سازی کامل و قابل تنظیم hover delay، snap to edge، resize، مدیریت focus/drag و State Machine مستقل اثبات نشد.

**اقدام:** طراحی State Machine و تنظیمات پایدار کاربر؛ تست DPI، چند مانیتور و تعامل click/hover/focus/drag.

## RP-08 — P1: یادآورها هنگام بسته بودن برنامه

**وضعیت:** باز؛ محدودیت در manifest و مستندات محصول نیز اعلام شده است.

در `app.js` بررسی reminder با `setTimeout` اولیه و `setInterval(check, 60000)` اجرا می‌شود. این زمان‌بندی وابسته به زنده بودن فرآیند برنامه است؛ پس از خروج، Restart یا Sleep تحویل قابل اتکا تضمین نشده است.

**اقدام:** یا محدودیت محصول به‌وضوح در UI و راهنمای کاربر نمایش داده شود، یا scheduler بومی Windows با شناسه پایدار و stateهای scheduled/delivered/snoozed/dismissed طراحی و تست شود.

## RP-09 — P2: داده تعطیلات و مجوز

**وضعیت:** باز؛ محدودیت‌ها مستند هستند.

مستندات dataset ایران را تلفیقی غیررسمی با پوشش ۱۴۰۳ تا ۱۴۰۵ و مجوز بازتوزیع تأییدنشده معرفی می‌کنند. مناسبت‌های بین‌المللی UN نیز تعطیل رسمی کشورها محسوب نمی‌شوند. پوشش کامل تعطیلات رسمی Netherlands و US همراه برنامه مستند نشده است.

**اقدام:** منبع و مجوز هر dataset، چرخه به‌روزرسانی سالانه، برچسب تقریبی برای تاریخ قمری، پوشش کشورها و تست مرز سال/timezone.

## RP-10 — P2: سازگاری iCalendar

**وضعیت:** محدودیت به‌صورت شفاف مستند شده؛ آزمون interoperability کامل باز است.

سند `ICALENDAR_COMPATIBILITY_FA.md` زیرمجموعه پشتیبانی را مشخص می‌کند. محدودیت‌های مهم شامل عدم بازخوانی کامل VTIMEZONE سفارشی خارج از IANA، عدم نگهداری ATTENDEE/ORGANIZER و پشتیبانی محدود VALARM به DISPLAY است. RRULEهای پیشرفته و تعامل با Outlook/Google Calendar باید با فایل‌های واقعی آزموده شوند.

**اقدام:** ماتریس پشتیبانی RFC 5545، گزارش هشدار برای propertyهای unsupported و مجموعه تست round-trip با چند تولیدکننده مستقل.

---

## 5. یافته‌های امنیتی

| شناسه | شدت/ریسک | وضعیت مشاهده‌شده | اقدام |
|---|---|---|---|
| SEC-01 — رمزنگاری داده در حالت سکون | متوسط تا بالا، وابسته به مدل تهدید | داده و backup محلی رمزنگاری نمی‌شوند؛ مستندات صریحاً اعلام کرده‌اند | تصمیم محصول درباره DPAPI/BitLocker و حفاظت backup |
| SEC-02 — آزمون امنیتی مستقل | شکاف اطمینان | گزارش Penetration Test مستقل موجود نیست | Threat Model و آزمون مستقل Bridge، Import، فایل و IPC |
| SEC-03 — Authenticode | ریسک اعتماد/انتشار | Installer و manifest unsigned هستند | امضا، timestamp و verify در Release pipeline |
| SEC-04 — مجوز کد اصلی | ریسک حقوقی | فایل LICENSE در ریشه دیده نشد؛ اعلان ثالث به «MIT برای بخش‌های open source» اشاره می‌کند اما دامنه دقیق مجوز کد اصلی روشن نیست | انتخاب مجوز توسط مالک و افزودن LICENSE روشن |
| SEC-05 — GitHub Actions pinning | ریسک زنجیره تأمین | workflow از tagهایی مانند `actions/checkout@v4` و `actions/setup-dotnet@v4` استفاده می‌کند | pin کردن Actionهای ثالث به full commit SHA و به‌روزرسانی کنترل‌شده |
| SEC-06 — Native validation | هم‌پوشان با RP-05 | validation محتوای سند در C# سطح بالا است | تکمیل schema validation در مرز Native |

کنترل‌های مثبت: بررسی origin در میزبان، allowlist اکشن‌ها، محدودیت اندازه پیام، CSP، محدودیت navigation/permission/download، استفاده از textContent، ذخیره محلی و log sanitizer. این کنترل‌ها ریسک را کاهش می‌دهند اما جایگزین آزمون امنیتی مستقل نیستند.

## 6. Build، Installer و Release

### شواهد مثبت

- Workflow ویندوزی وجود دارد و مراحل build، تست .NET، تست JavaScript، Browser integration، publish و ساخت NSIS installer را تعریف می‌کند.
- manifest ماشین‌خوان و SHA256 artifactها وجود دارند.
- Installer از نوع per-user طراحی شده و به‌طور معمول elevation نمی‌خواهد.
- داده کاربر در Uninstall به‌صورت پیش‌فرض حفظ می‌شود.

### شکاف‌ها

- `docs/RELEASE_MANIFEST.json` وضعیت `developer-preview-unsigned` و `signed: false` را ثبت می‌کند.
- manifest اعلام می‌کند Windows Runtime و Windows Installer در محیط سازنده اجرا نشده‌اند.
- README_FA.md می‌گوید Repair/Rollback خودکار وجود ندارد و اجرای مجدد Setup صرفاً repair دستی است.
- در بررسی endpoint Releases، release منتشرشده‌ای برنگشت.
- manifest به commit/artifact release جاری متصل و از طریق release رسمی منتشر نشده است.
- workflow فعلی Actionها را به tag متصل می‌کند، نه SHA immutable.
- اجرای تعاملی runtime روی runner به‌صورت دستی/غیرفعال توصیف شده است.

**معیار انتشار:** نصب تمیز، ارتقا، شکست عمدی upgrade، repair، rollback، uninstall با حفظ داده، WebView2 نبود/وجود، Authenticode و manifest متصل به commit/artifact باید روی Windows واقعی آزموده شوند.

## 7. وضعیت تست و QA

### شواهد ثبت‌شده در repository

**وضعیت تازه CI برای PR #2:** GitHub Actions run شماره `49527640975` (run #5) با نتیجه `failure` پایان یافته است. مرحله Build موفق و مرحله .NET tests موفق بوده‌اند. مرحله JavaScript tests با 70 تست، 69 موفق و 1 ناموفق شکست خورده است. تست ناموفق `merge is transactional when a later incoming event fails normalization` در `tests-js/storage.test.js:132` است و خطای آن `AssertionError: Missing expected exception` است. به همین دلیل مراحل نصب وابستگی‌های JS، Browser integration، publish و ساخت Installer اجرا نشده‌اند. این شکست نشان می‌دهد regression test افزوده‌شده با ورودی فعلی exception مورد انتظار را تولید نمی‌کند؛ علت دقیق باید در تست و fixture اصلاح شود، نه اینکه نتیجه CI نادیده گرفته شود.

در زمان بررسی تکمیلی، workflow مربوط به PR #3 با run شماره `49529617672` هنوز در حال اجرا بود؛ نتیجه نهایی آن در این نسخه از گزارش ادعا نمی‌شود.

- `docs/evidence/js-tests.log`: خروجی خام شامل 69 تست، 69 pass و صفر fail.
- `docs/TEST_REPORT_FA.md`: جدول خلاصه 69/69 را ذکر می‌کند، اما یک transcript پایین‌تر از همان سند عدد 68 tests و 68 pass نشان می‌دهد.
- این اختلاف در مستندات باید با خروجی تازه runner رفع شود؛ فایل evidence فعلی نیز متعلق به build/commit قدیمی است و اجرای PR #2 را اثبات نمی‌کند.
- گزارش .NET تعداد 23/23 را ذکر می‌کند؛ این عدد نیز باید با اجرای CI مربوط به head فعلی تأیید شود.
- evidence مربوط به browser integration و host bridge، اجرای Mock/Chromium را توصیف می‌کند و جای WebView2 واقعی را نمی‌گیرد.
- برای PR #2 یک workflow اجرا شده و شکست خورده است؛ جزئیات failure در بالا ثبت شده است.

### تست‌های الزامی پیش از بستن PR #2

1. اجرای کامل JavaScript unit tests.
2. اجرای کامل .NET tests.
3. اجرای Browser integration و host bridge tests.
4. افزودن تست validator برای `shutdownComplete` و مسیر ACK.
5. تست flush با ذخیره موفق، شکست write، timeout و cancel.
6. تست import با خطای validation و خطای durable write.
7. تست Windows واقعی برای WebView2 و خروج برنامه.

## 8. معماری و کیفیت محصول

### نقاط قوت

- جداسازی نسبی Core از UI.
- میزبان WPF/WebView2 با Bridge مشخص.
- داده محلی و عدم نیاز عملکرد اصلی به حساب ابری.
- backup و مسیرهای atomic file save در لایه ذخیره‌سازی.
- موتور تقویم، timezone، recurrence و تست‌های واحد نسبتاً گسترده.
- مستندات فارسی، راهنمای نصب، محدودیت‌ها، schema، تست و release manifest.

### ریسک‌های اصلی معماری

- پروتکل Bridge نیازمند قرارداد واحد و تست‌شده در هر دو سمت است.
- چرخه عمر shutdown باید به durable persistence متصل باشد.
- Event Editor باید patch-based باشد تا metadata از بین نرود.
- Import transaction باید تا مرحله write پایدار ادامه یابد.
- Native validator باید schema کامل داده را enforce کند.
- Reminder فعلی scheduler مستقل از فرآیند نیست.
- پشتیبانی iCalendar زیرمجموعه است و باید همین‌طور معرفی شود.

## 9. اولویت‌بندی اصلاحات

### مرحله 0 — موانع P0

1. افزودن `shutdownComplete` به `BridgeMessageValidator.AllowedActions`.
2. تست پذیرش/رد پیام و اثبات دریافت ACK.
3. تست واقعی shutdown flush در Windows/WebView2.
4. اجرای CI کامل PR #2.
5. تأیید مسیر خطای ذخیره و امکان لغو خروج.

### مرحله 1 — یکپارچگی داده P1

1. اصلاح Event Editor با patch حداقلی.
2. حفظ مدت دقیق، چند reminder و RRULE/BYDAY ordinal.
3. تکمیل transactional import تا durable write و rollback.
4. fault injection برای parse/validation/merge/write.
5. schema validation عمیق در Native.
6. تصمیم روشن درباره reminder در زمان بسته بودن برنامه.

### مرحله 2 — UX و Dock

1. Dock State Machine.
2. hover delay، snap، resize و focus/drag.
3. تنظیمات پایدار و خوانایی DPI.
4. تست چند مانیتور.

### مرحله 3 — عملکرد و سازگاری

1. Profiling render و refresh.
2. سناریوی ۵۰۰۰ رویداد.
3. timezone/DST و مرز سال.
4. تست ICS واقعی با Outlook و Google Calendar.
5. به‌روزرسانی و تعیین مجوز Holiday datasets.

### مرحله 4 — امنیت و انتشار

1. مجوز صریح پروژه و Third-Party Notices.
2. Threat Model و ارزیابی امنیتی مستقل.
3. تصمیم درباره رمزنگاری داده و backup.
4. Pin کردن GitHub Actions به SHA کامل.
5. Authenticode و timestamping.
6. تست واقعی Installer و lifecycle.
7. Release رسمی با provenance و manifest معتبر.

## 10. معیارهای پذیرش Stable Release

- [ ] Host/UI handshake در WebView2 واقعی موفق و دارای timeout/error handling است.
- [ ] ACK خروج توسط Native validator پذیرفته می‌شود.
- [ ] خروج سریع پس از ویرایش آخرین تغییر را از دست نمی‌دهد.
- [ ] شکست ذخیره‌سازی به rollback یا تصمیم صریح کاربر منجر می‌شود.
- [ ] ویرایش رویداد metadata نامرتبط را تغییر نمی‌دهد.
- [ ] duration دقیق، چند reminder و recurrence پیشرفته round-trip می‌شوند.
- [ ] Import تا durable write transactional است.
- [ ] Native schema validation برای Event/Task/Reminder/Recurrence عمیق است.
- [ ] رفتار reminder هنگام بسته بودن برنامه روشن یا با scheduler حل شده است.
- [ ] Holiday coverage و مجوز منابع روشن است.
- [ ] ماتریس iCalendar منتشر و آزموده شده است.
- [ ] Windows/WebView2 integration و آزمون نصب/ارتقا/Repair/Uninstall موفق است.
- [ ] Authenticode معتبر است.
- [ ] مجوز کد اصلی روشن است.
- [ ] Actions به SHA کامل pin شده‌اند.
- [ ] Release manifest به commit و artifact دقیق متصل است.
- [ ] گزارش تست از خروجی تازه runner تولید شده و تناقض عددی ندارد.

## 11. جمع‌بندی نهایی

نسخه قبلی ممیزی به‌درستی دو نقص P0 را به‌عنوان مانع انتشار پایدار مشخص کرده بود. PR شماره 2 گام مهمی در اصلاح قرارداد اولیه Bridge و طراحی flush هنگام خروج است؛ اما بازبینی دقیق PR یک نقص جدید در همان مسیر نشان می‌دهد: action مربوط به ACK در allowlist قرار نگرفته است. بنابراین RP-02 هنوز بسته نیست.

همچنین Import/Merge از نظر جلوگیری از mutation میانه عملیات بهتر شده، اما تا زمانی که ذخیره پایدار و rollback نیز بخشی از تراکنش نباشند، نباید آن را atomic end-to-end دانست.

**حکم نهایی:** Shavin Calendar 4.0.0-preview.1 برای Preview و توسعه مناسب است؛ برای Stable Release هنوز شواهد کافی وجود ندارد. اولویت فوری، رفع blocker مربوط به `shutdownComplete` در PR #2 و سپس اجرای تست‌های واقعی است.

---

## 12. پیوندها و مراجع

- [Remote main — baseline commit](https://github.com/Ai00120/Shavin/tree/2f42a97f5b1e5aedf5a1815665b55287c78787cf)
- [PR #2 — اصلاحات P0/P1](https://github.com/Ai00120/Shavin/pull/2)
- [BridgeMessageValidator.cs](https://github.com/Ai00120/Shavin/blob/main/src/ShavinCalendar.Core/BridgeMessageValidator.cs)
- [MainWindow.xaml.cs](https://github.com/Ai00120/Shavin/blob/main/src/ShavinCalendar.App/MainWindow.xaml.cs)
- [bridge.js](https://github.com/Ai00120/Shavin/blob/main/src/ShavinCalendar.App/Web/js/ui/bridge.js)
- [dialogs.js](https://github.com/Ai00120/Shavin/blob/main/src/ShavinCalendar.App/Web/js/ui/dialogs.js)
- [storage.js](https://github.com/Ai00120/Shavin/blob/main/src/ShavinCalendar.App/Web/js/core/storage.js)
- [DataShapeValidator.cs](https://github.com/Ai00120/Shavin/blob/main/src/ShavinCalendar.Core/DataShapeValidator.cs)
- [iCalendar compatibility](https://github.com/Ai00120/Shavin/blob/main/docs/ICALENDAR_COMPATIBILITY_FA.md)
- [Holiday data sources](https://github.com/Ai00120/Shavin/blob/main/docs/HOLIDAY_DATA_SOURCES_FA.md)
- [Test report](https://github.com/Ai00120/Shavin/blob/main/docs/TEST_REPORT_FA.md)
- [Release manifest](https://github.com/Ai00120/Shavin/blob/main/docs/RELEASE_MANIFEST.json)
- [Windows workflow](https://github.com/Ai00120/Shavin/blob/main/.github/workflows/windows.yml)
