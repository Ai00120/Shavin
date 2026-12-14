# سند تحویل مهندسی پروژه Shavin Calendar

**نسخه سند:** 1.0  
**تاریخ تهیه:** 2026-12-13  
**وضعیت پروژه:** Prototype / Engineering Validation — هنوز آماده انتشار عمومی یا تجاری نیست  
**هدف سند:** انتقال کامل زمینه، معماری، وضعیت واقعی، خطاهای شناخته‌شده، تصمیم‌های فنی و نقشه راه به AI یا تیم مهندسی بعدی.

---

## 0. دستور مهم برای AI بعدی

این سند را به‌عنوان handoff اصلی پروژه بخوان. قبل از هر تغییری، ZIP نسخه 3.0.2، سورس v2.1 و Desktop HoverDock v5.1 را بررسی کن. به ادعاهای قبلی درباره «آماده بودن»، «اصلاح شدن» یا «تست موفق» بدون مشاهده خروجی واقعی ویندوز اعتماد نکن.

**اولویت مطلق:** ابتدا ثابت کن برنامه روی ویندوز کاربر واقعاً اجرا می‌شود و آیکون شناور و پاپ‌آپ قابل‌مشاهده‌اند. تا وقتی این Gate پاس نشده، توسعه تزئینات UI، امکانات جدید یا انتشار نسخه عمومی را جلو نبر.

**قواعد غیرقابل مذاکره:**

1. هیچ‌وقت فایل `ShavinCalendar.data.json` یا نسخه پشتیبان آن را حذف، بازنویسی یا بدون Backup مهاجرت نده.
2. هیچ Shortcut روی Desktop نساز. کاربر فقط اجرای خودکار از Startup ویندوز را می‌خواهد؛ Shortcut داخل Startup مجاز است.
3. نصب باید برای کاربر عادی و بدون Visual Studio یا نصب SDK توسعه‌دهنده انجام شود.
4. «Process started» را معادل «UI rendered successfully» تلقی نکن.
5. هیچ‌وقت WebView2 را قبل از `EnsureCoreWebView2Async`، `NavigationCompleted` و دریافت پیام Ready از JavaScript، آماده اعلام نکن.
6. هر Exception مهم باید قبل از نمایش پنجره و هنگام ساخت WPF/XAML نیز در Log ثبت شود.
7. هیچ متن کاربر یا داده واردشده از JSON را با `innerHTML` وارد DOM نکن. برای متن رویداد و یادداشت از `textContent` یا DOM API امن استفاده کن.
8. هیچ‌یک از تغییرات را «تست‌شده روی ویندوز» اعلام نکن، مگر خروجی Build، اجرای واقعی و نتیجه تست روی سیستم ویندوز ثبت شده باشد.
9. ابتدا ممیزی و برنامه اصلاح ارائه کن؛ سپس PR/patchهای کوچک، قابل بازبینی و با تست مشخص بساز.
10. تمام مسیرها باید مستقل از نام کاربری ویندوز و محل استخراج ZIP باشند. هیچ مسیر Desktop یا مسیر هاردکدشده در محصول نهایی مجاز نیست.

---

## 1. خلاصه اجرایی: چه محصولی در حال ساخت است؟

Shavin Calendar یک تقویم دسکتاپ فارسی و شمسی برای Windows 10/11 است که باید مثل یک ابزار دائماً در دسترس، کم‌مزاحمت و شیک روی دسکتاپ قرار بگیرد؛ نه مثل یک برنامه معمولی که هر بار کاربر مجبور باشد پنجره اصلی آن را از Start پیدا و باز کند.

### تجربه‌ای که کاربر می‌خواهد

- یک آیکون کوچک شناور در گوشه پایین سمت راست نمایشگر، مشابه نقطه اتصال Desktop HoverDock v5.1.
- کلیک روی آیکون، یک پنل تقویم شیشه‌ای را از همان نقطه به سمت بالا و چپ باز کند.
- پنل روی دسکتاپ/برنامه‌های دیگر شناور باشد و فضای کاری آن‌ها را جابه‌جا نکند.
- پاپ‌آپ به آیکون متصل بماند؛ ظاهر آن یک پنجره تصادفی در وسط صفحه نباشد.
- کلیک بیرون پاپ‌آپ، پنل را جمع کند، اما کلیک داخل پنل یا تعامل با کنترل‌های خودش نباید آن را ناخواسته ببندد.
- یک حالت تقویم کامل برای مدیریت رویدادها، یادداشت‌ها و تنظیمات وجود داشته باشد.
- پس از یک بار نصب و فعال‌سازی، با ورود کاربر به Windows به‌صورت خودکار اجرا شود.
- هیچ Shortcut روی Desktop ساخته نشود.
- فارسی با اتصال صحیح حروف، ترتیب درست RTL و فونت حرفه‌ای دیده شود.
- طراحی از نوع Premium Glassmorphism باشد: سطح نیمه‌شفاف، Acrylic واقعی سیستم در صورت پشتیبانی، Blur، سایه، لایه‌بندی دقیق، انیمیشن نرم و خوانایی بالا.
- یادداشت‌ها، رویدادها و تنظیمات نسخه قبلی حفظ شوند.

### شخصیت محصول

محصول باید حس یک ابزار دسکتاپ حرفه‌ای و مستقل را منتقل کند: کم‌حجم، سریع، همیشه در دسترس، قابل اعتماد، فارسی‌محور، با طراحی امروزی Windows. هدف صرفاً ساخت یک تقویم کارآمد نیست؛ تجربه باز و بسته شدن پنل، تایپوگرافی، کیفیت آیکون، خطاهای نصب، بازیابی داده و رفتار در چند مانیتور نیز جزئی از محصول‌اند.

---

## 2. فایل‌هایی که واقعاً بررسی شدند

چهار بسته در این بررسی استخراج و ساختار/کدهای اصلی آن‌ها بررسی شد:

| بسته | نقش | محتویات شاخص |
|---|---|---|
| `Desktop-HoverDock-v5.1.zip` | مرجع رفتار Dock و اجرای پس‌زمینه | `HoverDock.ps1`، `config.json`، `Start-Dock.vbs`، نصب/حذف Startup، Debug و README |
| `ShavinCalendar-v2.1.zip` | نسخه قدیمی تقویم و مرجع قابلیت‌ها/داده‌ها | `ShavinCalendar.py`، README فارسی، نصب و حذف AutoStart و ساخت Shortcut |
| `ShavinCalendar-3.0-WebView2.zip` | اولین بازطراحی با WebView2 | WPF، WebView2 Composition Control، HTML/CSS/JS و تست اولیه موتور تاریخ |
| `ShavinCalendar-3.0.2-WebView2-Fix.zip` | آخرین سورس در دسترس این handoff | همان معماری 3.0 با Target Framework نسخه‌بندی‌شده Windows SDK و نصب‌کننده اصلاح‌شده |

### SHA-256 بسته‌های بررسی‌شده

این Hashها برای تشخیص یکسان بودن فایل ZIP هستند. اگر فایل حتی یک بایت تغییر کند، Hash آن نیز عوض می‌شود.

| فایل | SHA-256 |
|---|---|
| `Desktop-HoverDock-v5.1.zip` | `190cebab20799c01af727375e44f23ce0441274b3ed68f1d1eaf1ce58800af3b` |
| `ShavinCalendar-v2.1.zip` | `9fac6c8d6d9ff4872af334f1658a8736c1562a5ed3bfdee9f7059a5671228e60` |
| `ShavinCalendar-3.0-WebView2.zip` | `12cca9912558ad2536010e908d3ead7fee6733985ea0323d9c30018db4ba6f8b` |
| `ShavinCalendar-3.0.2-WebView2-Fix.zip` | `24e383a8c2583ea3c8f70aea6bee1b61ef5ebcd2a300cfb2d4f7e17cf56b09a3` |

**محدودیت Hash:** SHA-256 فقط یک اثر انگشت برای یکسان بودن محتواست؛ به‌تنهایی هویت ناشر، امن بودن برنامه، معتبر بودن امضای دیجیتال یا قابل اعتماد بودن منبع را ثابت نمی‌کند. برای محصول تجاری، ZIP/Setup/EXE نهایی باید Authenticode code-sign شود و Hash فایل خروجی Release نیز در صفحه انتشار کنار همان فایل درج شود.

---

## 3. تاریخچه فنی و تصمیم‌های انجام‌شده

### 3.1 Desktop HoverDock v5.1 — مرجع تجربه شناور

این برنامه با PowerShell 5.1 و WinForms ساخته شده و وابستگی خارجی ندارد. فایل اصلی حدود 53 KB و اسکریپت آن 1282 خط است.

ویژگی‌های مهمی که از آن به‌عنوان مرجع استفاده می‌کنیم:

- اجرای مخفی با `Start-Dock.vbs` و بدون پنجره CMD/PowerShell در استفاده عادی.
- آیکون/جزیره شناور با رفتار Hover و پنل آیتم‌ها.
- قابلیت جابه‌جایی با ماوس و مگنت شدن به محدوده‌های مانیتور.
- تنظیم موقعیت و رفتار در `config.json`، از جمله `x`، `y`، اندازه، تأخیر مخفی‌شدن و Magnet.
- System Tray و منوی کنترل.
- Mutex برای جلوگیری از اجرای چند Instance.
- ثبت خطا در `dock.log` و نمایش MessageBox در خطای Fatal، حتی زمانی که برنامه مخفی اجرا شده است.
- نصب و حذف AutoStart برای کاربر جاری Windows.
- اصلاح چرخه عمر پنجره تنظیمات در نسخه 5.1؛ پنجره بعد از بسته‌شدن Dispose می‌شود تا تایمر Hover از کار نیفتد.
- ذخیره امن JSON با فایل موقت و Backup.

نکته مهم: HoverDock از WinForms و کد Native/PowerShell استفاده می‌کند. نباید فرض شود تمام جزئیات فنی آن را می‌توان بدون بازطراحی به WPF/WebView2 منتقل کرد؛ اما الگوی محصول، رفتار Dock، Startup، Logging، Single Instance و تنظیمات مانیتور باید حفظ شود.

### 3.2 ShavinCalendar v2.1 — نسخه اصلی تقویم

نسخه 2.1 یک برنامه Python/Tkinter تک‌فایلی است و در README به‌عنوان برنامه قابل‌حمل معرفی شده است. فایل اصلی `ShavinCalendar.py` حدود 102 KB است.

قابلیت‌های تعریف‌شده در این نسخه:

- تقویم هجری شمسی با تبدیل میلادی/شمسی و محاسبه سال کبیسه.
- نمایش تاریخ میلادی و قمری تقریبی.
- مناسبت‌های ثابت رسمی/فرهنگی تعریف‌شده در سورس.
- یادداشت روزانه با ذخیره خودکار.
- رویداد شخصی با افزودن و حذف.
- نشانگر مناسبت/یادداشت روی روزهای تقویم.
- فهرست رویدادها و یادداشت‌های ماه.
- پنجره اصلی، Mini Popup و Hover Island.
- جزیره قابل‌جابه‌جایی، بازشدن با Hover و بازگشت با کلیک.
- تم شب/روز، ارقام فارسی/لاتین، انتخاب فونت نصب‌شده و شفافیت پنجره‌ها.
- میانبرهای صفحه‌کلید از جمله روز/هفته/ماه، امروز و تغییر تم.
- ذخیره JSON اتمیک و Backup با پسوند `.bak`.

`DataStore` نسخه 2.1 دارای `version: 2` و بخش‌های `prefs`، `notes`، `events` و `updated` است. فایل داده در کنار اسکریپت Python نگهداری می‌شد. در نتیجه مسیر داده نسخه 2.1 با مسیر داده نسخه 3.0 متفاوت است و مهاجرت باید کنترل‌شده انجام شود.

در نسخه 2.1 بعضی امکانات ظاهری و تنظیماتی که در نسخه 3.0 هنوز وجود ندارند، از قبل پیاده‌سازی شده بودند؛ بنابراین بازطراحی WebView2 نباید به معنی حذف ناخواسته قابلیت‌ها باشد.

### 3.3 ShavinCalendar 3.0 — مهاجرت به WebView2

کاربر به‌درستی تشخیص داد که برای تایپوگرافی فارسی، RTL، انیمیشن و طراحی Glassmorphism، Tkinter محدودیت دارد. بنابراین نسخه 3.0 با جداسازی Native Host و Web UI شروع شد:

- Host: WPF / C# / .NET.
- UI: HTML + CSS + JavaScript داخل WebView2.
- ارتباط Host و UI: `CoreWebView2.WebMessageReceived` و `window.chrome.webview.postMessage`.
- فایل‌های UI در پوشه `Web` قرار دارند و با Virtual Host Mapping از `https://shavin.local/index.html` بارگذاری می‌شوند.
- پنجره WPF بدون قاب و Transparent است.
- کنترل انتخاب‌شده در سورس فعلی `WebView2CompositionControl` است.
- حالت‌ها در یک Native Window مدیریت می‌شوند: `dock`، `popup` و `full`.
- داده‌ها به مسیر LocalAppData منتقل شده‌اند.

### 3.4 خطای واقعی نسخه 3.0 و اصلاح 3.0.2

کاربر در Event Viewer این خطا را گزارش کرد:

```text
System.IO.FileNotFoundException:
Could not load file or assembly
'Microsoft.Windows.SDK.NET, Version=10.0.17763.10'

at Microsoft.Web.WebView2.Wpf.WebView2CompositionControl.TryInitializeD3DImage()
```

Exception code در Event Viewer برابر `0xe0434352` بود که در این مورد فقط پوسته خطای مدیریت‌شده .NET است؛ علت اصلی همان `FileNotFoundException` است.

در سورس اولیه Target Framework چنین بود:

```xml
<TargetFramework>net8.0-windows</TargetFramework>
```

در بسته 3.0.2 به این شکل تغییر داده شد:

```xml
<TargetFramework>net8.0-windows10.0.17763.0</TargetFramework>
<SupportedOSPlatformVersion>10.0.17763.0</SupportedOSPlatformVersion>
```

پس از این تغییر، کاربر خروجی Restore و Publish موفق فرستاد. Build روی ماشین کاربر با SDK نسخه `8.0.428` انجام شده است.

**وضعیت تأیید:** خطای Build/Restore قبلی برطرف شده و پردازش با PID `22080` شروع شده است. اما کاربر هنوز در آخرین وضعیت، نمایش واقعی Dock و پاپ‌آپ را تأیید نکرده است. بنابراین رفع قطعی خطای Runtime، نمایش UI و رفتار WebView2 هنوز باز است.

---

## 4. وضعیت واقعی فعلی نسخه 3.0.2

### 4.1 آنچه از خروجی نصب کاربر تأیید شده است

آخرین خروجی ارسالی کاربر:

```text
Restored ... ShavinCalendar.csproj
ShavinCalendar -> ... net8.0-windows10.0.17763.0\win-x64\ShavinCalendar.dll
ShavinCalendar -> ...\publish\
Installed to: C:\Users\hamed\AppData\Local\Programs\ShavinCalendar
Startup entry: C:\Users\hamed\AppData\Roaming\Microsoft\Windows\Start Menu\Programs\Startup\Shavin Calendar.lnk
Shavin Calendar process started (PID 22080).
Shavin Calendar 3.0 installed successfully.
```

این موارد نشان می‌دهد:

- NuGet Restore کامل شده است.
- Build و Publish خروجی تولید کرده‌اند.
- فایل‌ها به مسیر نصب کاربر کپی شده‌اند.
- Shortcut داخل Startup کاربر ساخته شده است.
- Process حداقل در لحظه گزارش، آغاز شده است.

### 4.2 آنچه هنوز تأیید نشده است

- نمایش آیکون شناور در گوشه پایین راست.
- بارگذاری موفق `index.html` و دریافت پیام Ready از JavaScript.
- باز و بسته شدن Popup با کلیک Dock.
- کلیک بیرون و رفتار Light-Dismiss.
- کارکرد Settings در هر دو حالت Popup و Full.
- Drag واقعی پنل/آیکون و ذخیره موقعیت.
- ذخیره و بازیابی یادداشت و رویداد پس از Restart.
- عملکرد پس از Restart کامل Windows از مسیر Startup.
- عملکرد در DPI و چند مانیتور.
- عدم اجرای چند Instance هم‌زمان.
- اجرای پاک پس از حذف/نصب مجدد.

**بنابراین عبارت «installed successfully» فعلاً فقط موفقیت نصب و شروع Process را نشان می‌دهد؛ Release Gate محصول پاس نشده است.**

### 4.3 مسیرهای فعلی روی سیستم کاربر

| هدف | مسیر |
|---|---|
| برنامه نصب‌شده | `%LOCALAPPDATA%\Programs\ShavinCalendar` |
| داده‌های کاربر | `%LOCALAPPDATA%\ShavinCalendar\ShavinCalendar.data.json` |
| پوشه WebView2 User Data | `%LOCALAPPDATA%\ShavinCalendar\WebView2` |
| Log برنامه (در صورت رسیدن به کد Log) | `%LOCALAPPDATA%\ShavinCalendar\ShavinCalendar.log` |
| Log نصب‌کننده در بسته 3.0.2 | `%LOCALAPPDATA%\ShavinCalendar\Install.log` |
| Startup کاربر جاری | `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\Shavin Calendar.lnk` |

فایل `ShavinCalendar.data.json` در مسیر داده باید حفظ شود. حذف برنامه نباید این فایل یا Backupها را حذف کند، مگر اینکه کاربر صریحاً گزینه حذف داده را انتخاب کند.

---

## 5. معماری فعلی سورس 3.0.2

### 5.1 ساختار فایل‌ها

```text
ShavinCalendar-3.0.2/
├── App.xaml
├── App.xaml.cs
├── MainWindow.xaml
├── MainWindow.xaml.cs
├── ShavinCalendar.csproj
├── app.manifest
├── VERSION.txt
├── Install-ShavinCalendar.cmd
├── Install-ShavinCalendar.ps1
├── Uninstall-ShavinCalendar.cmd
├── Uninstall-ShavinCalendar.ps1
├── PATCH-NOTES-3.0.2.txt
├── README_FA.md
├── Web/
│   ├── index.html
│   ├── style.css
│   ├── app.js
│   └── app.ico
└── tests/
    └── calendar-engine.test.js
```

### 5.2 لایه Native Host

`MainWindow.xaml` یک پنجره WPF بدون قاب، Transparent، Topmost و بدون حضور در Taskbar در حالت Dock ایجاد می‌کند. اندازه اولیه 72×72 است و کنترل WebView2CompositionControl کل پنجره را می‌پوشاند.

`MainWindow.xaml.cs` مسئول این موارد است:

- ایجاد WebView2 Environment در پوشه User Data.
- Set Virtual Host Mapping برای محتوای `Web`.
- دریافت پیام‌های JavaScript.
- Load و Save فایل JSON.
- ساخت NotifyIcon و منوی Tray.
- تغییر اندازه/حالت پنجره.
- قراردادن پنجره در پایین راست WorkArea.
- شکل‌دهی Native Window با `CreateRoundRectRgn` و `SetWindowRgn`.
- بستن برنامه و Dispose کردن NotifyIcon.

### 5.3 لایه Web UI

`Web/index.html` شامل سه بخش اصلی است:

- `#dock`: دکمه/آیکون شناور.
- `#popup`: تقویم کوچک متصل به Dock.
- `#full`: تقویم کامل و پنل مدیریت روز.

درون Full، کارت Settings و در بیرون Full، Event Modal تعریف شده است.

`Web/style.css` از متغیرهای رنگ، گرادیان نیمه‌شفاف، `backdrop-filter`، سایه، Border و Radius استفاده می‌کند. فونت در CSS به شکل زیر تعریف شده است:

```css
font-family: Vazirmatn, "Segoe UI", Tahoma, sans-serif;
```

اما فایل فونت Vazirmatn در ZIP فعلی وجود ندارد. بنابراین استفاده از آن وابسته به نصب بودن فونت روی ویندوز کاربر است.

`Web/app.js` شامل الگوریتم تاریخ شمسی، ساخت شبکه 42 سلولی، تاریخ امروز، مناسبت‌های ثابت، رویداد شخصی، یادداشت و ارتباط با Native Host است.

### 5.4 قرارداد پیام Web ↔ Native

پیام‌های فعلی مهم:

| Action | جهت | هدف |
|---|---|---|
| `load` | Web → Host | درخواست بارگذاری داده |
| `save` | Web → Host | ذخیره داده JSON |
| `mode` | Web → Host | تغییر حالت Dock/Popup/Full |
| `close` | Web → Host | بازگشت به Dock |
| `exit` | Web → Host | خروج کامل |

توابع سمت Web:

- `window.receiveData(raw)`
- `window.saveConfirmed(ok)`
- `window.hostModeChanged(mode)`

این قرارداد هنوز نسخه‌بندی‌شده، Schema-validated و به‌صورت Formal API مستند نشده است. قبل از افزودن قابلیت‌ها، یک `bridge protocol v1` تعریف شود.

---

## 6. ایرادهای قطعی و ضعف‌های مهندسی که از سورس مشاهده شدند

موارد این بخش از بازبینی ZIP واقعی 3.0.2 به دست آمده‌اند؛ این‌ها صرفاً حدس طراحی نیستند.

### P0 — ترتیب راه‌اندازی WebView2 و اعلام Ready

در `OnLoaded` فعلی:

```csharp
Browser.Source = new Uri("https://shavin.local/index.html");
_ready = true;
SetupTray();
PlaceDock();
ApplyWindowRegion("dock");
```

کد بعد از تنظیم `Source` منتظر `NavigationCompleted` نمی‌ماند و منتظر پیام Ready از JavaScript هم نیست. بنابراین Native Host ممکن است پنجره را به شکل Dock محدود کند در حالی که صفحه هنوز بارگذاری/رندر نشده است.

**راه‌حل لازم:**

1. ثبت `NavigationStarting`، `ContentLoading`، `DOMContentLoaded` و `NavigationCompleted`.
2. تنها بعد از `NavigationCompleted.IsSuccess` یک handshake از Web UI دریافت شود.
3. JavaScript پس از آماده‌شدن DOM، Calendar Engine، Event handlers و Data bridge پیام `ready` بفرستد.
4. Host تا قبل از Ready پنجره را در حالت Startup/Splash ساده و قابل‌مشاهده نگه دارد؛ سپس Dock mode را اعمال کند.
5. در صورت Timeout، Retry کنترل‌شده و پیام خطای واضح ارائه شود.
6. هر مرحله زمان‌گذاری و در Log ثبت شود.

### P0 — Exceptionهای قبل از Loaded Log نمی‌شوند

`App.xaml.cs` فعلی فقط یک کلاس خالی است و `App.xaml` از `StartupUri="MainWindow.xaml"` استفاده می‌کند. لاگ برنامه در `MainWindow.Log()` است و بیشتر در Catchهای `OnLoaded` و `OnWebMessage` فراخوانی می‌شود.

اما Stack Trace کاربر نشان داد خطا هنگام Layout/ApplyTemplate و اجرای `WebView2CompositionControl.TryInitializeD3DImage()` رخ داده است. این خطا قبل از اجرای `OnLoaded` اتفاق می‌افتد. به همین دلیل ممکن است `ShavinCalendar.log` ساخته نشود.

**راه‌حل لازم:**

- حذف `StartupUri` و ساخت پنجره از طریق چرخه Startup صریح در `App.OnStartup`.
- ثبت `Application.DispatcherUnhandledException`.
- ثبت `AppDomain.CurrentDomain.UnhandledException`.
- ثبت `TaskScheduler.UnobservedTaskException`.
- ساخت مسیر Log پیش از ساخت Window و XAML.
- نمایش Dialog خطای قابل فهم و ارائه دکمه Open Log Folder.
- ثبت نسخه برنامه، نسخه WebView2 Runtime، Windows Build، DPI، مسیر اجرا، مرحله شکست و StackTrace.
- Log نباید شامل متن یادداشت‌های کاربر باشد.

### P0 — Single Instance وجود ندارد

HoverDock از Mutex استفاده می‌کند، اما در `MainWindow.xaml.cs` نسخه 3.0.2 هیچ Mutex یا Single-instance coordinator وجود ندارد.

دو اجرای هم‌زمان می‌توانند:

- دو Dock نشان دهند.
- هم‌زمان به JSON بنویسند.
- به یک WebView2 User Data folder دسترسی داشته باشند.
- تجربه Startup غیرقابل پیش‌بینی ایجاد کنند.

**راه‌حل:** Mutex نام‌دار برای Current User (با ACL مناسب) و ارسال پیام Activate به Instance اول؛ اجرای دوم باید صرفاً پنجره موجود را فعال کند.

### P0 — اشکال امنیتی در ساخت Event DOM

در `app.js` عنوان رویداد کاربر از داده ذخیره‌شده وارد `innerHTML` می‌شود. برای نمونه Event title در `renderSelected()` و Event list با Template String ساخته می‌شود.

چون عنوان رویداد می‌تواند از فایل JSON واردشده نیز برسد، یک رشته HTML/JavaScript مخرب می‌تواند داخل WebView2 اجرا شود.

**راه‌حل:** تمام متن‌های کاربر با `textContent` و ساخت DOM امن درج شوند؛ هیچ Event/Note import شده‌ای نباید با `innerHTML` رندر شود. CSP محدودکننده نیز اضافه شود.

### P0 — بررسی Origin پیام‌های WebView2 وجود ندارد

در `OnWebMessage` پیام دریافت می‌شود و فقط بر اساس `action` پردازش می‌گردد. Origin/Source پیام با `https://shavin.local` مقایسه نمی‌شود.

**راه‌حل:**

- فقط Origin محلی مورد انتظار مجاز باشد.
- Navigation به URLهای خارجی مسدود یا با تأیید صریح و خارج از WebView باز شود.
- `NewWindowRequested` و Download و Permissionها کنترل شوند.
- ورودی هر Action با Schema، طول رشته، اندازه JSON و مجازبودن حالت Validate شود.
- از اجرای Script با داده خام یا رشته‌های concat شده اجتناب شود.

### P1 — Settings در Popup به والد مخفی متصل است

در `index.html` عنصر `#settings` داخل `#full` قرار دارد. اما دکمه `#settingsBtn` در Popup تابع `showSettings()` را اجرا می‌کند که فقط `hidden` را از `#settings` برمی‌دارد.

وقتی mode برابر Popup است، کل والد `#full` همچنان hidden است؛ بنابراین Settings از Popup قابل مشاهده نیست.

**راه‌حل:** Settings dialog را در Root مشترک و خارج از `#full` منتقل کن یا Dialog مستقل مشترک بساز که از Popup و Full قابل فراخوانی باشد.

### P1 — Drag-zone فقط ظاهر دارد

در Header کلاس `drag-zone` و cursor: grab تعریف شده، اما در `app.js` هیچ Handler برای drag و ارسال درخواست Drag به Host وجود ندارد؛ در `MainWindow.xaml.cs` نیز handler لازم برای جابه‌جایی پنجره تعریف نشده است.

در نتیجه پنل صرفاً ظاهر Drag دارد و رفتار واقعی جابه‌جایی آن از سورس فعلی پشتیبانی نمی‌شود.

**راه‌حل:** قرارداد مشخص `beginWindowDrag` تعریف شود؛ Drag فقط از Header مشخص انجام شود، نه از دکمه‌ها و سلول‌های تقویم. موقعیت در تنظیمات ذخیره شود.

### P1 — Popup از دست دادن Focus را بیش از حد کلی تفسیر می‌کند

در Constructor، رویداد `Deactivated` وقتی پنجره در حالت غیر Full و Height>100 است، فوراً `SetMode("dock")` را اجرا می‌کند.

این می‌تواند رفتار Light-Dismiss را ایجاد کند، اما ممکن است با بازشدن File Dialog، کلیک روی پنجره فرزند، Context Menu یا انتقال Focus لازم نیز Popup را ببندد.

**راه‌حل:** رفتار outside-click باید آگاه از پنجره‌های Owned، Modal و Context menu باشد. تست لازم: کلیک روی روز، افزودن رویداد، بازکردن Settings، نوشتن متن، انتخاب ماه، کلیک داخل کنترل‌ها، کلیک بیرون و بازگشت Focus.

### P1 — هندسه و مانیتور در Host ساده‌سازی شده است

`PlaceDock()` صرفاً از `SystemParameters.WorkArea` استفاده می‌کند و Dock را به سمت راست/پایین WorkArea قرار می‌دهد. در سورس فعلی Position user-defined، Magnet، تشخیص مانیتور هدف یا ذخیره Position وجود ندارد.

این نسبت به HoverDock v5.1 که از `Screen.FromPoint`، WorkingArea و تنظیمات X/Y استفاده می‌کند، عقب‌گرد است.

**راه‌حل:**

- تعیین مانیتور هدف از موقعیت قبلی/مکان Pointer/نمایشگر اصلی.
- استفاده از WorkingArea همان Monitor.
- Position به‌صورت مختصات نرمال‌شده یا مختصات DIP همراه Device ID ذخیره شود.
- در تغییر DPI، تغییر رزولوشن، Sleep/Resume و جداشدن مانیتور، موقعیت دوباره Clamp شود.
- حالت‌های Dock/Popup در تمام لبه‌ها و Taskbarهای مختلف آزمایش شوند.

### P1 — تنظیمات و قابلیت‌های نسخه 2.1 کامل منتقل نشده‌اند

نسخه 2.1 انتخاب فونت، شفافیت پنجره‌ها، تنظیمات دقیق‌تر جزیره و Popup، میانبرهای بیشتر، فهرست ماهانه و رفتار Drag را در README و سورس دارد. نسخه 3.0.2 فعلاً در UI تنظیمات به تم شب/روز و ارقام فارسی/لاتین محدود است.

حفظ داده‌های قدیمی در JSON لزوماً به معنی حفظ تمام قابلیت‌ها نیست. بخشی از تنظیمات قدیمی ممکن است در JSON بماند، ولی UI جدید از آن‌ها استفاده نکند.

### P1 — نسخه محصول در چند جا یکسان نیست

در بسته 3.0.2:

- نام ZIP نسخه `3.0.2` است.
- `VERSION.txt` هنوز `3.0.0` را نمایش می‌دهد.
- عنوان نصب‌کننده `Shavin Calendar 3.0` است.
- `ShavinCalendar.csproj` دارای Version/AssemblyVersion/FileVersion صریح نیست.
- Event Viewer نسخه EXE را `1.0.0.0` گزارش کرده است.
- `VERSION.txt` پلتفرم را Windows 10 1903+ اعلام می‌کند، در حالی که TFM با `10.0.17763.0` شروع می‌شود؛ حداقل نسخه پشتیبانی‌شده باید یکسان و با ماتریس تست واقعی تثبیت شود.

**راه‌حل:** یک منبع واحد نسخه تعریف شود؛ مثلاً `Directory.Build.props` یا MSBuild property و همه ProductVersion، AssemblyVersion، FileVersion، PackageVersion، UI و Installer از آن تولید شوند. نسخه‌های بعدی Semantic Versioning باشند.

### P2 — تست موتور تاریخ ضعیف است

فایل `tests/calendar-engine.test.js` یک حلقه round-trip نمونه‌ای برای سال‌های میلادی با گام 5 و ماه‌های مختلف دارد، سپس نتیجه را با `console.log` چاپ می‌کند. Assertion واقعی یا Test Runner دیده نمی‌شود؛ در صورت خطا ممکن است Process با Exit Code موفق خارج شود.

**راه‌حل:** Node test runner یا Vitest با assertion و golden fixtures استفاده شود. تمام روزهای یک بازه بلند تست شوند؛ به‌خصوص نوروز، اسفند کبیسه، مرز ماه، تبدیل رفت‌وبرگشت، روز هفته، روزهای ماه مجاور و تغییر سال.

### P2 — ذخیره‌سازی نیازمند سخت‌گیری بیشتر است

نقاط مثبت فعلی:

- مسیر داده در LocalAppData مستقل از مسیر نصب است.
- فایل موقت و Backup ساخته می‌شود.
- Replace از مسیر فایل موقت انجام می‌شود.
- خطای ذخیره به JavaScript اعلام می‌شود.

ضعف‌ها:

- اعتبارسنجی Schema و مهاجرت نسخه داده رسمی نیست.
- اگر فایل اصلی و Backup هر دو خراب باشند، پیام خطای قابل فهم به کاربر داده نمی‌شود.
- اندازه، نوع و طول داده‌ها محدود نشده‌اند.
- در اجرای دو Instance امکان Race و overwrite وجود دارد.
- Export/Import و Restore از Backup در UI وجود ندارد.

**راه‌حل:** Data Schema versioned، Validation، Migration، فایل Backup چرخشی، Export/Import و single-writer طراحی شود.

---

## 7. مقایسه قابلیت‌های v2.1 و v3.0.2

| قابلیت | v2.1 | v3.0.2 فعلی | وضعیت |
|---|---|---|---|
| تقویم شمسی | دارد | دارد | منتقل شده، تست کامل لازم است |
| تبدیل میلادی/شمسی | دارد | دارد | تست پوشش‌دهی ضعیف است |
| تاریخ قمری | محاسبه تقریبی | `Intl` با تقویم Umm al-Qura تقریبی | تفاوت الگوریتم؛ نیازمند توضیح و تست |
| مناسبت‌های ثابت | دارد | دارد | مجموعه ثابت مشابه، نیازمند بازبینی رسمی |
| مناسبت‌های قمری متغیر | کامل/مورد اتکا نیست | وجود دیتاست سالانه در سورس فعلی دیده نمی‌شود | شکاف محصول |
| یادداشت روز | دارد | دارد | داده حفظ می‌شود؛ UI نیازمند تست |
| افزودن/حذف رویداد | دارد | دارد | ویرایش رویداد در v3 نیست |
| نشانگر روزهای دارای محتوا | دارد | دارد | منتقل شده |
| فهرست رویدادهای ماه | دارد | در UI فعلی دیده نمی‌شود | Regression |
| تم شب/روز | دارد | دارد | منتقل شده، فقط دو حالت |
| ارقام فارسی/لاتین | دارد | دارد | منتقل شده |
| انتخاب فونت | دارد | ندارد | Regression |
| شفافیت قابل تنظیم | دارد | ندارد | Regression |
| Hover Island | دارد | Dock ساده کلیکی | رفتار Hover نسخه قبل منتقل نشده |
| جابه‌جایی جزیره | دارد | در کد فعلی دیده نمی‌شود | Regression |
| Drag پنجره کوچک | دارد | فقط ظاهر drag-zone | Regression |
| Popup کوچک | دارد | دارد | رفتار و Light-Dismiss تست نشده |
| Startup | دارد | دارد | مسیر جدید مناسب است؛ نصب تجاری نیست |
| میانبرهای صفحه‌کلید | گسترده‌تر | محدود به Esc/PageUp/PageDown/T | Regression |
| Single Instance | در HoverDock الگو دارد | در Calendar v3 دیده نمی‌شود | نیازمند پیاده‌سازی |
| پشتیبان و بازیابی | دارد | Backup پایه دارد | نیازمند Restore UI و تست Crash |

**نتیجه:** بازنویسی WebView2 باید کیفیت نمایش را بالا ببرد، نه اینکه در ازای آن امکانات نسخه 2.1 حذف شوند. یک Feature Parity Checklist برای هر PR اجباری باشد.

---

## 8. بررسی طراحی بصری و تجربه کاربری

### 8.1 وضعیت فعلی

CSS نسخه 3.0.2 از Gradient، Alpha، Border نیمه‌شفاف، Shadow و `backdrop-filter: blur(28px)` استفاده می‌کند. این پایه برای Glassmorphism داخل سطح برنامه خوب است، اما محصول هنوز از نظر Design System، Typography، Layout، Native Backdrop و کنترل‌های UX به سطح محصول تجاری نرسیده است.

### 8.2 نکته مهم درباره Glassmorphism واقعی

`backdrop-filter` یک افکت CSS روی محتوای پشت یک عنصر در رندر همان صفحه است؛ نباید فرض کرد که به‌تنهایی تصویر واقعی دسکتاپ یا پنجره‌های پشت برنامه را Blur می‌کند.

برای افکت شیشه‌ای واقعی دسکتاپ در Windows 11، باید از System Backdrop خود Windows مثل Desktop Acrylic استفاده شود. Microsoft می‌گوید Desktop Acrylic برای پنجره‌ها و سطوح گذرا مثل Flyout مناسب است. در Windows 10 یا Remote Desktop/VM/سخت‌افزار محدود، باید Fallback رنگی و خوانا داشته باشیم.

**معماری بصری پیشنهادی:**

- Native window/backdrop: Acrylic واقعی سیستم یا fallback کنترل‌شده.
- WebView2: محتوای شفاف و بدون Background مات روی آن.
- Card surfaces: Alpha و Border داخلی CSS؛ از چند لایه Acrylic پشت سر هم استفاده نشود.
- Full window: در صورت نیاز Mica یا سطح تیره/روشن پایدار؛ Popup: Desktop Acrylic.
- در صورت قطع پشتیبانی Backdrop، UI باید همچنان خوانا و زیبا باشد.

### 8.3 تایپوگرافی فارسی

مشکل فونت یکی از ضعف‌های مهم است. CSS فقط `Vazirmatn` را در اولویت گذاشته، ولی فونت داخل بسته نیست. اگر سیستم کاربر آن را نصب نداشته باشد، مرورگر به Segoe UI یا Tahoma می‌رود.

اقدامات لازم:

1. انتخاب Vazirmatn یا یک فونت فارسی مناسب دارای مجوز استفاده مجدد؛ بررسی و همراه‌کردن License متناظر.
2. بسته‌بندی WOFF2 به‌صورت Local و تعریف `@font-face`.
3. وزن‌های 400، 500، 600، 700 و در صورت نیاز 800.
4. اعداد فارسی/لاتین باید در همه مؤلفه‌ها یکسان و قابل تنظیم باشند.
5. متن فارسی، اعداد، علائم، پرانتز و تاریخ‌های ترکیبی باید در RTL/LTR مستقل تست شوند.
6. ارتفاع Line-height و Baseline در دکمه، روزهای هفته، ماه و ساعت یکسان و حرفه‌ای شود.
7. قابلیت Zoom/Scale و فونت جایگزین قابل تنظیم در Settings قرار گیرد.

در CSS فعلی بعضی متن‌ها بسیار کوچک‌اند؛ مثلاً روزهای هفته حدود 9px، روز میلادی داخل سلول حدود 7px و Sub-date حدود 9px در Popup. این اعداد برای استفاده روزمره و مانیتورهای با DPI بالا مناسب نیستند.

**پیشنهاد اندازه‌ها برای شروع طراحی:**

| عنصر | بازه پیشنهادی اولیه |
|---|---:|
| عنوان اصلی Popup | 15–17px |
| ساعت | 21–24px |
| روزهای هفته | 10–12px |
| عدد روز | 15–18px |
| تاریخ معادل میلادی | 9–10px، با کنتراست کافی |
| عنوان/متن رویداد | 11–13px |
| متن راهنما | حداقل 10–11px |

این اعداد نقطه شروع‌اند و باید روی DPIهای مختلف و با فونت نهایی بصری تنظیم شوند؛ معیار نهایی خوانایی است، نه صرفاً رعایت عدد.

### 8.4 Design System مورد نیاز

قبل از بازطراحی CSS، Tokens تعریف شوند:

- Color: `surface`, `surfaceElevated`, `textPrimary`, `textSecondary`, `muted`, `accent`, `danger`, `holiday`, `event`, `note`, `border`.
- Spacing: 4/8/12/16/20/24/32.
- Radius: کوچک، کنترل، Card، Popup.
- Shadow: کم‌عمق برای Card و عمیق برای Popup.
- Typography: Scale مشخص و وزن‌های فونت.
- Motion: Duration و Easing یکپارچه.
- Focus: حالت Keyboard Focus قابل رؤیت.
- Density: Compact/Comfortable در صورت نیاز.

### 8.5 چیدمان پیشنهادی Popup

- پنل از نقطه دکمه شناور به بالا و چپ باز شود.
- Dock یک دکمه کوچک و مشخص باشد؛ از آیکون تقویم واضح و زبان بصری نزدیک به Dock مرجع استفاده شود، نه مربع آبی عمومی بدون شخصیت.
- Popup حدود 360 تا 420 پیکسل عرض، با ارتفاع متناسب با WorkArea و DPI باشد؛ مقدار ثابت 410×650 نباید روی همه نمایشگرها تحمیل شود.
- Header: ساعت و تاریخ شمسی، کنترل ماه قبل/بعد، دکمه بستن.
- Calendar: 7 ستون، RTL، شنبه تا جمعه، روز جاری، انتخاب، مناسبت، یادداشت و روزهای ماه مجاور.
- Selected-day Summary: خلاصه مناسبت‌ها و رویدادها.
- Quick Note: ویرایش یادداشت روز انتخاب‌شده با نمایش وضعیت ذخیره.
- Footer: امروز، بازکردن Full، تنظیمات.
- Settings باید از خود Popup نیز واقعاً باز شود.
- Tooltip و Accessible Name برای آیکون‌ها.

### 8.6 پنجره Full

- Header حرفه‌ای با نام و نسخه محصول.
- نوار ناوبری ماه/سال و دکمه امروز.
- تقویم اصلی با سلول‌های خوانا و حداکثر اطلاعات مفید.
- پنل سمت چپ/راست برای تاریخ انتخاب‌شده، رویدادها و یادداشت.
- فهرست رویدادهای ماه/آینده.
- تنظیمات مستقل و قابل اسکرول.
- پنجره در نمایشگر کوچک به‌صورت Responsive و با Scroll مناسب.
- عنوان و وضعیت ذخیره باید از همه جا قابل فهم باشند.

---

## 9. معماری پیشنهادی برای نسخه تجاری

### 9.1 اصل معماری

WebView2 فقط موتور UI/Browser است، نه جایگزین همه منطق و اجزای Native. Windows باید مالک پنجره، موقعیت، Startup، Tray، Single Instance، Backdrop، Storage و Lifecycle باقی بماند. Web UI مسئول Render و تعاملات روزمره باشد.

### 9.2 ساختار منطقی هدف

```text
ShavinCalendar/
├── src/
│   ├── ShavinCalendar.Host/        # Native Windows shell
│   │   ├── App lifecycle
│   │   ├── DockWindow / PopupWindow / MainWindow
│   │   ├── Backdrop + DPI + Multi-monitor
│   │   ├── Startup + Tray + Single instance
│   │   ├── WebView2 bootstrap + Navigation policy
│   │   ├── Diagnostics + Logging
│   │   └── Secure WebMessage bridge
│   ├── ShavinCalendar.Core/        # Calendar/date/domain/data
│   │   ├── Jalali engine
│   │   ├── Gregorian conversion
│   │   ├── Hijri provider (explicitly approximate or sourced)
│   │   ├── Holiday provider/year datasets
│   │   ├── Event/Note models
│   │   ├── Storage + migrations + backup
│   │   └── Validation
│   └── ShavinCalendar.Web/         # Web UI
│       ├── TypeScript source
│       ├── HTML shell
│       ├── CSS design tokens
│       ├── Components
│       ├── Fonts (local)
│       └── Build output copied to Host
├── tests/
│   ├── ShavinCalendar.Core.Tests/
│   ├── Web.UnitTests/
│   ├── Web.E2E/
│   └── Windows.Integration/
├── installer/
│   ├── installer project
│   ├── runtime bootstrapper
│   └── release scripts
├── docs/
│   ├── ARCHITECTURE.md
│   ├── DATA_SCHEMA.md
│   ├── TEST_PLAN.md
│   ├── RELEASE.md
│   └── PRIVACY.md
└── README.md
```

این ساختار یک مقصد پیشنهادی است؛ لازم نیست همه پوشه‌ها در اولین PR ساخته شوند. ابتدا Gate اجرای واقعی و اصلاح P0 انجام شود.

### 9.3 انتخاب Host: WPF فعلی یا WinUI 3؟

WebView2 را حفظ کن، اما Host را با توجه به نیاز واقعی انتخاب کن.

**گزینه A — WPF + WebView2:**

- مزیت: سورس فعلی و مقدار زیادی از C# حفظ می‌شود.
- مزیت: برای ابزار دسکتاپ کوچک و پنجره‌های سفارشی انعطاف‌پذیر است.
- خطر: شفافیت، Acrylic، WebView2 Composition، Native region و DPI نیازمند تست دقیق‌اند.
- `WebView2CompositionControl` در WPF برای رفع مسئله Airspace طراحی شده است، اما به دلیل شیوه رندر Composition ممکن است نرخ فریم پایین‌تری از کنترل عادی داشته باشد. برای یک تقویم ثابت احتمالاً قابل قبول است، اما انیمیشن‌ها باید Benchmark شوند.

**گزینه B — WinUI 3 / Windows App SDK + WebView2:**

- مزیت: مسیر مدرن‌تر Windows، System Backdrop و Desktop Acrylic مستقیم‌تر در مدل UI ویندوز.
- مزیت: تجربه Fluent و رفتار پنجره/Popup بومی‌تر.
- خطر: مهاجرت Host و سیستم Deployment به Windows App SDK کار بیشتری می‌خواهد.
- باید هزینه بسته‌بندی Windows App Runtime و انتخاب MSIX یا Unpackaged Deployment ارزیابی شود.

**تصمیم پیشنهادی:** قبل از مهاجرت کامل، یک Spike کوچک بساز که فقط این موارد را آزمایش کند: Dock شناور، Popup متصل، WebView2 شفاف، Desktop Acrylic واقعی، کلیک بیرون، Drag، DPI و Startup. اگر WPF با CompositionControl پایدار و باکیفیت کار کرد، از مهاجرت غیرضروری پرهیز کن. اگر Acrylic و Lifecycle در WPF شکننده ماند، WinUI 3 را به‌عنوان Host اصلی انتخاب کن.

### 9.4 Desktop Acrylic و Windows Backdrop

برای Windows 11، Desktop Acrylic یک پنجره/سطح گذرا را به شکل شیشه مات نشان می‌دهد. در Windows App SDK/WinUI 3، `DesktopAcrylicBackdrop` برای Window و برخی سطوح Popup/Flyout قابل استفاده است. Mica بیشتر برای پنجره اصلی بلندمدت مناسب است. در Windows 10، Remote Desktop یا سیستم فاقد شرایط گرافیکی، Fallback لازم است.

CSS `backdrop-filter` می‌تواند برای Blur بین لایه‌های HTML داخل Web UI مفید باشد، اما به‌تنهایی تضمین Desktop Acrylic واقعی نیست.

---

## 10. ارتقای وابستگی‌ها و ابزار توسعه

### 10.1 وضعیت وابستگی فعلی

در `ShavinCalendar.csproj` نسخه فعلی این است:

```xml
<PackageReference Include="Microsoft.Web.WebView2" Version="1.0.3351.48" />
```

همچنین Target Framework فعلی هنوز .NET 8 است:

```xml
<TargetFramework>net8.0-windows10.0.17763.0</TargetFramework>
```

### 10.2 .NET 8 دیگر انتخاب مناسبی برای Release جدید نیست

طبق سیاست پشتیبانی رسمی Microsoft، پشتیبانی .NET 8 در **10 نوامبر 2026** پایان یافته است. در تاریخ این سند، 13 دسامبر 2026، .NET 8 دیگر در دوره پشتیبانی نیست. .NET 10 یک LTS فعال است و پشتیبانی آن تا **14 نوامبر 2028** ادامه دارد؛ آخرین Patch ثبت‌شده در سیاست رسمی هنگام تهیه سند 10.0.16 در 8 دسامبر 2026 است.

**پیشنهاد:** برای Release عمومی بعدی، پس از یک Spike سازگاری، Target به `.NET 10 LTS` منتقل شود. .NET 11 فعلاً STS است؛ برای محصولی که می‌خواهیم پشتیبانی طولانی داشته باشد، .NET 10 LTS انتخاب محافظه‌کارانه‌تری است.

### 10.3 WebView2 SDK

NuGet در تاریخ بررسی این سند، Stable نسخه `1.0.4370.26` را نشان می‌دهد؛ بسته فعلی سورس `1.0.3351.48` است. نسخه `1.0.4438` در فهرست به‌صورت Pre-release دیده می‌شود.

**پیشنهاد:** نسخه Stable جدید را در یک Branch/Spike ارتقا بده، نه مستقیم روی شاخه اصلی. Release را به Pre-release وابسته نکن. بعد از ارتقا تست startup، navigation، CompositionControl، transparency، bridge و runtime compatibility انجام شود.

### 10.4 ابزارهای پیشنهادی

| ابزار | استفاده |
|---|---|
| .NET 10 LTS SDK | Build و Publish Host |
| Visual Studio یا VS Code + C# Dev Kit | توسعه و Debug Native Host |
| Microsoft.Web.WebView2 NuGet | SDK کنترل WebView2 |
| Microsoft Edge WebView2 Evergreen Runtime | Browser Runtime روی سیستم کاربر |
| Node.js LTS | تست و Build Web UI |
| TypeScript | کاهش خطاهای UI و قراردادهای داده |
| Vite یا ابزار Build سبک | Bundle کردن Web UI به خروجی محلی |
| Playwright | تست DOM، UI، keyboard و flowها در Web layer |
| .NET Test SDK + xUnit/NUnit | تست Core و DataStore |
| Windows App Driver/UI Automation یا تست دستی برنامه‌ریزی‌شده | Smoke/E2E Native Windows |
| Git + GitHub Actions Windows Runner | نسخه‌بندی و CI روی Windows |
| Inno Setup یا WiX Toolset | بسته نصب حرفه‌ای |
| Authenticode Code Signing | امضای دیجیتال Setup و EXE |
| Windows Event Viewer + Log فایل برنامه | عیب‌یابی Runtime |

از نصب Node یا SDK روی سیستم نهایی کاربر برای Build محصول استفاده نشود؛ این ابزارها فقط برای توسعه/CI هستند.

---

## 11. نصب، Startup و انتشار تجاری

### 11.1 ضعف رویکرد نصب‌کننده فعلی

نصب‌کننده فعلی `Install-ShavinCalendar.ps1` روی سیستم کاربر این کارها را انجام می‌دهد:

1. بررسی وجود `dotnet` و SDK نسخه 8.
2. در صورت نبود، تلاش برای نصب SDK با winget.
3. جست‌وجوی WebView2 Runtime با پیمایش مسیرهای Program Files و LocalAppData.
4. در صورت نبود، دانلود Bootstrapper و اجرای Silent Install.
5. تلاش برای مهاجرت JSON قدیمی یا بازکردن File Picker.
6. اجرای `dotnet publish` روی سیستم کاربر.
7. پاک‌کردن محتوای مسیر نصب قبلی و کپی خروجی Publish جدید.
8. ساخت Shortcut در Startup کاربر جاری.
9. اجرای EXE.

این ساختار برای یک Developer Preview قابل قبول است، اما برای نصب‌کننده تجاری مناسب نیست.

### 11.2 مشکلات نصب‌کننده فعلی

- کاربر برای نصب به .NET SDK توسعه‌دهنده نیاز پیدا می‌کند؛ این برای End-user غیرقابل قبول است.
- نصب به اینترنت/NuGet/winget وابسته است.
- نصب SDK و Runtime در یک مسیر نصب مخلوط شده‌اند؛ SDK نباید پیش‌نیاز کاربر نهایی باشد.
- بررسی WebView2 Runtime با جست‌وجوی Recursive فایل اجرایی شکننده و غیرضروری است.
- Exit Code نصب‌کننده WebView2 باید بررسی و خطای آن نمایش داده شود.
- اگر برنامه در حال اجرا باشد، پاک‌کردن پوشه نصب قبلی می‌تواند فایل‌های قفل‌شده ایجاد کند.
- Rollback ندارد.
- Repair/Modify ندارد.
- ثبت کامل در Apps & Features / Add or Remove Programs ندارد.
- نصب‌کننده Authenticode signed نیست.
- Version و Product metadata هماهنگ نیستند.
- تشخیص «پنجره واقعی UI باز شد» انجام نمی‌شود؛ فقط Process Start قابل گزارش است.
- انتخاب فایل قدیمی JSON در اولین نصب ممکن است برای کاربر گیج‌کننده باشد.
- لاگ نصب و لاگ اجرای برنامه باید با یک مسیر، نام‌گذاری و چرخش استاندارد مدیریت شوند.

### 11.3 رویکرد حرفه‌ای پیشنهادی

**Build در CI، نه روی سیستم مشتری.**

1. GitHub Actions روی Windows Runner سورس را Restore/Build/Test/Publish کند.
2. خروجی self-contained برای RID `win-x64` بسازد.
3. فایل‌های `Web`، فونت، Icon، License و منابع موردنیاز همراه خروجی بسته شوند.
4. WebView2 Evergreen Runtime از روش استاندارد Bootstrapper یا Standalone Installer مدیریت شود.
5. Setup نهایی با Inno Setup یا WiX ساخته شود.
6. فایل‌های Setup و EXE با Authenticode امضا شوند.
7. Setup برای کاربر جاری نصب کند و فقط در صورت نیاز واقعی Admin درخواست کند.
8. در نصب، برنامه و Startup قبلی Stop شوند؛ نسخه قبلی Backup و سپس Upgrade شود.
9. داده‌ها در `%LOCALAPPDATA%\ShavinCalendar` جدا بمانند.
10. Upgrade باید Data Migration و Rollback داشته باشد.
11. Uninstall فایل‌های برنامه و Startup را حذف کند، اما داده‌های کاربر را به‌صورت پیش‌فرض حفظ کند.
12. یک گزینه مستقل «حذف کامل اطلاعات کاربر» با تأیید روشن ارائه شود.

### 11.4 WebView2 Runtime Deployment

WebView2 Runtime با WebView2 SDK یکی نیست:

- SDK در زمان توسعه برای Build لازم است.
- Runtime روی سیستم کاربر برای اجرای برنامه لازم است.

Microsoft برای بیشتر برنامه‌ها Evergreen Runtime را پیشنهاد می‌کند تا Runtime به‌صورت خودکار به‌روزرسانی امنیتی و قابلیت دریافت کند. Bootstrapper آنلاین برای اتصال اینترنت مناسب است؛ Standalone Installer برای نصب آفلاین/شبکه محدود مناسب‌تر است. Fixed Version Runtime فقط برای سناریوهای خاصی که کنترل نسخه دقیق لازم است انتخاب شود و مسئولیت به‌روزرسانی آن بر عهده ناشر خواهد بود.

نصب‌کننده باید Runtime را با API/روش مستند WebView2 تشخیص دهد، Bootstrapper را با Exit Code بررسی کند و پس از نصب نسخه Runtime را دوباره Query کند.

### 11.5 Startup دقیقاً چگونه باید کار کند؟

- فقط Current User؛ مسیر Startup همان کاربر جاری.
- یک Shortcut با نام `Shavin Calendar.lnk` در پوشه Startup ساخته شود.
- Shortcut مستقیماً به EXE نصب‌شده اشاره کند، نه به فایل موجود در Desktop یا پوشه استخراج ZIP.
- Arguments: حالت Dock/Background در صورت نیاز.
- WorkingDirectory: پوشه نصب.
- Startup قابل خاموش/روشن‌کردن در Settings باشد.
- بعد از ورود Windows، برنامه باید Single Instance را چک کند و فقط یک Dock نشان دهد.
- نصب یا Update نباید Shortcut جدید تکراری بسازد.
- هیچ Shortcut روی Desktop ساخته نشود.

---

## 12. استانداردهای کیفیت محصول تجاری

### 12.1 قابلیت اطمینان (Reliability)

- شروع برنامه و WebView2 باید State machine مشخص داشته باشد.
- هر حالت: Starting، Initializing Runtime، Loading UI، Loading Data، Ready، Degraded، Failed.
- اگر WebView2 آماده نشد، Dialog خطا با کد، Log و مسیر راهنما نشان داده شود.
- اگر WebView2 Crash کرد، App بتواند Recover/Restart کنترل‌شده داشته باشد.
- Single Instance و Data writer واحد.
- Shutdown تمیز و جلوگیری از نیمه‌نوشته شدن JSON.
- Auto Backup و Restore.
- Startup پس از Sleep/Resume و Disconnect/Reconnect Monitor پایدار باشد.

### 12.2 کارایی (Performance)

اهداف پیشنهادی اولیه، نه نتایج اندازه‌گیری‌شده:

- Dock پس از ورود Windows بدون مکث محسوس ظاهر شود.
- Popup در تعامل عادی سریع باز و بسته شود.
- هیچ تایمر یا WebView اضافی غیرضروری ساخته نشود.
- ساعت در هر ثانیه فقط یک بار به‌روزرسانی شود.
- رندر تقویم فقط هنگام تغییر ماه/روز/داده انجام شود.
- ذخیره یادداشت Debounce و قابل اطمینان باشد.
- WebView2 User Data folder در اجرای هم‌زمان توسط دو Process باز نشود.
- حافظه و CPU در حالت Dock اندازه‌گیری شود؛ Idle footprint ثبت شود.

### 12.3 دسترس‌پذیری و استانداردهای متن

برای محصول عمومی، فقط ظاهر زیبا کافی نیست:

- تمام کنترل‌ها Accessible Name/Role/Value داشته باشند.
- کل رابط با Keyboard قابل استفاده باشد.
- Focus indicator واضح باشد.
- Screen Reader بتواند تاریخ، روز انتخاب‌شده، رویداد و وضعیت ذخیره را بخواند.
- رنگ تنها راه انتقال وضعیت نباشد؛ مناسبت/یادداشت آیکون یا Label متنی هم داشته باشد.
- Contrast متن عادی حداقل 4.5:1 و متن بزرگ حداقل 3:1 هدف‌گذاری شود.
- High Contrast/Forced Colors بررسی شود.
- Reduced Motion رعایت شود.
- Scale و Zoom در DPI بالا و اندازه متن بزرگ خراب نشود.

### 12.4 امنیت و حریم خصوصی

- یادداشت‌ها و رویدادها به‌صورت Local-first بمانند.
- هیچ Telemetry پنهان یا ارسال اطلاعات شخصی بدون رضایت وجود نداشته باشد.
- Log فقط خطا/نسخه/مرحله را ثبت کند، نه محتوای یادداشت.
- Import JSON با Schema و size limits انجام شود.
- HTML Injection از Event title رفع شود.
- WebView2 Navigation و WebMessage origin محدود شود.
- هیچ فایل از URL دلخواه داخل Web UI اجرا نشود.
- نصب‌کننده و EXE امضای دیجیتال معتبر داشته باشند.
- Hash Release و Release notes منتشر شوند.
- مجوز فونت/آیکون/منابع گرافیکی ثبت شود.

### 12.5 کیفیت محصول و تجربه کاربری

- Onboarding کوتاه و واضح.
- دکمه‌های آیکونی Tooltip داشته باشند.
- تنظیمات از Popup و Full قابل دسترسی باشند.
- وضعیت Save، Error، Backup و Restore روشن باشد.
- Empty State برای روز بدون مناسبت/رویداد.
- فرمت تاریخ، روز هفته و اعداد یکپارچه باشد.
- امکان تغییر بین ارقام فارسی و لاتین.
- UI فارسی و انگلیسی با RTL/LTR کامل، نه صرفاً ترجمه متن.
- نسخه، نام محصول، Icon، Installer، Start Menu و Uninstaller هماهنگ باشند.
- Release Notes و راهنمای نصب ساده ارائه شود.

---

## 13. قابلیت‌هایی که برای نسخه تجاری ارزش طراحی دارند

این‌ها الزاماً برای اولین نسخه پایدار لازم نیستند؛ اولویت باید پس از تثبیت Dock و تقویم پایه تعیین شود.

### ضروری برای نسخه پایدار

1. افزودن، ویرایش، حذف رویداد.
2. یادداشت روزانه با Save status.
3. جست‌وجوی رویداد و یادداشت.
4. فهرست روزهای آینده و رویدادهای ماه.
5. انتخاب سریع ماه/سال.
6. تنظیم Font/Scale، Theme، Persian/Latin digits، Popup position، Startup.
7. Export/Import JSON و Restore Backup.
8. تقویم شمسی با مناسبت‌های معتبر و دیتاست قابل به‌روزرسانی.
9. برچسب روشن برای تاریخ قمری تقریبی و منبع/نوع محاسبه.
10. میانبرهای کامل و قابل تنظیم.

### قابلیت‌های ارزشمند نسخه‌های بعدی

- یادآور (Notification) برای رویداد.
- تکرار رویداد (روزانه/هفتگی/ماهانه/سالانه).
- دسته‌بندی، رنگ و اولویت رویداد.
- Import/Export استاندارد iCalendar (`.ics`)؛ ذخیره تاریخ استاندارد میلادی در فایل و نمایش محلی شمسی.
- چندتقویمی: شمسی، میلادی و قمری با شفافیت درباره دقت.
- تعطیلات رسمی متغیر و مناسبت‌های سالانه با دیتاست معتبر و نسخه‌بندی‌شده.
- فهرست و جست‌وجوی جهانی.
- چند زبان و تنظیمات منطقه‌ای.
- Backup خودکار به پوشه انتخابی.
- امکان Pause Dock یا مخفی‌کردن موقت.

**قابلیت‌هایی که نباید زود اضافه شوند:** Sync ابری، حساب کاربری، اشتراک، تقویم آنلاین، AI features یا اتصال‌های بیرونی. تا زمانی که ابزار محلی بی‌نقص و قابل اعتماد نشده، این موارد هزینه و سطح ریسک را بدون ارزش فوری بالا می‌برند.

---

## 14. نقشه راه اجرایی پیشنهادی

هر فاز باید PR/Commit جدا، Acceptance Criteria و شواهد تست داشته باشد.

### Phase 0 — Baseline & Evidence

- Extract سورس 3.0.2 و ساخت Git baseline.
- محاسبه Hash و ثبت نسخه SDK/Runtime/OS.
- بررسی نصب واقعی فعلی و گرفتن Event Viewer logs بعد از اجرای 3.0.2.
- ثبت اینکه Dock اصلاً ظاهر شده یا نه.
- هیچ Feature جدید اضافه نشود.

**Gate:** نسخه فعلی با شواهد قابل اجرا/غیرقابل اجرا طبقه‌بندی شود.

### Phase 1 — Boot Reliability و Logging

- App Startup صریح به جای StartupUri.
- Exception handlers قبل از ساخت MainWindow.
- Mutex single-instance و Activate existing instance.
- WebView2 initialization state machine.
- NavigationCompleted و Web Ready handshake.
- Log واحد و Rotate محدود.
- نمایش خطا و بازکردن پوشه Log.
- توقف تمیز و بازیابی بعد از failure.

**Gate:** برنامه در حداقل 20 بار اجرای متوالی بدون Crash بالا بیاید؛ Dock قابل مشاهده و قابل کلیک باشد؛ Log در هر خطای مصنوعی تولید شود.

### Phase 2 — Runtime/Framework & Architecture Spike

- مهاجرت از .NET 8 EOS به .NET 10 LTS.
- بررسی و ارتقای کنترل WebView2 از نسخه فعلی `1.0.3351.48` به Stable جدید پس از تست.
- Prototype مقایسه WPF CompositionControl با Host پیشنهادی WinUI 3.
- بررسی Desktop Acrylic واقعی، transparency، drag، topmost و startup.
- تصمیم معماری ثبت‌شده (ADR).

**Gate:** یک Host انتخاب‌شده روی سیستم کاربر با Web UI شفاف، Popup و Dock پایدار کار کند.

### Phase 3 — Dock & Popup Native Behavior

- آیکون Dock با اندازه و فرم مطابق مرجع HoverDock.
- Anchor صحیح پایین راست، بازشدن بالا/چپ.
- Outside click هوشمند.
- Drag واقعی از ناحیه مجاز.
- موقعیت ذخیره‌شده و Multi-monitor/DPI.
- Topmost/Taskbar behavior درست.
- Escape، کلیک Dock، کلیک بیرون و بازگشت Focus.

**Gate:** تمام رفتارهای پنجره در ماتریس آزمون بدون اختلال ثبت شوند.

### Phase 4 — Premium Design System

- Self-host font و License.
- Glass tokens، Desktop Acrylic، fallback.
- تایپوگرافی و RTL.
- طراحی Dock، Popup، Full، Settings و Dialog.
- Motion، hover، focus و accessibility.
- مقیاس‌بندی و چند مانیتور.

**Gate:** Screenshotهای 100/125/150/200 DPI و دو اندازه نمایشگر بازبینی و تأیید شوند.

### Phase 5 — Feature Parity & Calendar Domain

- مقایسه کامل v2.1 با v3.
- بازگرداندن Font/Opacity و فهرست ماهانه یا تصمیم مستند درباره حذف.
- Event CRUD کامل.
- Note autosave و حفظ متن هنگام جابه‌جایی روز/ماه.
- مناسبت‌ها و منبع تقویم.
- Hijri label and accuracy disclosure.
- Keyboard shortcuts و quick navigation.

**Gate:** تمام قابلیت‌های ضروری Feature Checklist پاس شوند.

### Phase 6 — Data Safety & Security

- schema versioning و migration.
- JSON validation و backup rotation.
- Restore/Import/Export.
- HTML injection fix و CSP.
- WebMessage origin allowlist و schema validation.
- privacy/log policy.

**Gate:** تست داده خراب، داده قدیمی، Event title مخرب، Save failure، crash حین نوشتن و Restore موفق.

### Phase 7 — Installer & Release Engineering

- CI build روی Windows.
- Publish Self-contained Release.
- Setup با Inno Setup یا WiX.
- Evergreen Runtime detection/install با Exit Code و verification.
- Startup integration قابل انتخاب و idempotent.
- Uninstall/Repair/Upgrade/Rollback.
- Code signing و version consistency.
- Release notes، SHA256 و راهنما.

**Gate:** نصب تازه، Upgrade، Repair، Uninstall، Reinstall و حفظ اطلاعات روی User Standard account موفق شوند.

### Phase 8 — Commercial QA & Release Candidate

- تست ماتریس OS/DPI/Monitor/Runtime.
- UI Accessibility tests.
- Performance, CPU/RAM idle tests.
- Security review.
- کاربر آزمایشی غیرتوسعه‌دهنده.
- مستندات و پشتیبانی.

**Gate:** هیچ P0/P1 باز نباشد؛ تمام سناریوهای اصلی پاس شوند؛ Release Candidate امضا شده باشد.

---

## 15. ماتریس تست الزامی

### 15.1 محیط‌ها

| محور | موارد آزمون |
|---|---|
| Windows | Windows 11 فعلی کاربر؛ حداقل Windows 10 فقط در صورت تصمیم حفظ پشتیبانی |
| DPI | 100%، 125%، 150%، 200% |
| رزولوشن | 1366×768، 1920×1080، 2560×1440، 4K |
| Monitor | یک مانیتور، دو مانیتور، DPI متفاوت، جابه‌جایی مانیتور، جداکردن مانیتور |
| Taskbar | پایین، چپ/راست، auto-hide، چند Taskbar |
| Network | Online، Offline، اتصال محدود، Proxy |
| WebView2 | Runtime موجود، Runtime غایب، Runtime نیازمند Update |
| Session | Lock/Unlock، Sleep/Resume، Logoff/Logon، Remote Desktop |

### 15.2 Functional Tests

- First launch.
- Dock visible after login.
- Double launch does not create second instance.
- Click Dock opens attached Popup.
- Popup opens upward/left and remains within WorkingArea.
- Click day updates summary and note.
- Previous/next month.
- Today button.
- Add/Edit/Delete event.
- Save/reload note.
- Settings open from Popup and Full.
- Click outside closes only when appropriate.
- Escape closes modal, then Popup according to designed priority.
- Drag header moves window; drag over date cell does not move window.
- Full view shows taskbar entry if designed.
- Tray menu actions work.
- Exit completely removes process and tray icon.
- Startup runs once after logon.
- Shutdown/restart does not corrupt data.

### 15.3 Calendar Engine Tests

- تبدیل دوطرفه شمسی/میلادی برای تمام روزها در یک بازه تست.
- نوروز در سال‌های کبیسه و عادی.
- آخرین روز اسفند.
- طول اسفند 29/30.
- روزهای مجاور ماه و سال.
- روز هفته شنبه تا جمعه.
- ردیف‌های 4، 5 و 6 هفته‌ای.
- 42-cell grid and adjacent-month dates.
- Persian/Latin digits.
- DST/timezone regression.
- Golden fixtures با تاریخ‌های معتبر و دستی بررسی‌شده.
- Hijri values باید به‌عنوان Approximate برچسب بخورند، مگر منبع معتبر سالانه اضافه شود.

---

## 16. معیارهای پذیرش محصول (Definition of Done)

نسخه‌ای را فقط وقتی «آماده» بنام که همه موارد زیر شواهد داشته باشند:

- [ ] Build Release روی Windows CI موفق.
- [ ] Runtime dependencyها در Setup مشخص و قابل نصب‌اند.
- [ ] برنامه بعد از نصب از مسیر نهایی اجرا می‌شود.
- [ ] Dock روی صفحه دیده می‌شود و روی Desktop و برنامه‌ها شناور است.
- [ ] Popup از محل Dock باز می‌شود و در چند DPI/Monitor درست می‌ماند.
- [ ] Acrylic واقعی یا Fallback مشخص و تست‌شده دارد.
- [ ] فارسی بدون حروف جدا، برش یا هم‌پوشانی دیده می‌شود.
- [ ] تنظیمات از Popup و Full کار می‌کنند.
- [ ] Events/Notes ذخیره و پس از Restart بازیابی می‌شوند.
- [ ] داده قبلی v2.1 مهاجرت و Backup شده است.
- [ ] Crash log حتی در خطای XAML قبل از Loaded ایجاد می‌شود.
- [ ] Single Instance فعال است.
- [ ] Keyboard/Accessibility حداقل‌های تعریف‌شده را پاس می‌کند.
- [ ] Setup، Upgrade، Repair، Uninstall و حفظ داده آزموده شده‌اند.
- [ ] Version و Product metadata یکسان‌اند.
- [ ] EXE و Installer امضای دیجیتال دارند.
- [ ] SHA256 برای فایل Release ثبت شده است.
- [ ] هیچ P0/P1 باز نیست.

---

## 17. مسائل باز و اقدام بعدی فوری

**اقدام فوری بعدی برای AI بعدی:**

1. از کاربر فقط شواهد لازم بگیر: آیا پس از نصب 3.0.2 آیکون دیده شده؟ آیا Process 22080 هنوز در Task Manager است؟ آیا `Install.log` جدید ساخته شده؟
2. اگر UI ظاهر نشده، Event Viewer را دقیقاً بعد از آخرین اجرای `C:\Users\hamed\AppData\Local\Programs\ShavinCalendar\ShavinCalendar.exe` بررسی کن؛ خطای قدیمی 3.0 را با اجرای 3.0.2 اشتباه نگیر.
3. Log نصب و Log برنامه را بررسی کن. نسخه 3.0.2 در نصب‌کننده Log نصب دارد؛ Logger برنامه هنوز فقط داخل `MainWindow` است و Exception پیش از Loaded را پوشش نمی‌دهد.
4. قبل از هر کار بصری، App-level exception capture و startup state machine را بساز.
5. Target Framework را به .NET 10 LTS ارتقا بده؛ .NET 8 از 10 نوامبر 2026 End of Support شده است.
6. Settings Popup، Drag، navigation race، single instance، HTML injection و WebMessage origin را به‌عنوان باگ‌های مستقل اصلاح کن.
7. پس از آن Host WPF/WinUI3 را بر اساس Acrylic و پایداری انتخاب کن.

---

## 18. Prompt آماده برای AI بعدی

متن زیر را می‌توان همراه همین سند و چهار ZIP مرجع در گفتگوی AI بعدی قرار داد:

> You are the senior Windows desktop engineer taking over the Shavin Calendar project. Read `ShavinCalendar_Engineering_Handoff_2026-12-13_FA.md` completely. Treat it as the project handoff, but verify every claim against the supplied source archives before changing code.
>
> **Product goal:** Build a polished Persian/Jalali Windows desktop calendar with a small floating dock anchored to the bottom-right of the desktop. Clicking it opens an attached glass popup upward and left. It must feel like Desktop HoverDock v5.1, but the calendar itself must be a premium Glassmorphism/Acrylic product. The user wants a one-time installation and automatic startup through the current user's Windows Startup folder. Do not create a Desktop shortcut.
>
> **Source baseline:** `ShavinCalendar-v2.1.zip` is the feature/data baseline; `Desktop-HoverDock-v5.1.zip` is the floating dock/startup/logging behavior reference; `ShavinCalendar-3.0-WebView2.zip` is the first WebView2 implementation; `ShavinCalendar-3.0.2-WebView2-Fix.zip` is the latest source package. User data currently belongs under `%LOCALAPPDATA%\\ShavinCalendar\\ShavinCalendar.data.json` and must be preserved.
>
> **Current verified state:** The user successfully ran Restore and Publish for 3.0.2 using .NET SDK 8.0.428. The output target was `net8.0-windows10.0.17763.0`; the app was copied to `%LOCALAPPDATA%\\Programs\\ShavinCalendar`; a Startup link was created; process PID 22080 was reported as started. This does NOT prove that the Dock or WebView UI rendered. The earlier 3.0 runtime crash was `FileNotFoundException` for `Microsoft.Windows.SDK.NET, Version=10.0.17763.10` from `WebView2CompositionControl.TryInitializeD3DImage`. The Target Framework was changed to the versioned Windows TFM; runtime acceptance is still pending.
>
> **First deliverable:** Audit the exact current source and produce a concise findings table. Then fix launch diagnostics and the WebView2 startup race. Do not start with a full UI redesign. Ensure an app-level log exists before MainWindow/XAML construction, catch dispatcher and AppDomain exceptions, create a named single-instance mutex, wait for WebView2 NavigationCompleted and a JavaScript Ready handshake, and show a meaningful error if initialization fails.
>
> **Critical code defects to address:**
> - `App.xaml.cs` is empty and `App.xaml` uses StartupUri, so early XAML/layout exceptions bypass the current MainWindow logger.
> - `OnLoaded` sets `Browser.Source`, `_ready=true` and applies the Dock region without awaiting NavigationCompleted/JS Ready.
> - There is no Single Instance mutex in ShavinCalendar 3.0.2.
> - The Popup Settings button calls a Settings element nested inside the hidden Full view, so Settings cannot display from Popup.
> - `.drag-zone` has styling but no actual drag implementation/bridge.
> - `Deactivated` collapses Popup immediately and may close it during legitimate child/modal interactions.
> - `PlaceDock()` uses a simplified WorkArea placement and has no robust multi-monitor/DPI persistence.
> - User event titles are inserted with `innerHTML`; replace this with safe DOM/textContent.
> - WebMessage source/origin is not allowlisted or schema-validated.
> - `tests/calendar-engine.test.js` mainly prints a result and lacks proper assertions/coverage.
> - Internal version labels disagree: archive 3.0.2, VERSION.txt 3.0.0, installer UI 3.0, Assembly version previously appeared 1.0.0.0.
>
> **Dependency direction:** .NET 8 reached End of Support on 2026-11-10. As of 2026-12-13, use .NET 10 LTS for a new commercial release after a compatibility spike. The project currently pins Microsoft.Web.WebView2 1.0.3351.48; verify and test the current stable NuGet package before upgrading. Do not use prerelease for production.
>
> **Architecture:** Keep WebView2 for the Web UI, but evaluate WPF versus WinUI 3/Windows App SDK host with a small spike. The product needs real Windows Desktop Acrylic for the popup, not only CSS `backdrop-filter`. If WPF remains, prove the transparent CompositionControl, Acrylic, topmost behavior, drag and DPI on the user's Windows. If the host remains fragile, compare a WinUI 3 host with DesktopAcrylicBackdrop. Record an Architecture Decision Record; do not migrate for fashion alone.
>
> **Commercial installer:** Do not make the end-user install .NET SDK, Node.js or Visual Studio. Build and test on Windows CI, publish self-contained, package with a proper installer (Inno Setup or WiX), manage WebView2 Evergreen Runtime using the documented Bootstrapper/Standalone flow and check Exit Codes, sign Setup and EXE, add Upgrade/Repair/Uninstall/Rollback, preserve JSON, and create only the current-user Startup link.
>
> **Quality gates:** Add unit tests for every-day Jalali conversions, leap-year and month boundaries; add browser/UI E2E tests; add real Windows integration tests for first launch, popup, light-dismiss, drag, DPI, multi-monitor, data persistence, Startup, uninstall and recovery. No feature should be called complete until the acceptance evidence is attached.
>
> Work in small, auditable phases with clear commits. Do not invent successful tests. Preserve v2.1 feature parity or explicitly document each deliberate removal. At the end of each phase, report changed files, test commands, actual results, known gaps and the next gate. Do not ask the user to repeat information already present in this handoff.

---

## 19. منابع فنی رسمی بررسی‌شده

منابع زیر برای تصمیم‌های وابسته به نسخه و رفتار Windows/WebView2 در تاریخ 2026-12-13 بررسی شده‌اند:

1. Microsoft Learn — [WebView2 in WPF apps](https://learn.microsoft.com/en-us/microsoft-edge/webview2/platforms/wpf) — تفاوت کنترل WPF عادی و `WebView2CompositionControl` و مسئله Airspace.
2. Microsoft WebView2 Feedback — [WPF WebView2CompositionControl Specification](https://github.com/MicrosoftEdge/WebView2Feedback/blob/main/specs/WPF_WebView2CompositionControl.md) — شیوه Composition hosting و ملاحظه عملکرد/Frame rate.
3. Microsoft Learn — [Distribute your app and the WebView2 Runtime](https://learn.microsoft.com/microsoft-edge/webview2/concepts/distribution) — شیوه توزیع Runtime.
4. Microsoft Learn — [Evergreen vs Fixed Version Runtime](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/evergreen-vs-fixed-version) — Evergreen برای بیشتر برنامه‌ها و انتخاب Standalone/Bootstrapper/Fixed.
5. Microsoft Learn — [System backdrops: Mica/Acrylic](https://learn.microsoft.com/en-us/windows/apps/develop/ui/system-backdrops) — استفاده از Desktop Acrylic در Desktop apps.
6. Microsoft Learn — [Materials overview](https://learn.microsoft.com/en-us/windows/apps/develop/ui/materials) — تفاوت Mica، Desktop Acrylic و In-app Acrylic و شرایط fallback.
7. Microsoft Learn — [Windows App SDK](https://learn.microsoft.com/windows/apps/windows-app-sdk/) — پلتفرم Windows desktop و APIهای جدید.
8. Microsoft Learn — [Develop accessible Windows apps](https://learn.microsoft.com/en-us/windows/apps/develop/accessibility) — نام‌های دسترس‌پذیر، Keyboard navigation، Contrast.
9. Microsoft Learn — [Accessible text requirements](https://learn.microsoft.com/en-us/windows/apps/design/accessibility/accessible-text-requirements) — حداقل Contrast متن.
10. Microsoft .NET — [Official .NET support policy](https://dotnet.microsoft.com/en-us/platform/support/policy) — پشتیبانی .NET 8 و .NET 10.
11. Microsoft .NET Blog — [ .NET 8 and .NET 9 end of support](https://devblogs.microsoft.com/dotnet/dotnet-8-9-end-of-support/) — پایان پشتیبانی .NET 8 در 10 نوامبر 2026.
12. NuGet — [Microsoft.Web.WebView2](https://www.nuget.org/packages/Microsoft.Web.WebView2) — نسخه‌های Stable و Pre-release موجود در زمان بررسی.

---

## 20. جمع‌بندی نهایی

Shavin Calendar از یک برنامه تک‌فایلی Python/Tkinter به یک برنامه Windows با Host مبتنی بر WPF و UI مبتنی بر WebView2 مهاجرت کرده است. انتخاب WebView2 برای بهبود تایپوگرافی فارسی و طراحی وبی/Glassmorphism منطقی است، اما Host Native، Backdrop، چرخه عمر WebView2، نصب و انتشار هنوز باید مهندسی شوند.

نسخه 3.0.2 خطای Build/Targeting مربوط به `Microsoft.Windows.SDK.NET` را هدف گرفته و روی سیستم کاربر Restore/Publish موفق داشته است. این یک پیشرفت واقعی است، ولی هنوز معادل تأیید اجرای رابط نیست.

**ترتیب درست ادامه کار:**

1. اثبات اجرای واقعی UI و ثبت خطایابی زودهنگام.
2. تثبیت WebView2 و Native Host و مهاجرت به .NET 10 LTS.
3. کامل‌کردن Dock/Popup، Anchor، Drag، Light-Dismiss و Multi-monitor.
4. پیاده‌سازی Acrylic واقعی و Design System حرفه‌ای.
5. بازگرداندن قابلیت‌های نسخه 2.1 و تکمیل موتور تقویم/داده.
6. امنیت، دسترس‌پذیری، تست و Installer تجاری.

تا پایان این مراحل، پروژه باید **Prototype فعال در حال مهندسی** تلقی شود، نه محصول آماده انتشار عمومی.
