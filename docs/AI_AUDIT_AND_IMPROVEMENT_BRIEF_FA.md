# سند انتقال به AI برای ممیزی و بهبود — Shavin Calendar 4.0

**نسخه سند:** 1.0  
**تاریخ:** ۲۰۲۶-۱۲-۱۴  
**محصول:** Shavin Calendar (تقویم شاوین)  
**نسخه محصول:** `4.0.0-preview.1`  
**وضعیت انتشار:** Developer Preview — بدون امضای Authenticode  
**مخاطب:** AI یا تیم مهندسی بعدی که مأمور ممیزی، طراحی مجدد UX و بهبود عملکرد است  
**منبع حقیقت:** `MASTER_PROMPT`، سورس، تست‌ها و مستندات همین مخزن؛ این سند گزارش میدانی کاربر را به آن‌ها اضافه می‌کند.

> **یادداشت تاریخی:** اعداد تست این سند (۶۹/۶۹ JS، ۲۳/۲۳ .NET، ۱۲ اسکرین‌شات) و ادعاهای وضعیت ویندوز در آن (از جمله «Windows CI متصل نیست») snapshot تاریخ ۲۰۲۶-۱۲-۱۴ هستند و بازنویسی نشده‌اند. شمارش و وضعیت فعلی در `README.md`/`README_FA.md` و CI است؛ آخرین اجرای خودکار (run `51396768610`، ۲۰۲۶-۱۲-۲۳) ۱۰۳۷ تست JS، ۴۲۱ تست .NET، ۱۳۰ فایل syntax و ۵۷ سوئیت Chromium را گزارش کرد، اما WPF/WebView2 و نصب‌کننده همچنان NOT RUN هستند.

> **هشدار مهم:** این سند ادعا نمی‌کند که تیم ساخت، برنامه یا نصب‌کننده را روی Windows اجرا و تأیید کرده است. نصب موفق روی Windows **گزارش خود کاربر** است. جزئیات نسخه Windows، لاگ‌ها و شواهد تصویری باید در فاز ممیزی جمع‌آوری شود. هر ادعای «تست‌شده روی Windows» بدون این شواهد ممنوع است.

---

## ۰. خلاصه مدیریتی

Shavin Calendar یک تقویم رومیزی Windows با رابط فارسی‌محور است که تقویم‌های جلالی، هجری قمری و میلادی را کنار هم نمایش می‌دهد. معماری آن **WPF + WebView2** برای پوسته و **JavaScript** برای رابط و موتور تقویم است. داده‌ها محلی و بدون وابستگی به سرور ذخیره می‌شوند.

وضعیت فعلی از نظر مهندسی «قابل اجرا و قابل بررسی» است، اما از نظر تجربه کاربری به‌ویژه در حالت Dock و شخصی‌سازی، با انتظار یک محصول بالغ فاصله دارد. گزارش میدانی کاربر سه شکاف اصلی را برجسته می‌کند:

1. **رفتار شناور/Dock و باز شدن Popup با Hover** مطابق انتظار نیست.
2. **ساعت کنار آیکون بسیار ریز و ناخواناست.**
3. **تنظیمات پیشرفته و شخصی‌سازی رنگ/فونت/اندازه/شفافیت وجود ندارد.**
4. **سرعت تعامل و پاسخ‌دهی کند است.**

اولویت پیشنهادی برای AI بعدی:

| اولویت | کار | دلیل |
|---|---|---|
| P0 | بازتعریف و پیاده‌سازی رفتار Dock/Hover | مستقیماً تجربه اصلی کاربر را می‌سازد |
| P0 | بزرگ‌سازی و خواناسازی ساعت Dock | شکایت صریح کاربر؛ اثر بالا با هزینه کم |
| P0 | پروفایل عملکرد و حذف رندرهای غیرضروری | کندی محسوس؛ مانع استفاده روزمره |
| P1 | تنظیمات شخصی‌سازی (رنگ، فونت، اندازه، شفافیت) | انتظار محصول بالغ |
| P1 | Snap/چندمانیتور/DPI و رفتار شناور کامل | کیفیت ویندوزی |
| P2 | Drag & Drop، Print/PDF، Toast actions، Cloud sync | خارج از حداقل نسخه بعدی |

**جمع‌بندی:** این نسخه برای Preview شخصی مناسب است، اما برای Stable/تجاری باید Windows validation، عملکرد، UX و امضا تکمیل شود.

---

## ۱. دستور کار AI بعدی

### ۱.۱. ترتیب مطالعه

1. `MASTER_PROMPT` در بسته Handoff — دستور اصلی محصول.
2. همین سند — گزارش میدانی و شکاف‌ها.
3. `docs/FEATURE_MATRIX_FA.md` — وضعیت واقعی قابلیت‌ها.
4. `docs/KNOWN_LIMITATIONS_FA.md` — محدودیت‌های صادقانه.
5. `docs/WINDOWS_VALIDATION_CHECKLIST_FA.md` — چک‌لیست اجرای Windows.
6. `docs/ARCHITECTURE_FA.md` و `docs/DEVELOPER_GUIDE_FA.md` — معماری و build.
7. سورس، به‌ویژه فایل‌های فهرست‌شده در بخش ۱۳.

### ۱.۲. قواعد الزامی

- **قبل از تغییر، Baseline بگیر.** نسخه فعلی را روی Windows اجرا کن، ویدئو/اسکرین‌شات و لاگ بگیر و زمان‌ها را اندازه بگیر.
- **هیچ موفقیت Windows را بدون شاهد اعلام نکن.** اگر روی Windows اجرا نکردی، بنویس «اجرا نشده».
- **داده کاربر را نشکن.** مهاجرت schema فقط با backup و تست.
- **تاریخچه را حفظ کن.** `docs/history/` و `handoff/` را حذف یا بازنویسی نکن.
- **تغییرات را کوچک و قابل تست نگه دار.** هر تغییر UX باید acceptance criteria و تست داشته باشد.
- **حریم خصوصی را حفظ کن.** داده تقویم، عنوان رویداد و یادداشت نباید به لاگ یا سرور برود.
- **از ادعای «کامل شد» پرهیز کن.** خروجی باید شامل شواهد، محدودیت‌ها و کارهای باقی‌مانده باشد.

### ۱.۳. خروجی مورد انتظار از AI بعدی

1. گزارش ممیزی با شواهد (قبل/بعد، ویدئو، پروفایل عملکرد).
2. طراحی UX اصلاح‌شده برای Dock/Popup/Clock/Settings.
3. پیاده‌سازی P0 با تست.
4. گزارش عملکرد با اعداد واقعی روی Windows.
5. به‌روزرسانی مستندات و ماتریس ویژگی‌ها.
6. فهرست شفاف کارهای انجام‌نشده.

---

## ۲. معرفی محصول

### ۲.۱. محصول چیست؟

یک تقویم دسکتاپ Windows با این ارزش‌های اصلی:

- **فارسی‌محور و RTL** با پشتیبانی انگلیسی.
- **سه تقویم هم‌زمان:** جلالی/شمسی، هجری قمری و میلادی.
- **حالت‌های Dock، Popup و Full** برای دسترسی سریع در کنار کار روزمره.
- **محلی و آفلاین:** داده در `%LOCALAPPDATA%\ShavinCalendar`؛ بدون ارسال به سرور.
- **مدیریت رویداد، وظیفه، یادداشت، تکرار، یادآور و تعطیلات.**
- **ورود/خروجی iCalendar و پشتیبان JSON.**
- **نصب per-user بدون نیاز به Administrator.**

### ۲.۲. کاربران هدف

| کاربر | نیاز اصلی |
|---|---|
| کاربر ایرانی ویندوز | دیدن هم‌زمان شمسی/قمری/میلادی و تعطیلات |
| دانشجو/کارمند | تقویم سریع کنار تسک‌بار، رویداد و وظیفه |
| کاربر دوزبانه | رابط فارسی/انگلیسی و ارقام فارسی/لاتین |
| کاربر حساس به حریم خصوصی | تقویم محلی بدون حساب ابری |
| کاربر حرفه‌ای | تنظیمات تقویم، منطقه زمانی، تکرار و iCalendar |

### ۲.۳. غیرهدف‌های فعلی

- همگام‌سازی ابری با Google/Outlook.
- نسخه موبایل یا وب عمومی.
- تقویم تیمی/چندکاربره.
- چاپ و PDF.
- Drag & Drop رویدادها.
- Windows Toast/Action Center کامل با Snooze.
- جایگزینی کامل Outlook.

---

## ۳. وضعیت فعلی محصول

| مورد | وضعیت |
|---|---|
| نسخه | `4.0.0-preview.1` |
| پلتفرم | Windows 10 1809+ / Windows 11 x64 |
| پوسته | WPF `net10.0-windows` |
| رابط | WebView2 + JavaScript |
| حالت‌ها | Dock ۷۲×۷۲، Popup ۴۰۰×۶۵۰، Full ۱۱۰۰×۷۸۰ |
| داده | JSON محلی، schema v3، سقف ۵MB |
| نصب | NSIS per-user، WebView2 bootstrapper، Start Menu، Startup اختیاری |
| Portable | ZIP self-contained |
| امضا | ندارد |
| تست JS | ۶۹ / ۶۹ موفق |
| تست .NET Core | ۲۳ / ۲۳ موفق |
| تست Chromium | موفق؛ ۱۲ اسکرین‌شات؛ ۰ خطای کنسول |
| تست Host Bridge Mock | موفق؛ ۱۹ پیام |
| Build ویندوز | cross-compile موفق روی Linux |
| نصب واقعی Windows | **گزارش موفق از کاربر؛ بدون لاگ پیوست در این سند** |
| اجرای WPF/WebView2 توسط تیم | تأیید نشده |
| اجرای Setup/Uninstall توسط تیم | تأیید نشده |

### ۳.۱. شواهد ساخت

- `docs/evidence/js-tests.log`
- `docs/evidence/dotnet-tests.log`
- `docs/evidence/browser-integration.log`
- `docs/evidence/host-bridge.log`
- `docs/evidence/publish.log`
- `docs/evidence/installer-build.log`
- `docs/screenshots/`

### ۳.۲. بسته‌های خروجی

| بسته | مسیر در مخزن |
|---|---|
| Master ZIP | `dist/ShavinCalendar-4.0.0-preview.1-Master.zip` |
| Setup | `dist/ShavinCalendar-4.0.0-preview.1-Setup.exe` |
| Portable | `dist/ShavinCalendar-Portable-win-x64.zip` |
| Checksums | `dist/SHA256SUMS.txt` |
| Manifest | `dist/RELEASE_MANIFEST.json` |

> هش‌ها را همیشه از `dist/SHA256SUMS.txt` یا `dist/RELEASE_MANIFEST.json` بعد از آخرین build بخوان؛ هش Master با هر rebuild تغییر می‌کند.

---

## ۴. گزارش میدانی کاربر روی Windows

کاربر اعلام کرده است برنامه را روی Windows **به‌درستی نصب کرده** و اجرا شده است. این اولین شاهد میدانی اجرای واقعی است، اما جزئیات زیر هنوز ثبت نشده‌اند:

- نسخه دقیق Windows و Build
- نسخه WebView2 Runtime
- مقیاس DPI و تعداد مانیتور
- مشخصات GPU/CPU/RAM
- فایل `%LOCALAPPDATA%\ShavinCalendar\ShavinCalendar.log`
- فایل `%LOCALAPPDATA%\ShavinCalendar\install.log`
- اسکرین‌شات/ویدئوی رفتار Dock و Popup

### ۴.۱. شکایت‌ها و انتظارات

| کد | مشاهده کاربر | انتظار کاربر | شدت |
|---|---|---|---|
| F1 | نصب انجام شده و برنامه اجرا می‌شود | پایداری اولیه | شاهد مثبت |
| F2 | «شناور بودن» مطابق انتظار نیست | رفتار شناور/همیشه‌رو، جابه‌جایی و دسترسی سریع | بالا |
| F3 | ساعت کنار آیکون خیلی ریز است | ساعت خوانا و درست | بالا |
| F4 | با رفتن موس روی Dock، Popup باز نمی‌شود | Hover برای باز شدن خودکار Popup | بالا |
| F5 | تنظیمات، بهتر و پیشرفته‌تر نیست | کنترل کامل رفتار و ظاهر | بالا |
| F6 | رنگ/فونت/شخصی‌سازی محدود است | Accent، فونت، اندازه، شفافیت، تم | بالا |
| F7 | برنامه کند است | پاسخ سریع در ناوبری و تعامل | بالا |
| F8 | رفتار Popup/Dock در لبه‌ها و مانیتورها مشخص نیست | Snap و موقعیت پایدار | متوسط |

### ۴.۲. تفسیر دقیق شکایت‌ها

- **«شناور بودن»** می‌تواند چند معنا داشته باشد: همیشه روی پنجره‌ها (Topmost)، شفاف/Acrylic، قابل Drag، Snap به لبه، یا باز شدن با Hover. در بخش ۱۵ باید معنای دقیق از محصول‌مالک پرسیده شود. رفتار فعلی فقط `Topmost=True` و بدون Snap است.
- **«در قسمتی از چارت اگر قرار گرفت»** احتمالاً یعنی وقتی Dock روی بخشی از صفحه/تقویم قرار دارد و موس روی آن می‌رود، Popup باز شود. رفتار فعلی فقط با **کلیک** است.
- **«ساعت را درست نشان دهد نه انقدر ریز»** به‌طور مشخص به فونت ۸.۵ پیکسلی ساعت Dock اشاره دارد.

---

## ۵. تحلیل فنی شکاف‌ها

### ۵.۱. Dock، شناور بودن و Hover

#### وضعیت فعلی در کد

- `src/ShavinCalendar.App/MainWindow.xaml`:
  - `Width="72" Height="72"`
  - `WindowStyle="None"`, `AllowsTransparency="True"`, `Topmost="True"`, `ShowInTaskbar="False"`
  - `WebView2CompositionControl`
- `src/ShavinCalendar.App/MainWindow.xaml.cs`:
  - `DockSize = 72`, `PopupWidth = 400`, `PopupHeight = 650`, `FullWidth = 1100`, `FullHeight = 780`
  - `SetMode("dock"|"popup"|"full")`
  - `OnDeactivated` وقتی `_mode == "popup"` و `!_overlayOpen` و `!_dialogOpen` باشد، Popup را می‌بندد.
- `src/ShavinCalendar.App/Web/index.html`:
  - `dockBtn` فقط یک دکمه است.
- `src/ShavinCalendar.App/Web/js/ui/app.js`:
  - فقط `click('dockBtn', () => bridge.mode('popup'))`
  - هیچ `pointerenter`، `mouseenter`، `hover` یا تایمر Hover وجود ندارد.
- `style.css`:
  - `.dock-orb` = ۶۴×۶۴
  - `.dock-day` = ۲۲px
  - `.dock-month` = ۸.۵px
  - `.dock-clock` = ۸.۵px

#### نتیجه

- Popup فقط با کلیک باز می‌شود؛ Hover وجود ندارد.
- Dock ۷۲px است و ساعت ۸.۵px؛ روی DPI بالا یا نمایشگر معمولی بسیار ریز است.
- `OnDeactivated` ممکن است در تعامل Hover/Popup باعث بسته شدن زودهنگام شود؛ باید با حالت Hover هماهنگ شود.
- «شناور» بودن فعلی محدود به Topmost است؛ Snap، opacity، اندازه قابل تنظیم و hover configurable ندارد.

#### پیشنهاد طراحی

یک ماشین حالت صریح برای Dock:

| رویداد | رفتار |
|---|---|
| Pointer Enter روی Dock | شروع تایمر `hoverOpenDelay` (پیش‌فرض ۳۰۰ms) |
| تایمر بدون خروج | باز کردن Popup بدون فعال‌سازی اجباری پنجره |
| Pointer Leave از Dock | تایمر `hoverCloseDelay` (پیش‌فرض ۵۰۰ms) |
| Pointer Enter روی Popup | لغو تایمر بستن |
| Pointer Leave از Popup | بستن پس از grace period |
| Click روی Dock | باز/بسته کردن فوری (fallback) |
| Escape | بستن Popup |
| Drag | لغو Hover و جابه‌جایی Dock |
| Modal/Settings open | Hover auto-close متوقف شود |
| Full mode | Hover غیرفعال |

**نکته مهم:** Popup هنگام Hover نباید Focus را بدزدد. `SetMode` فعلی `Activate()` می‌کند؛ برای Hover باید پارامتر `activate: false` یا مسیر جداگانه اضافه شود. همچنین `OnDeactivated` باید بداند Popup به‌دلیل Hover باز است و آن را فوراً نبندد.

**Acceptance Criteria:**

- با نگه‌داشتن موس ۳۰۰ms روی Dock، Popup باز شود؛ بدون کلیک.
- حرکت موس از Dock به Popup، Popup را نبندد.
- خروج موس ۵۰۰ms بعد، Popup بسته شود.
- کلیک همچنان فوری کار کند.
- Escape و کلیک بیرون ببندد.
- در حالت Full/Modal، Hover مزاحم نباشد.
- Hover در تنظیمات قابل خاموش کردن باشد.
- در ۱۲۵٪ و ۱۵۰٪ DPI بدون پرش/فلیکر باشد.

### ۵.۲. خوانایی ساعت Dock

#### وضعیت فعلی

```css
.dock-orb { width: 64px; height: 64px; }
.dock-day { font-size: 22px; }
.dock-month { font-size: 8.5px; }
.dock-clock { font-size: 8.5px; }
```

ساعت در `renderDock()` با `formatTime()` و هر ۱۵ ثانیه به‌روزرسانی می‌شود. در ۷۲px، سه عنصر (روز، ماه، ساعت) روی هم فشرده می‌شوند.

#### پیشنهاد

- حداقل اندازه Dock پیش‌فرض ۸۸–۹۶px.
- ساعت حداقل ۱۲–۱۴px با وزن ۶۰۰ و `tabular-nums`.
- گزینه‌های ۲۴ ساعته/۱۲ ساعته، نمایش ثانیه، نمایش تاریخ کامل در Hover.
- در Hover، یک Tooltip/Popup کوچک با ساعت بزرگ‌تر و تاریخ کامل.
- کنتراست حداقل ۴.۵:۱؛ عدم اتکای صرف به رنگ.
- تست در ۱۰۰٪، ۱۲۵٪، ۱۵۰٪، ۲۰۰٪ DPI.

**Acceptance Criteria:** ساعت در فاصله معمولی دید، بدون زوم، خوانا باشد؛ کاربر بتواند اندازه و فرمت را تغییر دهد.

### ۵.۳. تنظیمات و شخصی‌سازی

#### تنظیمات فعلی

`openSettings()` این موارد را دارد:

- زبان فارسی/انگلیسی
- تم تاریک/روشن/کنتراست بالا
- تقویم اصلی/فرعی
- اولین روز هفته
- ارقام فارسی/لاتین
- منطقه زمانی
- شماره هفته
- کاهش حرکت
- تعطیلات، کشور، دسته‌ها
- روش هجری و تنظیم ±۲
- یادآورها، اعلان، Startup
- پشتیبان/بازیابی/خروجی/ورودی/تشخیص
- بازنشانی تنظیمات

#### چیزهایی که وجود ندارد

- انتخاب رنگ Accent
- انتخاب فونت و اندازه فونت
- اندازه Dock، شفافیت، Always-on-top
- Hover open/close و تأخیرها
- اندازه Popup
- فرمت ساعت (۱۲/۲۴، ثانیه)
- رنگ رویداد/تعطیلات/دسته‌ها
- چیدمان Dock و Snap
- ظاهر Popup/Full
- Presetهای ظاهری

#### نکته مهم: تنظیمات مرده

در `defaultPreferences` این کلیدها وجود دارند:

- `accent` — در CSS var وجود دارد اما UI و اعمال خودکار ندارد.
- `density` — در CSS var وجود دارد اما UI و اعمال ندارد.
- `hourCycle` — در فرمت ساعت استفاده می‌شود اما UI ندارد.
- `weekendDays` — در منطق استفاده می‌شود اما UI ندارد.
- `font` — اصلاً کلید تنظیمات ندارد.

یعنی کاربر نمی‌تواند از قابلیت‌هایی که مدل داده از قبل پیش‌بینی کرده استفاده کند. این یک شکاف کم‌هزینه و پراثر است.

#### پیشنهاد ساختار تنظیمات

1. **ظاهر**
   - تم، Accent، فونت، مقیاس فونت، چگالی، شعاع گوشه، شفافیت/Blur
   - پیش‌نمایش زنده
2. **Dock**
   - اندازه، موقعیت، Snap، Always-on-top، Hover open، تأخیر باز/بسته، انیمیشن
3. **Popup/Full**
   - اندازه، موقعیت، رفتار بستن، نمایش هفته/رویدادها
4. **تقویم**
   - تقویم اصلی/فرعی، اول هفته، آخر هفته، ارقام، منطقه زمانی
5. **تعطیلات**
   - کشور، دسته‌ها، منبع/مجوز
6. **یادآور**
   - فعال، اعلان، Startup
7. **داده**
   - پشتیبان، بازیابی، خروجی، ورودی، مسیر
8. **درباره/تشخیص**

**Acceptance Criteria:**

- هر تنظیم ظاهری بلافاصله اعمال شود، بدون reload.
- همه تنظیمات پس از restart باقی بمانند.
- Reset فقط ظاهر را به پیش‌فرض برگرداند یا گزینه Reset All با تأیید.
- مقادیر نامعتبر (رنگ/فونت/اندازه) رد شوند.
- تنظیمات در schema v3 با defaultهای سازگار مهاجرت کنند.
- یک دکمه «بازگردانی پیش‌فرض ظاهری» وجود داشته باشد.

### ۵.۴. عملکرد و کندی

#### وضعیت فعلی در کد

`refresh()` در `app.js`:

```js
refresh() {
  this.invalidate();
  this.applyDocumentPreferences();
  this.applyMode(document.body.dataset.mode || 'dock');
  this.renderDock();
  this.renderPopup();
  this.renderFull();
  this.updateNotes();
}
```

یعنی **هر بار** هر سه سطح رندر می‌شوند، حتی وقتی فقط Dock فعال است. `renderFull()` و `renderPopup()` می‌توانند گران باشند. همچنین `applyDocumentPreferences()` در هر refresh اجرا می‌شود و `bridge.theme()` ارسال می‌کند.

سایر نقاط:

- `render()` فقط سطح فعال را رندر می‌کند، اما `refresh()` این کار را نمی‌کند.
- `refresh()` پس از هر CRUD رویداد/وظیفه، ناوبری و تغییر تنظیمات صدا زده می‌شود.
- `renderFull()` احتمالاً نمای سال/فهرست را کامل بازسازی می‌کند.
- `dayInfo()` کش دارد اما با `version` کل کش را invalid می‌کند.
- `startClock` هر ۱۵ ثانیه و `startReminders` هر ۶۰ ثانیه اجرا می‌شود؛ سبک هستند اما باید بررسی شوند.
- CSS `backdrop-filter` و Acrylic WPF می‌توانند روی سیستم‌های ضعیف هزینه‌بر باشند.
- WebView2 startup و بارگذاری اولیه نیز زمان‌بر است.

#### پیشنهاد

- `refresh({ surface })` فقط سطح فعال را رندر کند؛ Dock همیشه سبک باشد.
- `requestAnimationFrame` برای به‌روزرسانی‌های پشت‌سرهم.
- Dirty flags برای month/week/year/agenda.
- Cache برای `renderMonth` و `occurrenceIndex`.
- Virtualization برای Agenda/Year در تعداد زیاد رویداد.
- کاهش `backdrop-filter` در حالت reduced motion/low-power.
- `applyDocumentPreferences` فقط هنگام تغییر prefs.
- Instrumentation با `performance.mark/measure` و لاگ اختیاری `?debug=1`.
- اندازه‌گیری WPF startup با Stopwatch و ETW.

#### Performance Budget پیشنهادی

| معیار | هدف |
|---|---|
| Cold start تا Dock قابل تعامل | ≤ ۲.۵ ثانیه روی سیستم مرجع |
| باز شدن Popup | ≤ ۱۵۰ms |
| ناوبری ماه | ≤ ۱۰۰ms |
| تایپ در یادداشت | ≤ ۵۰ms |
| Idle CPU | ≤ ۱٪ |
| RAM | ≤ ۲۵۰MB |
| جابه‌جایی Dock | ۶۰fps بدون فلیکر |

این اهداف باید با سخت‌افزار مرجع و اندازه داده واقعی تأیید شوند؛ اعداد قطعی نیستند.

### ۵.۵. سایر شکاف‌های UX

- Drag & Drop رویدادها وجود ندارد.
- چاپ/PDF وجود ندارد.
- Cloud sync وجود ندارد.
- Windows Toast/Snooze وجود ندارد؛ فقط Tray balloon.
- Repair/Rollback خودکار نصب‌کننده وجود ندارد.
- ویرایش «کل مجموعه» در رویدادهای تکرارشونده محدودیت دارد.
- تقویم‌های فرعی فقط نمایشی هستند.
- یادآور چندگانه در مدل هست اما فرم UI فقط یک مورد دارد.
- گزارش تفصیلی Import وجود ندارد؛ فقط Toast خلاصه.
- Audit کامل Screen Reader انجام نشده است.

---

## ۶. قابلیت‌های موجود

| حوزه | قابلیت | وضعیت |
|---|---|---|
| تقویم | جلالی، میلادی، هجری Umm al-Qura و جدولی | پیاده‌شده |
| نماها | ماه، هفته، روز، سال، فهرست | پیاده‌شده |
| ناوبری | Today، date picker، ماه/سال سریع | پیاده‌شده |
| رویداد | CRUD، duplicate، delete، all-day، چندروزه | پیاده‌شده |
| تکرار | روزانه/هفتگی/ماهانه/سالانه، COUNT/UNTIL، استثناها | پیاده‌شده |
| وظیفه | due date/time، done، priority، category، reminder | پیاده‌شده |
| یادداشت | یادداشت روزانه | پیاده‌شده |
| جست‌وجو | عنوان/دسته/اولویت/وضعیت/تاریخ | پیاده‌شده |
| یادآور | Tray balloon، کلیک برای باز کردن روز | پیاده‌شده |
| iCalendar | Import/Export، RRULE/RDATE/EXDATE، VALARM | زیرمجموعه |
| تعطیلات | ایران (غیررسمی) و مناسبت‌های UN | پیاده‌شده |
| ظاهر | تاریک/روشن/کنتراست بالا، RTL/LTR، Vazirmatn | پیاده‌شده |
| Dock/Popup/Full | سه حالت، Drag، Topmost | پیاده‌شده |
| داده | ذخیره اتمیک، backup، restore، quarantine، migration | پیاده‌شده |
| نصب | NSIS per-user، WebView2 bootstrapper، Start Menu | ساخته‌شده |
| Portable | ZIP self-contained | ساخته‌شده |

برای جزئیات دقیق‌تر: `docs/FEATURE_MATRIX_FA.md`.

---

## ۷. ضعف‌ها و محدودیت‌ها

### ۷.۱. محدودیت‌های تأییدشده

- WPF/WebView2 توسط تیم روی Windows اجرا نشده است.
- Setup/Uninstall توسط تیم روی Windows اجرا نشده است.
- DPI/چندمانیتور/Acrylic/Tray روی Windows تأیید نشده است.
- Authenticode ندارد؛ SmartScreen هشدار می‌دهد.
- Windows CI متصل نیست؛ workflow آماده است اما اجرا نشده.
- تست بارگذاری داده بسیار بزرگ انجام نشده.
- Audit امنیتی مستقل انجام نشده.

### ۷.۲. محدودیت‌های محصول

- هجری قمری observational است؛ ۱–۲ روز اختلاف ممکن است.
- تعطیلات ایران غیررسمی و بدون مجوز بازتوزیع تأییدشده است.
- پوشش هلند/آمریکا کامل نیست.
- iCalendar فقط زیرمجموعه RFC 5545 است.
- `VTIMEZONE` ورودی سفارشی کامل parse نمی‌شود.
- فایل بزرگ‌تر از ۵MB وارد نمی‌شود.
- داده در حالت سکون رمزنگاری نشده است.
- پشتیبان‌ها رمزنگاری نمی‌شوند.
- Native toast/snooze/OS scheduling وجود ندارد.
- Startup فقط برنامه را اجرا می‌کند؛ زمان‌بند OS نیست.
- Repair/Rollback خودکار ندارد.
- Desktop shortcut عمداً ساخته نمی‌شود.
- چاپ/PDF، Drag & Drop و Cloud sync وجود ندارد.
- تقویم‌های فرعی فقط نمایشی هستند.
- برخی پیام‌های فنی ممکن است انگلیسی باشند.
- طراحی برای نمایشگرهای بسیار کوچک بهینه نشده است.

### ۷.۳. محدودیت‌های گزارش‌شده توسط کاربر

- رفتار شناور/Dock رضایت‌بخش نیست.
- ساعت Dock ریز و ناخواناست.
- Hover برای Popup وجود ندارد.
- تنظیمات پیشرفته و شخصی‌سازی کم است.
- سرعت کند است.

---

## ۸. نقشه راه پیشنهادی

### P0 — نسخه بعدی قابل استفاده

1. **Baseline و شواهد Windows**
   - جمع‌آوری نسخه Windows/WebView2/DPI/GPU/لاگ/ویدئو.
   - اجرای `WINDOWS_VALIDATION_CHECKLIST_FA.md`.
2. **Dock Hover + Clock**
   - Hover open/close با تأخیر قابل تنظیم.
   - ساعت خوانا؛ اندازه Dock بزرگ‌تر.
   - جلوگیری از بسته شدن Popup هنگام انتقال موس.
3. **Performance pass**
   - رندر فقط سطح فعال.
   - حذف re-renderهای غیرضروری.
   - اندازه‌گیری قبل/بعد.
4. **حداقل شخصی‌سازی**
   - Accent، مقیاس فونت، اندازه Dock، Always-on-top، Hover on/off.
   - ذخیره و اعمال فوری.

### P1 — بالغ‌سازی

- Snap به لبه‌ها و چندمانیتور.
- Opacity/Blur/Transparency قابل تنظیم.
- فرمت ساعت ۱۲/۲۴ و ثانیه.
- Presetهای ظاهری.
- تنظیمات پیشرفته Popup/Full.
- بهبود Accessibility و Keyboard.
- Windows CI/VM.

### P2 — محصول تجاری

- Windows Toast/Action Center و Snooze.
- Drag & Drop.
- Print/PDF.
- Cloud sync (در صورت تصمیم محصول).
- Auto-update امن.
- Code signing.
- Installer repair/rollback.
- Audit امنیتی مستقل.
- بازبینی مجوز داده تعطیلات.

---

## ۹. مشخصات UX پیشنهادی برای Dock

### ۹.۱. حالت‌ها

| حالت | اندازه | رفتار |
|---|---|---|
| Dock | ۸۸–۹۶px پیش‌فرض | همیشه‌رو، ساعت بزرگ، Badge |
| Popup | ۴۰۰–۴۴۰px | باز با Hover/Click، بستن با خروج/Escape |
| Full | ۱۱۰۰×۷۸۰ | مدیریت کامل |
| Settings | Modal | بدون Hover auto-close |

### ۹.۲. رویدادها و تأخیرها

```
hoverOpenDelayMs = 300
hoverCloseDelayMs = 500
clickToggle = true
closeOnEscape = true
closeOnOutsideClick = true
pauseHoverWhenModal = true
pauseHoverWhenFull = true
```

### ۹.۳. موقعیت Popup

- اگر فضای بالا کافی است، بالای Dock.
- اگر فضای پایین کافی است، پایین Dock.
- اگر فضای چپ/راست کافی نیست، داخل WorkArea clamp شود.
- روی مانیتور جاری، نه همیشه Primary.
- با تغییر resolution/DPI، دوباره clamp شود.

### ۹.۴. دسترس‌پذیری

- `aria-expanded` روی Dock.
- `aria-haspopup="dialog"`.
- Focus visible.
- Keyboard: Enter/Space باز، Escape بستن.
- Hover جایگزین کلیک نباشد؛ هر دو.
- Reduced motion: بدون انیمیشن.
- Screen reader label شامل تاریخ/ساعت.

### ۹.۵. تست‌های سناریو

1. موس ۳۰۰ms روی Dock → Popup.
2. موس از Dock به Popup → باز می‌ماند.
3. خروج ۵۰۰ms → بسته.
4. کلیک سریع → باز/بسته.
5. Escape → بسته.
6. کلیک بیرون → بسته.
7. Drag → Hover لغو.
8. Full → Hover غیرفعال.
9. Settings → Hover غیرفعال.
10. DPI ۱۲۵/۱۵۰/۲۰۰ → بدون پرش.
11. مانیتور دوم → Popup روی همان مانیتور.
12. Taskbar auto-hide → clamp درست.

---

## ۱۰. پیشنهاد فنی پیاده‌سازی

### ۱۰.۱. Bridge

گزینه A — JS-managed hover:

- `dockView` `pointerenter` → تایمر → `bridge.mode('popup', { source: 'hover', activate: false })`.
- `popupView` `pointerenter` → لغو تایمر.
- `pointerleave` → تایمر بستن.
- Host `SetMode` پارامتر `activate` را بپذیرد.

گزینه B — Host-managed hover:

- action جدید `hover` با `{state:'enter'|'leave', surface:'dock'|'popup'}`.
- Host تایمر و `SetMode` را مدیریت کند.
- کنترل بهتر روی `OnDeactivated` و Focus.

پیشنهاد: **گزینه B** برای پایداری Windows، با fallback ساده در JS. اما برای کمترین تغییر، گزینه A سریع‌تر است. تصمیم باید پس از Baseline گرفته شود.

### ۱۰.۲. CSS Variables

```css
:root {
  --accent: #6f9dff;
  --accent-2: #3f7bf0;
  --font: 'Vazirmatn', 'Segoe UI', Tahoma, sans-serif;
  --font-scale: 1;
  --density: 1;
  --dock-size: 88px;
  --dock-opacity: 1;
}
```

`applyDocumentPreferences()` باید این‌ها را از prefs روی `document.documentElement.style` ست کند. رنگ‌ها با validator امن (hex/rgb) و فونت با allowlist.

### ۱۰.۳. Performance

- `refresh({ surface })` و حذف `renderPopup/renderFull` از مسیر Dock.
- `renderDock` فقط اگر روز/تعداد تغییر کرده.
- `applyDocumentPreferences` فقط وقتی prefs تغییر کرده.
- `requestAnimationFrame` برای دسته‌بندی تغییرات.
- `ResizeObserver` برای Dock/Popup.
- `Intl.DateTimeFormat` cache.
- `content-visibility` برای بخش‌های سنگین در صورت پشتیبانی WebView2.

### ۱۰.۴. Settings

- افزودن `visual` یا کلیدهای تخت با default.
- migration در `defaultPreferences` و `upgradeData`.
- UI با پیش‌نمایش زنده.
- دکمه Reset Appearance.
- تست‌های JS برای sanitization و persistence.

### ۱۰.۵. تست

- Unit: hover timer state machine، clock formatting، settings sanitization.
- Browser: pointerenter/leave، modal pause، Escape، DPI emulation.
- Host bridge: actionهای جدید.
- Windows manual: checklist + video.

---

## ۱۱. برنامه ممیزی برای AI بعدی

### فاز ۰ — جمع‌آوری شواهد

- `winver`
- `Get-ComputerInfo`
- نسخه WebView2 از رجیستری
- DPI و تعداد مانیتور
- `ShavinCalendar.log` و `install.log`
- Event Viewer
- ویدئوی Dock/Popup/Clock
- اندازه داده نمونه

### فاز ۱ — ممیزی UX

- Heuristic evaluation (Nielsen).
- سناریوهای کاربر: باز کردن سریع، افزودن رویداد، جست‌وجو، تعطیلات، شخصی‌سازی.
- شناسایی نقاط اصطکاک و اولویت.

### فاز ۲ — ممیزی کد

- `MainWindow.xaml.cs` (mode/focus/dock)
- `app.js` (refresh/render/clock)
- `settings.js` (missing controls)
- `style.css` (dock/clock)
- `bridge.js` (new actions)
- `storage.js` (prefs migration)
- `DataFileStore.cs` (data safety)
- `installer` (Windows behavior)

### فاز ۳ — پروفایل عملکرد

- Cold start
- Popup open
- Month navigation
- Event save
- Search
- Idle CPU/RAM
- Large dataset (۱۰۰۰+ رویداد)

### فاز ۴ — طراحی و پیاده‌سازی

- Wireframe/Prototype Dock.
- Settings IA.
- P0 implementation.
- Tests.

### فاز ۵ — اعتبارسنجی Windows

- Windows 10 21H2/22H2
- Windows 11 23H2/24H2
- DPI 100/125/150/200
- Single/dual monitor
- WebView2 missing/old
- Install/upgrade/uninstall
- Startup
- Tray

### فاز ۶ — انتشار

- Version bump.
- Docs/CHANGELOG.
- Signed installer (اگر عمومی).
- SHA-256.
- Release notes.

---

## ۱۲. Definition of Done

نسخه بعدی وقتی «آماده Preview بعدی» است که:

- [ ] نصب و اجرا روی Windows واقعی با شواهد تأیید شده باشد.
- [ ] Hover Popup با تمام Acceptance Criteria کار کند.
- [ ] ساعت Dock خوانا و قابل تنظیم باشد.
- [ ] تنظیمات حداقل P0 (Accent/Font/Dock/Hover/Always-on-top) کار کند.
- [ ] رندر فقط سطح فعال انجام شود و Performance Budget رعایت شود.
- [ ] تست‌های JS/.NET/Browser بدون regression پاس شوند.
- [ ] تست‌های Windows (نصب/ارتقا/حذف/DPI/چندمانیتور) ثبت شوند.
- [ ] مستندات و ماتریس ویژگی‌ها به‌روز شوند.
- [ ] محدودیت‌ها صادقانه باقی بمانند.
- [ ] برای انتشار عمومی، installer امضا شود.

---

## ۱۳. نقشه فایل‌ها و نقاط داغ

| فایل | نقش | چرا مهم است |
|---|---|---|
| `src/ShavinCalendar.App/MainWindow.xaml` | پوسته WPF | اندازه/شفافیت/Topmost |
| `src/ShavinCalendar.App/MainWindow.xaml.cs` | mode/focus/dock | Hover و SetMode |
| `src/ShavinCalendar.App/WindowEffects.cs` | Acrylic/DWM | شفافیت/ظاهر |
| `src/ShavinCalendar.App/Web/index.html` | Markup | Dock/Popup/Full |
| `src/ShavinCalendar.App/Web/style.css` | ظاهر | ساعت/اندازه/تم |
| `src/ShavinCalendar.App/Web/js/ui/app.js` | Controller | refresh/render/clock |
| `src/ShavinCalendar.App/Web/js/ui/settings.js` | تنظیمات | شخصی‌سازی |
| `src/ShavinCalendar.App/Web/js/ui/views.js` | نماها | performance |
| `src/ShavinCalendar.App/Web/js/ui/bridge.js` | پل | actionهای جدید |
| `src/ShavinCalendar.App/Web/js/ui/dom.js` | Modal/overlay | Hover/Modal |
| `src/ShavinCalendar.App/Web/js/core/storage.js` | prefs/schema | migration |
| `src/ShavinCalendar.Core/DataFileStore.cs` | داده | امنیت/بکاپ |
| `src/ShavinCalendar.Core/BridgeMessageValidator.cs` | اعتبارسنجی | actionها |
| `tests-js/*.test.js` | تست JS | regression |
| `tests-js/browser/*` | تست مرورگر | UI |
| `installer/ShavinCalendar.nsi` | نصب | Windows |
| `scripts/*` | build/release | reproducibility |

---

## ۱۴. ریسک‌ها

| ریسک | اثر | کاهش |
|---|---|---|
| تغییر رفتار Dock باعث ناپایداری Focus شود | Popup بسته/باز شود | تست Windows، state machine |
| Hover باعث باز شدن ناخواسته شود | آزار کاربر | تأخیر، toggle، تنظیمات |
| شخصی‌سازی بیش از حد پیچیده شود | UI شلوغ | presets + advanced |
| بهینه‌سازی زودهنگام | regression | Baseline و اندازه‌گیری |
| تغییر schema داده | از دست رفتن داده | migration + backup |
| وابستگی WebView2 | اجرا نشدن | bootstrapper + پیام واضح |
| نبود امضا | SmartScreen | امضا قبل از انتشار عمومی |
| داده تعطیلات بدون مجوز | ریسک حقوقی | بررسی/جایگزینی منبع |

---

## ۱۵. سؤالات باز برای محصول‌مالک

1. نسخه دقیق Windows، Build، DPI و تعداد مانیتور چیست؟
2. «شناور بودن» دقیقاً چه معنایی دارد: Topmost، Snap، شفافیت، Drag، Hover؟
3. اندازه دلخواه Dock و ساعت چقدر است؟ ۱۲/۲۴ ساعته؟ ثانیه؟
4. اولویت شخصی‌سازی: Accent، فونت، اندازه، شفافیت یا چیدمان؟
5. حداقل اندازه داده واقعی برای تست عملکرد چقدر است؟
6. هدف نسخه بعدی: Preview شخصی یا انتشار عمومی امضاشده؟
7. آیا Cloud sync یا Outlook/Google لازم است یا خارج از scope؟
8. آیا چاپ/PDF اولویت دارد؟
9. منبع مجاز داده تعطیلات ایران چیست؟
10. آیا رفتار Hover باید پیش‌فرض فعال باشد یا خیر؟

---

## ۱۶. پیوست A — کلیدهای تنظیمات فعلی

| کلید | وضعیت | توضیح |
|---|---|---|
| `uiLocale` | استفاده می‌شود | fa/en |
| `primaryCalendar` | استفاده می‌شود | jalali/gregorian/hijri |
| `secondaryCalendars` | استفاده می‌شود | نمایشی |
| `hijriProvider` | استفاده می‌شود | umalqura/tabular |
| `hijriAdjust` | استفاده می‌شود | -2..+2 |
| `timeZoneId` | استفاده می‌شود | IANA |
| `firstDayOfWeek` | استفاده می‌شود | saturday/sunday/monday |
| `numberingSystem` | استفاده می‌شود | arabext/latn |
| `hourCycle` | استفاده می‌شود | فرمت، بدون UI |
| `theme` | استفاده می‌شود | dark/light/high-contrast |
| `density` | **بدون UI/اعمال** | CSS var وجود دارد |
| `weekNumbers` | استفاده می‌شود | UI دارد |
| `weekendDays` | استفاده می‌شود | UI ندارد |
| `showHolidays` | استفاده می‌شود | UI دارد |
| `holidayCountry` | استفاده می‌شود | UI دارد |
| `holidayCategories` | استفاده می‌شود | UI دارد |
| `remindersEnabled` | استفاده می‌شود | UI دارد |
| `startupEnabled` | استفاده می‌شود | UI دارد |
| `notificationsEnabled` | استفاده می‌شود | UI دارد |
| `reducedMotion` | استفاده می‌شود | UI دارد |
| `accent` | **بدون UI/اعمال** | CSS var وجود دارد |
| `font` | وجود ندارد | باید اضافه شود |

---

## ۱۷. پیوست B — دستورات و شواهد

```bash
cd /workspace/project
bash scripts/test-all.sh
bash scripts/build-windows.sh
python3 scripts/make_release.py
python3 scripts/make_manifest.py --final
```

تست‌های فعلی:

- JS: `node --test tests-js/*.test.js`
- .NET: `dotnet test src/ShavinCalendar.Core.Tests`
- Browser: `node tests-js/browser/run.mjs`
- Host bridge: `node tests-js/browser/host-bridge.mjs`

فایل‌های شاهد:

- `docs/evidence/js-tests.log`
- `docs/evidence/dotnet-tests.log`
- `docs/evidence/browser-integration.log`
- `docs/evidence/host-bridge.log`
- `docs/evidence/publish.log`
- `docs/evidence/installer-build.log`

---

## ۱۸. پیوست C — پرامپت آماده برای AI بعدی

```text
You are auditing Shavin Calendar 4.0.0-preview.1, a Windows WPF + WebView2
calendar with a JavaScript UI. Read MASTER_PROMPT, docs/FEATURE_MATRIX_FA.md,
docs/KNOWN_LIMITATIONS_FA.md, docs/AI_AUDIT_AND_IMPROVEMENT_BRIEF_FA.md and the
source before changing anything.

The user installed it on Windows and reports:
- it installs and runs;
- the dock does not feel properly floating;
- the dock clock is too small to read;
- hovering the dock does not open the popup;
- settings are not advanced enough;
- color/font/dock customization is missing;
- the app feels slow.

First produce a baseline report with Windows version, WebView2 version, DPI,
monitor layout, logs, screenshots/video and timing measurements. Do not claim
Windows validation without evidence.

Then implement in this order:
P0: dock hover state machine + readable clock + active-surface-only rendering;
P1: accent/font/dock-size/opacity/always-on-top/hover-delay settings with live
preview and persistence;
P2: snap/multi-monitor, accessibility, performance polish.

Preserve data schema compatibility and docs/history. Add tests. Update
FEATURE_MATRIX, KNOWN_LIMITATIONS and TEST_REPORT. Report remaining limitations
honestly.
```

---

**پایان سند.**
