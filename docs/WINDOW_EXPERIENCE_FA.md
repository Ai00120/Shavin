# تجربه‌ی پنجره‌ی بومی ویندوز — WIN-WINDOW-01

این سند قرارداد پنجره‌ی بومی برنامه را ثبت می‌کند: یک پنجره‌ی مشترک WPF با
`WebView2CompositionControl` برای هر سه سطح Dock، Popup و Full، که سطح Full آن
مثل یک پنجره‌ی واقعی ویندوز رفتار می‌کند (Maximize/Restore/Minimize، تغییر اندازه
از لبه و گوشه، جابه‌جایی بومی، Snap، منوی سیستم، Taskbar و Alt+Tab) بدون این‌که
شفافیت و رفتار شناور Dock و Popup از دست برود. ردیابی: `WIN-WINDOW-01`.

> **وضعیت شاهد:** همه‌ی بررسی‌های این سند روی Linux/Chromium و تست‌های خالص انجام
> شده‌اند. اجرای واقعی WPF/WebView2، Snap Layouts، منوی سیستم و Taskbar روی
> Windows **NOT RUN** است و در `docs/WINDOWS_VALIDATION_CHECKLIST_FA.md` بخش
> ۳-د ثبت می‌شود.

## چرا معماری عوض نشد

- `WebView2CompositionControl` یک سطح Composition است که به HWND فعلی پنجره گره
  خورده است. جابه‌جا کردن آن به یک HWND دوم (مثلاً یک پنجره‌ی جدا برای Full) یا
  تغییر `WindowStyle`/`AllowsTransparency` در زمان اجرا، چرخه‌ی میزبانی را می‌شکند
  و روی محیط تست‌نشده قابل اعتماد نیست. پس همان یک پنجره ماند.
- `AllowsTransparency="True"` در `MainWindow.xaml` برای کل عمر پنجره ثابت است: WPF
  این خصوصیت را پس از نمایش پنجره پشتیبانی نمی‌کند و Dock/Popup به آن نیاز دارند.
  بنابراین نمای Full هم روی همان پنجره‌ی لایه‌ای (Layered) اجرا می‌شود و رفتار
  Non-Client از مسیر Win32 گرفته می‌شود، نه از تغییر شفافیت.
- به‌جای کشیدن یک نوار عنوان تزئینی در HTML، پنجره رفتار Non-Client واقعی را از
  مسیر پشتیبانی‌شده‌ی Win32 می‌گیرد: پاسخ به `WM_NCHITTEST` با کدهای `HT*` و
  افزودن بیت‌های `WS_SYSMENU`/`WS_MINIMIZEBOX`/`WS_MAXIMIZEBOX` در حالت Full.
  بیت‌ها روی پنجره‌ی `WS_POPUP` چیزی رسم نمی‌کنند، بنابراین ظاهر شفاف و گوشه‌گرد
  Dock/Popup دست‌نخورده می‌ماند.

## اولین باز شدن نمای Full

| وضعیت | رفتار |
|---|---|
| هیچ جای‌گذاری ذخیره‌شده‌ای نیست (اولین اجرا) | پنجره **Maximized** داخل WorkArea مانیتور مالک Dock باز می‌شود؛ جعبه‌ی ۱۱۰۰×۷۸۰ به‌عنوان اندازه‌ی Restore-down ثبت می‌شود |
| جای‌گذاری ذخیره‌شده با `normal` | همان موقعیت و اندازه بازگردانده می‌شود |
| جای‌گذاری ذخیره‌شده با `maximized` | پنجره Maximized باز می‌شود و اندازه‌ی Restore-down همان جعبه‌ی ذخیره‌شده است |
| Fullscreen واقعی | هرگز ذخیره نمی‌شود؛ یک حالت جداگانه است (بخش بعد) |

- Taskbar در حالت Maximized دیده می‌شود، چون Maximize با
  `WM_GETMINMAXINFO` داخل WorkArea نگه داشته می‌شود (`TryConstrainMaximizedToWorkArea`).
- «Maximized» و «Fullscreen واقعی» دو حالت متفاوت‌اند: Maximized جعبه‌ی WorkArea
  (بدون Taskbar) است، Fullscreen جعبه‌ی کل مانیتور (شامل ناحیه‌ی Taskbar) و
  `Topmost`. صفحه این تفاوت را از پیام `windowStateChanged.presentation`
  (`normal|maximized|fullscreen`) می‌خواند و در `body[data-presentation]` می‌گذارد.

## ذخیره‌سازی جای‌گذاری و حالت

| داده | مقدار Registry | قالب |
|---|---|---|
| جعبه + حالت پنجره‌ی Full | `HKCU\Software\ShavinCalendar\FullWindowPlacement` | `wp2|leftPx|topPx|widthDip|heightDip|normal|maximized` |
| قالب قدیمی (فقط جعبه) | همان کلید | `wp1|leftPx|topPx|widthDip|heightDip` → به‌صورت `normal` خوانده می‌شود |

- یک مقدار اتمیک، تا کرش موقعیت یک ذخیره را با اندازه یا حالت ذخیره‌ی دیگر جفت
  نکند. مقدار خراب (`NaN`، عرض صفر، توکن ناشناس) رد می‌شود و به جای‌گذاری محاسبه‌شده
  برمی‌گردد (`WindowPlacementText.TryParse`).
- `fullscreen` هرگز نوشته نمی‌شود؛ کرش داخل Fullscreen نباید برنامه را روی کل
  مانیتور با Taskbar پنهان باز کند.
- حالت Maximized در سه مسیر به‌روز می‌شود: دکمه‌ی پنجره (مسیر Host)،
  `WM_NCLBUTTONDOWN`/`WM_NCLBUTTONDBLCLK` بومی، و هر Maximize/Restore که خود ویندوز
  انجام می‌دهد (`Win+Up`، منوی سیستم، فرمان Taskbar) از طریق `StateChanged`.
  تغییرهای برنامه‌ای خودش با `_settingWindowState` نادیده گرفته می‌شوند.

## رفتار Non-Client بومی

`WindowFrameHitTest` در Core خالص است و `MainWindow` آن را در `WM_NCHITTEST` صدا
می‌زند. همه‌ی مختصات DIP نسبت به جعبه‌ی Client هستند.

| ناحیه | کد Win32 | نتیجه |
|---|---|---|
| نوار ۸ DIP دور پنجره (فقط `WindowState.Normal`) | `HTLEFT`/`HTRIGHT`/`HTTOP`/`HTBOTTOM` و چهار گوشه | تغییر اندازه‌ی بومی از لبه و گوشه |
| هدر Full (`.full-head`) | `HTCAPTION` | جابه‌جایی بومی، Aero Snap، دوبار کلیک = Maximize/Restore |
| دکمه‌های Minimize/Maximize/Close | `HTMINBUTTON`/`HTMAXBUTTON`/`HTCLOSE` | کلیک بومی؛ `HTMAXBUTTON` همان چیزی است که Snap Layouts ویندوز ۱۱ را روی Hover نشان می‌دهد |
| کنترل‌های صفحه داخل هدر (جست‌وجو، نمای سریع، تمام‌صفحه، …) | `HTCLIENT` | کلیک به صفحه می‌رسد و هرگز جابه‌جایی پنجره نمی‌شود |
| بقیه‌ی سطح | `HTCLIENT` | محتوای تقویم |
| Fullscreen | `HTCLIENT` برای همه‌ی نقاط | نه تغییر اندازه، نه Caption |

- لبه بر Caption اولویت دارد (مثل پنجره‌ی واقعی) و دکمه‌های پنجره بر نوار Drag
  اولویت دارند.
- کلیک سه دکمه‌ی پنجره را خود Host پاسخ می‌دهد (`TryFullWindowCaptionPress`)، نه
  `DefWindowProc`؛ بنابراین رفتار به بیت‌های Style وابسته نیست و همان مسیر
  `SetMaximized`/`MinimizeWindow`/`SetMode("dock")` اجرا می‌شود که دکمه‌های صفحه
  اجرا می‌کنند. دوبار کلیک دوباره اجرا نمی‌شود.
- Dock و Popup هیچ‌وقت Caption یا لبه‌ی تغییر اندازه ندارند: `_windowChrome` بیرون
  از حالت Full پاک می‌شود و این دو سطح همان Drag صفحه و گوشه‌ی گرد خود را دارند.
- **معاوضه‌ی آگاهانه:** سه دکمه‌ی پنجره در نمای Full حالا دکمه‌ی Caption بومی‌اند،
  بنابراین رویداد اشاره‌گر به صفحه نمی‌رسد و تینت `:hover` صفحه روی آن‌ها دیده
  نمی‌شود؛ در عوض Snap Layouts ویندوز ۱۱ روی Hover دکمه‌ی Maximize باز می‌شود،
  وضعیت دکمه‌ها از `windowStateChanged` نقاشی می‌شود و مسیر صفحه‌ای (Tab + Enter و
  `aria-pressed`) دست‌نخورده است. اگر روزی تینت Hover هم لازم شد، Host هر سه جعبه
  را می‌شناسد و کافی است صفحه آن‌ها را به‌جای `buttons` در `content` گزارش کند
  (با از دست دادن Snap Layouts).

## گزارش Caption از صفحه

صفحه مالک چیدمان است، پس جعبه‌ها را اندازه می‌گیرد و می‌فرستد
(`js/ui/window-chrome.js` + `syncWindowChrome()` در `app.js`):

```json
{ "protocol": 1, "action": "windowChrome",
  "width": 1100, "height": 780,
  "drag": { "left": 0, "top": 19, "width": 1058, "height": 60.6 },
  "buttons": { "minimize": {…}, "maximize": {…}, "close": {…} },
  "content": [ {…}, {…} ] }
```

- گزارش فقط هندسه است: هیچ محتوا، متن یا شناسه‌ای فرستاده نمی‌شود.
- گزارش در تغییر Mode، در هر Re-render (`syncWindowControls`) و در Resize
  (Coalescer یک‌فریمی) تازه می‌شود؛ با خروج از Full یک گزارش خالی (`null`) پاک
  می‌کند و با Reload صفحه هم Host مقدار قبلی را دور می‌ریزد.
- Host گزارش را اعتبارسنجی می‌کند: نوار Drag باید از بالای سطح شروع شود
  (`WINDOW_CHROME_MAX_DRAG_TOP` ۹۶ DIP)، از `WINDOW_CHROME_MAX_DRAG_HEIGHT`
  (۱۶۰ DIP) بلندتر نباشد، اندازه‌ی Client گزارش‌شده با پنجره‌ی فعلی حداکثر ۲ DIP
  اختلاف داشته باشد، و فهرست Client Island حداکثر `WINDOW_CHROME_MAX_CONTENT`
  (۱۶) عضو داشته باشد. هر گزارش مشکوک دور ریخته می‌شود و پنجره به Client ساده
  برمی‌گردد؛ در این حالت Drag صفحه (مسیر قبلی) همچنان کار می‌کند.
- ثابت‌های JS و C# آینه‌ی هم‌اند و تست `tests-js/window-chrome.test.js` هر دو
  اعلان را مقایسه می‌کند، پس با هم تغییر می‌کنند.

## Dock، Popup و Fullscreen

- **Dock و Popup:** همان پنجره‌ی شفاف، `WindowStyle="None"`، `AllowsTransparency`،
  `ResizeMode="NoResize"`، `ShowInTaskbar=false`، `Topmost=true`، Region گوشه‌گرد و
  Drag صفحه. هیچ بیت Caption و هیچ Hit-Test بومی روی این دو اعمال نمی‌شود.
- **Full:** `ResizeMode="CanResize"`، `ShowInTaskbar=true` (Taskbar و Alt+Tab)،
  `Topmost=false`، بدون Region (گوشه‌ی مربع)، به‌همراه بیت‌های
  `WS_SYSMENU`/`WS_MINIMIZEBOX`/`WS_MAXIMIZEBOX` برای منوی سیستم (`Alt+Space`)،
  فرمان‌های منوی Taskbar و Snap Layouts.
- **Fullscreen واقعی:** همان سطح Full با `Topmost=true`، `ResizeMode="NoResize"`،
  جعبه‌ی کل مانیتور و `Opacity=1`؛ خروج از آن حالت قبلی (Normal یا Maximized) را
  دقیقاً برمی‌گرداند. `F11` و `Escape` همان مسیر قبلی را دارند.

## چندمانیتور و DPI

- اولین باز شدن روی مانیتور مالک Dock اتفاق می‌افتد (`GetDockMonitor`) و جعبه‌ی
  Restore-down همان‌جا Clamp می‌شود.
- Maximize با `WM_GETMINMAXINFO` روی مانیتور پنجره، نه مانیتور اصلی، محاسبه می‌شود.
- Hit-Test از مبدأ واقعی ناحیه‌ی Client (`GetClientRect` + `ClientToScreen`) و
  مقیاس پنجره (`WindowDpiScale`) استفاده می‌کند، نه از گوشه‌ی `GetWindowRect`:
  پنجره‌ی تغییر اندازه‌پذیر ممکن است قاب نازک بومی داشته باشد و در آن حالت مبدأ
  Client با مبدأ پنجره یکی نیست. اندازه‌ی Client هم از `ActualWidth/ActualHeight`
  می‌آید.
- تغییر DPI یا نمایشگر همان مسیر قبلی را دارد: Full دوباره جای‌گذاری می‌شود،
  Popup بدون فعال شدن بازچینش می‌شود و Fullscreen جعبه‌ی مانیتور جدید را می‌گیرد.

## جعبه‌ی ذخیره‌شده در حرکت و تغییر اندازه‌ی بومی

حرکت و تغییر اندازه‌ی بومی هیچ رویدادی به صفحه نمی‌فرستند، بنابراین پایان ژست
(`WM_EXITSIZEMOVE`) نقطه‌ی ذخیره است: `CaptureFullPlacement` +
`ApplyFullMinimumSize` + `SaveFullPlacement`. مسیر Drag صفحه (Dock و Popup و
Fallback) دست‌نخورده مانده است.

## تشخیص محدود Drag و گذار حالت (SHV-15)

گزارش کاربر دو نشانه داشت: خط `Native window drag was refused. Code=0000` و تغییر
سریع Normal/Maximized. هر دو حالا از یک منبع خالص در Core می‌آیند و لاگ فقط
نام حالت، کد نتیجه و هندسه‌ی عددی دارد؛ هیچ محتوای تقویم در آن نیست.

- `WindowDragPolicy.Plan(WindowDragFacts)` تنها تصمیم‌گیرنده‌ی Drag است و ترتیب
  رد‌شدن‌ها ثابت است: `fullscreen` ← `already-dragging` ← `cursor-unavailable` ←
  `button-released` ← `window-unavailable`. `TryNativeDrag` اول این تصمیم را
  می‌گیرد و هر رد‌شدن **پیش از** هر تغییر حالت پنجره برمی‌گردد، بنابراین یک Drag
  رد‌شده نمی‌تواند `Normal→Maximized` بسازد؛ درخواست پذیرفته‌شده `RestoreFromMaximized`
  را حمل می‌کند و فقط همان مسیر Restore/Re-Maximize را اجرا می‌کند.
- `WindowDiagnostics` خط‌های محدود (`MaxLineLength` = ۲۴۰) می‌سازد:
  `Native window drag was refused. Code=0000; Reason=button-released; Mode=…;
  Presentation=…; Box=left,top,WxH`، `Native window drag completed. Moved=True|False; …`،
  `Native window drag was cancelled. …` و
  `Window state changed. Source=native|host; From=normal; To=maximized;
  Minimized=False; Repeats=n; Mode=full; Presentation=maximized; Box=…`.
  هندسه‌ی نامعتبر `nan` نوشته می‌شود، نه `NaN`/`∞`.
- `WindowTransitionTracker` جفت‌های متناوب را در پنجره‌ی ۲۰۰۰ms می‌شمارد و از ۴
  گذار به بالا یک‌بار `Window state is repeating.` را هشدار می‌دهد (Source، تعداد،
  پنجره و جعبه)، پس یک توالی تکراری در لاگ قابل شمارش است و لاگ را پر نمی‌کند.
- `WindowEventCounter` همان قاعده را برای رد‌شدن‌های پشت‌سرهم دارد (۵ در ۱۰ ثانیه).
- گذار در `OnWindowStateChanged` **پیش از** گارد `_settingWindowState` ثبت می‌شود،
  تا گذارِ خواسته‌ی Host (`Source=host`) و گذارِ انجام‌شده توسط Windows
  (`Source=native`: Drag هدر، `Win+Up`/`Win+Down`، `Alt+Space`، Snap، Taskbar) از
  هم جدا باشند.
- `node scripts/window-log-check.mjs <logfile>` همان قواعد را روی یک لاگ واقعی
  اجرا می‌کند و دو نقص را نام می‌برد: `oscillation` و
  `presentation-changed-on-refused-drag`. Harness ویندوزی
  `scripts/windows/Invoke-WindowScenarios.ps1` هر سناریو را با همین بررسی‌کننده
  داوری می‌کند. ماتریس بازتولید، مرز `NOT REPRODUCED` و چک‌لیست دستی در
  `docs/evidence/shv-15-native-drag-reproduction.md` است.

## تست

| لایه | تست |
|---|---|
| Core (خالص) | `WindowPresentationTests`، `WindowFrameHitTestTests`، `WindowInteractionTests` |
| Node (قرارداد Host/صفحه) | `tests-js/window-chrome.test.js`، `tests-js/window-shell.test.js`، `tests-js/window-state.test.js`، `tests-js/window-diagnostics.test.js` |
| Chromium | `tests-js/browser/window-state.mjs` |

```bash
export DOTNET_ROOT=/workspace/dotnet PATH=/workspace/dotnet:$PATH
dotnet test src/ShavinCalendar.Core.Tests/ShavinCalendar.Core.Tests.csproj
node --test tests-js/window-chrome.test.js tests-js/window-shell.test.js tests-js/window-state.test.js tests-js/window-diagnostics.test.js
node scripts/run-browser-suites.mjs
node scripts/window-log-check.mjs "%LOCALAPPDATA%\\ShavinCalendar\\ShavinCalendar.log"
```

## آنچه هنوز اجرا نشده است

- Snap Layouts ویندوز ۱۱، Aero Snap با Drag بومی Caption و منوی سیستم.
- رفتار واقعی `WM_NCHITTEST` روی `WebView2CompositionControl` (ورودی صفحه در ناحیه‌ی
  Client Island).
- Maximize/Restore/Minimize و تغییر اندازه روی Windows 10/11 و DPI ۱۰۰ تا ۲۰۰ درصد.
- رفتار Taskbar و Alt+Tab و بازگردانی پس از Restart.
- **SHV-15:** توالی گزارش‌شده (`Code=0000` + رفت‌وبرگشت Normal/Maximized) در محیط این
  مخزن بازتولید نشده است. هارنس
  `scripts/windows/Invoke-WindowScenarios.ps1` (چهار سناریوی خودکار و شش سناریوی
  راهنمایی‌شده) و بخش ۳-د-۱ چک‌لیست Windows برای این ماتریس اضافه شده‌اند اما روی
  Windows 10/11 اجرا نشده‌اند؛ نتیجه‌ی آن‌ها باید به‌صورت رکورد `scenario: runtime`
  در `docs/evidence/windows/` ثبت شود.

این موارد در بخش ۳-د چک‌لیست Windows با نتیجه‌ی `NOT RUN` ثبت شده‌اند.
