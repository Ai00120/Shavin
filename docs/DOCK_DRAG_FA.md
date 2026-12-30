# Drag واقعی Dock و Snap موقعیت — P2-04

این سند قرارداد جابه‌جایی خود Dock را ثبت می‌کند: ناحیه‌ی Drag همان جزیره است، آستانه‌ی حرکت کلیک را از Drag جدا می‌کند، رها شدن نزدیک لبه پنجره را با فاصله‌ی قابل تنظیم به لبه می‌چسباند و موقعیت معتبر پس از اجرای دوباره حفظ می‌شود. ردیابی مربوط: `DCK-05` و کاهش ریسک `R-09`.

## تنظیمات پایدار

| کلید | مقادیر | پیش‌فرض | محل ذخیره |
|---|---|---|---|
| `dockSnapDistance` | عدد صحیح ۰ تا ۶۴ (واحد UI: پیکسل؛ Host آن را DIP می‌گیرد)؛ `0` یعنی Snap خاموش | `24` | `preferences` در سند v4 |

مقدار در `storage.js` داخل `PREFERENCE_RULES` اعتبارسنجی می‌شود. مقدار نامعتبر فقط همین کلید را به پیش‌فرض برمی‌گرداند، کلیدهای ناشناخته حفظ می‌شوند و schema همچنان v4 است. کنترل آن در تنظیمات، بخش «Dock»، با گزینه‌های ۰/۸/۱۶/۲۴/۳۲ (و مقدار دستی معتبر) نمایش داده می‌شود؛ بنابراین شرط ADR-011 (UI + apply + persistence) برآورده است.

## تفکیک کلیک از Drag

ماژول خالص `src/ShavinCalendar.App/Web/js/ui/dock-drag.js` مالک تصمیم است:

| رویداد | رفتار |
|---|---|
| `pointerdown` اصلی روی جزیره در حالت Dock | `preventDefault`، شروع ردیابی، لغو تایمر Hover، `setPointerCapture` روی همان `pointerId` و فعال‌سازی شنونده‌های `window` به‌عنوان مسیر پشتیبان |
| حرکت کمتر از آستانه (۵px) | هنوز کلیک است؛ هیچ Drag ارسال نمی‌شود |
| عبور از آستانه | یک بار `bridge.drag(dragId)` و شروع حلقه‌ی حرکت بومی؛ همان لحظه پنجره‌ی سرکوب کلیک و بلوک Hover ست می‌شود |
| `pointerup` پس از Drag | کلیک مصنوعی مرورگر تا ۳۰۰ms سرکوب می‌شود (پنجره از لحظه‌ی شروع Drag تازه می‌شود، چون Drag بومی می‌تواند طولانی‌تر باشد) |
| `pointerup` بدون عبور از آستانه | کلیک معمولی Popup را باز می‌کند |
| `pointercancel` | پایان بی‌اثر؛ نه Drag و نه کلیک |
| `lostpointercapture` | فقط اگر ژست واقعاً Drag شده باشد لغو می‌شود؛ رها شدن خودکار Capture پس از یک کلیک ساده نباید کلیک را ببلعد |
| حرکت یا رویداد مرزی با `buttons=0` در حال ردیابی | پایان امن ژست؛ چون حلقه‌ی بومی می‌تواند `pointerup` را ببلعد |
| `pointerleave` پس از پایان ژست | مرز «نزدیک شدن تازه» است و بلوک Hover را برمی‌دارد؛ هنگام فشرده بودن دکمه این کار انجام نمی‌شود |
| کلیک صفحه‌کلید (Enter/Space) | بدون `pointerdown`، همچنان Popup را باز می‌کند |

**چرا Pointer Capture لازم است (FI-01):** برای ورودی ماوس، Pointer Eventها به‌طور خودکار Capture نمی‌شوند. `pointermove` فقط روی جزیره شنیده می‌شد، بنابراین ژست سریعی که در یک فریم از جزیره بیرون می‌رفت هیچ `pointermove` ای روی جزیره تولید نمی‌کرد و آستانه هرگز رد نمی‌شد. با `setPointerCapture` روی `pointerdown`، حرکت‌ها تا پایان ژست به جزیره هدایت می‌شوند و Drag سریع هم شروع می‌شود. Capture «بهترین تلاش» است: اگر مرورگر آن را رد کند یا در میانه‌ی حرکت از دست بدهد، شنونده‌های `window` که در طول ژست فعال می‌شوند همان حرکت و رها شدن را می‌گیرند، پس ژست بدون خطا ادامه پیدا می‌کند.

**Capture از دست‌رفته (DCK-05):** حرکت پنجره می‌تواند Capture را از بین ببرد. برای همین، در طول ژست شنونده‌های `pointermove`/`pointerup`/`pointercancel` روی `window` (در فاز Capture) هم فعال می‌شوند و فقط وقتی رویداد روی خود جزیره نیست آن را پردازش می‌کنند. اگر `lostpointercapture` برسد، فقط ژستِ Drag لغو می‌شود؛ یک کلیک ساده که Capture آن به‌طور خودکار آزاد شده باید همچنان کلیک بماند. پایان ژست این شنونده‌ها را برمی‌دارد تا هیچ Listener سرگردانی نماند.

پس از Drag، Hover تا خروج و ورود دوباره‌ی اشاره‌گر مسدود می‌ماند تا Popup به‌طور ناخواسته باز نشود. این بلوک در `pointerleave` فقط وقتی برداشته می‌شود که ژستی در جریان نباشد؛ در غیر این صورت حرکت جزیره با اشاره‌گر، «نزدیک شدن تازه» محسوب نمی‌شد و Popup بلافاصله پس از رها شدن باز/بسته می‌شد. `user-select:none`، `-webkit-user-drag:none` و `touch-action:none` روی جزیره از انتخاب متن و Drag پیش‌فرض HTML جلوگیری می‌کنند.

## قرارداد Host و UI

- UI فقط Hit Region و تصمیم آستانه را دارد؛ `MainWindow` مالک حلقه‌ی حرکت پنجره، موقعیت و persistence است.
- پیام‌ها: `{ action: 'drag', dragId }` و `{ action: 'dockSnap', distance }`. Host پاسخ پایان ژست را با `dockDragEnded(dragId, accepted)` به UI می‌فرستد؛ `dragId` همان شناسه‌ی پیام `drag` است تا پاسخ دیررس ژست بعدی را ریست نکند.
- UI مقدار `preferences.dockSnapDistance` را در هر Load و هر تغییر تنظیمات می‌فرستد؛ Host مقدار نامعتبر یا خارج از بازه را به بازه‌ی ۰ تا ۶۴ محدود می‌کند.
- **حلقه‌ی حرکت بومی (DCK-05):** `DragMove()` WPF به این واقعیت وابسته است که WPF خودش فشار دکمه را دیده باشد؛ فشاری که از سطح WebView2 می‌آید می‌تواند این حالت را کهنه یا رهاشده بگذارد و ژست «رد» شود. به همین دلیل `RunDragLoop()` روی یک `DispatcherFrame` با تایمر ۸ms موقعیت جهانی اشاره‌گر را از `GetCursorPos` می‌خواند، با `DockDragFollow.Follow` اختلاف را روی کادر شروع اعمال می‌کند و با `SetWindowPos` (فقط جابه‌جایی، بدون تغییر اندازه/Z-order/فعال‌سازی) می‌نویسد. `Escape` حلقه را لغو و کادر شروع را برمی‌گرداند. محاسبه در پیکسل دستگاه است، پس در مقیاس‌های مختلف DPI یک پیکسل حرکت اشاره‌گر یک پیکسل حرکت پنجره است.
- **پایان ژست:** پس از بازگشت حلقه، `CompleteDockDrag()` فقط در حالت Dock اجرا می‌شود: موقعیت نهایی خوانده، Snap اعمال، تایمر ذخیره متوقف و موقعیت ذخیره می‌شود. `CompletePopupDrag()` برای Popup موقعیت رهاشده را با همان هندسه‌ی canonical داخل WorkArea مانیتور مالک Clamp و در `PopupPosition` ذخیره می‌کند؛ `CompleteWindowDrag()` برای Full همان کار را بدون Snap انجام می‌دهد. سپس Host پاسخ `dockDragEnded(dragId, accepted)` را می‌فرستد؛ اگر ژست جابه‌جایی نکرده باشد `accepted:false` است و UI فقط Tracker را آزاد می‌کند.
- **Drag رد‌شده (FI-04):** اگر دکمه پیش از شروع حلقه رها شده باشد (ژست سریع می‌تواند پیش از پردازش پیام bridge تمام شود)، `TryNativeDrag()` با کد `0000` در لاگ ثبت می‌کند و `false` برمی‌گرداند؛ در این حالت هیچ‌کدام از `CompleteDockDrag()`/`CompletePopupDrag()`/`CompleteWindowDrag()` اجرا **نمی‌شوند**، بنابراین Drag شکست‌خورده نه Snap می‌کند و نه موقعیت را ذخیره می‌کند. کد خطا فقط عدد است و هیچ محتوای کاربری در لاگ نمی‌رود.
- **حین Drag:** `_nativeDragActive` در طول حلقه ست است. در این بازه `OnLocationChanged` موقعیت را به‌روز می‌کند اما تایمر ذخیره را شروع نمی‌کند (فقط موقعیت Snap‌شده‌ی پایان Drag ذخیره می‌شود)، `OnDisplayEnvironmentChanged` پنجره را جابه‌جا نمی‌کند و `OnDeactivated` Popup را نمی‌بندد تا با حلقه‌ی Drag نجنگد؛ پایان Drag با `DockSnap` روی نقشه‌ی جدید مانیتورها دوباره Clamp می‌شود. تایمرهای ذخیره‌ی معلق پیش از شروع حلقه متوقف می‌شوند تا یک نقطه‌ی میانی ذخیره نشود.
- **مالک مانیتور:** `GetDockMonitor()` برای محاسبه‌ی هم‌پوشانی از `DockGeometry.FindMonitorIndexForPlacement` استفاده می‌کند که اندازه‌ی DIP را با مقیاس **هر مانیتور کاندید** تبدیل می‌کند؛ استفاده از مقیاس پنجره در میانه‌ی Drag بین نمایشگرهای مختلف DPI می‌تواند مانیتور اشتباه را انتخاب کند.
- **Region پنجره (FI-06):** `ApplyWindowRegion()` اندازه را از `ActualWidth/ActualHeight` می‌گیرد که در Layout Pass به‌روز می‌شود، نه با انتساب `Width/Height`. `SetMode` پیش از آن `UpdateLayout()` را صدا می‌زند و `OnSizeChanged` برای هر سه حالت Region را دوباره اعمال می‌کند؛ بدون این، گذار Dock→Popup می‌توانست Popup را به کادر کوچک Dock ببرد.
- **تغییر DPI:** `OnDpiChanged()` Region را به‌روز می‌کند و در حالت Dock موقعیت را با مقیاس جدید دوباره داخل Work Area Clamp و ذخیره می‌کند؛ همان مختصات دستگاه در مقیاس جدید اندازه‌ی DIP متفاوتی دارد.

## الگوریتم Snap

`src/ShavinCalendar.Core/DockSnap.cs` یک تابع خالص و تست‌پذیر است:

1. پنجره همیشه با حاشیه‌ی ۸ DIP داخل Work Area صفحه‌ی جاری نگه داشته می‌شود (min/max work area).
2. اگر `dockSnapDistance` صفر باشد، فقط Clamp انجام می‌شود و هیچ چسبیدنی رخ نمی‌دهد.
3. اگر فاصله‌ی افقی تا لبه‌ی چپ یا راست کمتر یا مساوی مقدار تنظیم‌شده باشد، به همان لبه می‌چسبد؛ همین قاعده برای بالا/پایین جداگانه اعمال می‌شود.
4. Snap فقط پس از رها شدن دکمه اعمال می‌شود، نه در میانه‌ی Drag؛ بنابراین پنجره هنگام حرکت به لبه نمی‌چسبد و Drag دور از لبه همیشه Undock می‌کند.
5. Work Area از مانیتور مالک (`GetDockMonitor`) گرفته می‌شود و انتخاب مالک با مقیاس هر مانیتور کاندید انجام می‌شود (P2-06).

## حرکت آزاد، Undock و نسخه‌ی قابل‌حمل

- **Host:** حلقه‌ی بومی موقعیت را در هر تیک از اختلاف اشاره‌گر می‌سازد، پس پنجره دقیقاً زیر اشاره‌گر می‌ماند و «گیر کردن» روی لبه ندارد. Snap فقط در `CompleteDockDrag()` اجرا می‌شود؛ اگر رها شدن بیش از `dockSnapDistance` از لبه فاصله داشته باشد، پنجره شناور می‌ماند. چرخه‌ی Dock→Undock→Dock هیچ حالت اضافه‌ای ندارد: Tracker پیش از هر فشار جدید ریست می‌شود و `_activeDockDragId` پس از پایان ژست پاک می‌شود.
- **نسخه‌ی قابل‌حمل (بدون Host):** `js/ui/panel-drag.js` یک مدل خالص است که همان سیاست را روی جعبه‌ی `#dockView` اجرا می‌کند: `createPanelDrag` با آستانه‌ی ۱px (چون Tracker اصلی آستانه‌ی ۵px را قبلاً رد کرده)، `snapPanelBox` با فاصله‌ی Snap ذخیره‌شده و حاشیه‌ی ۸px، `clampPanelBox` داخل Work Area، و `findPanelWorkArea` با بیشترین هم‌پوشانی و سپس نزدیک‌ترین مانیتور. `PANEL_EDGE_MARGIN_PX` و `PANEL_EDGES` با `DockSnap.EdgeMargin`/`DockSnapEdges` هم‌خوان‌اند و `tests-js/panel-drag.test.js` این هم‌خوانی را بررسی می‌کند.
- در نسخه‌ی قابل‌حمل، `#dockView` در اولین Drag به `position:fixed` با اندازه‌ی جزیره تبدیل می‌شود تا جزیره و Badge با هم حرکت کنند؛ تغییر اندازه‌ی پنجره با `clampPreviewDock()` جعبه را داخل Viewport برمی‌گرداند. بدون این، Drag در مرورگر هیچ حرکتی نداشت و جزیره ثابت می‌ماند.
- **حالت‌های شکست:** جعبه‌ی خراب Work Area کنار گذاشته می‌شود، `clampSnapDistance` مقدار نامعتبر را به پیش‌فرض و خارج از بازه را به ۰/۶۴ می‌برد، و `pointercancel`/`Escape` جعبه را به موقعیت شروع برمی‌گرداند. هیچ‌کدام NaN تولید نمی‌کنند.

## ماندگاری موقعیت

موقعیت به‌صورت یک مقدار اتمیک `DockPosition` (`px1|<left>|<top>`، مختصات دستگاه) در `HKCU\Software\ShavinCalendar` ذخیره می‌شود؛ جفت قدیمی `DockLeft`/`DockTop` فقط برای مهاجرت خوانده می‌شود و دیگر نوشته نمی‌شود. `DockPosition` در Core متن invariant را می‌سازد و فقط اعداد متناهی را می‌پذیرد؛ `NaN`، `Infinity` و متن خراب نادیده گرفته می‌شوند و مکان پیش‌فرض استفاده می‌شود. موقعیت معتبر در `SetMode('dock')`، تغییر نمایشگر و تغییر DPI دوباره Clamp می‌شود. پس از هر Drag، مقدار Snap‌شده ذخیره می‌شود؛ بنابراین اجرای دوباره همان موقعیت را بازمی‌گرداند.

موقعیت Popupِ Drag‌شده یک مقدار مستقل `PopupPosition` با همان قالب canonical (`px1|<left>|<top>`) است. فقط `CompletePopupDrag()` آن را می‌نویسد؛ بازکردن برنامه‌ای، تغییر اندازه‌ی Popup، تغییر نمایشگر/DPI و `OnLocationChanged` هیچ‌وقت مقدار ذخیره‌شده را بازنویسی نمی‌کنند. `DockGeometry.ResolvePopup` مقدار را به مانیتور مالک (بیشترین هم‌پوشانی، سپس نزدیک‌ترین) نسبت می‌دهد و با حاشیه‌ی ۸ DIP داخل WorkArea همان مانیتور Clamp می‌کند؛ بنابراین پنجره‌ای که مانیتورش قطع شده یا WorkArea آن کوچک شده، همچنان در دسترس می‌ماند. مقدار نامعتبر/نامتناهی یا نبودِ مقدار به همان `PlacePopup` نسبت به Dock برمی‌گردد، پس نخستین اجرا و رفتار پیش‌فرض بدون تغییر است. هر بازکردن Popup، از جمله Hover، موقعیت ذخیره‌شده را بازیابی می‌کند؛ گذار Hover (`activate:false`، `source: 'hover'` و ردیابی اشاره‌گر) دست‌نخورده است و اگر Popup دور از Dock باشد، بسته‌شدن Hover همان قاعده‌ی `outside` را دارد.

## تست

```bash
node --test tests-js/dock-drag.test.js
node --test tests-js/panel-drag.test.js
node --test tests-js/*.test.js
npm run check
dotnet test src/ShavinCalendar.Core.Tests/ShavinCalendar.Core.Tests.csproj
python3 -m http.server 8099 --bind 127.0.0.1 --directory src/ShavinCalendar.App/Web &
node tests-js/browser/dock-drag.mjs
node tests-js/browser/panel-drag.mjs
node tests-js/browser/dock-hover.mjs
node tests-js/browser/popup-dismiss.mjs
node tests-js/browser/host-bridge.mjs
bash scripts/test-all.sh
```

- تست واحد JS (`dock-drag.test.js`): آستانه، Tap، Drag یک‌باره، `buttons=0`، دکمه‌ی غیراصلی، `pointercancel`، clamp، اعتبارسنجی و round-trip کلید `dockSnapDistance`، همگامی ثابت‌های C#/JS، قرارداد متنی Host/UI و ثابت‌های `setPointerCapture`/`lostpointercapture`/یک‌تایی هندلر `pointercancel`/`TryNativeDrag`/`RunDragLoop`/`dockDragEnded`/`UpdateLayout`/`OnDpiChanged`.
- تست واحد JS (`panel-drag.test.js`): حرکت آزاد، Snap چپ/راست با مرز شامل فاصله، Drag دور از لبه (Undock)، چرخه‌ی سه‌باره‌ی Dock/Undock، Snap و Clamp روی مانیتور دوم، مانیتور حذف‌شده (نزدیک‌ترین)، فاصله‌ی بین دو نمایشگر، Snap خاموش با ۰، Tap، Cancel، `buttons=0`، Work Area خراب، هم‌خوانی حاشیه/بیت‌های لبه با C# و اتصال مدل به UI/Host.
- تست واحد .NET (`DockSnapTests` + `DockDragFollowTests`): Snap چپ/راست/بالا/پایین، مرز شامل فاصله، خاموش بودن با صفر، Clamp داخل Work Area، Work Area کوچک‌تر از پنجره، Work Area مانیتور دوم، رد کردن مختصات نامتناهی، و ریاضی حلقه‌ی حرکت (اختلاف دقیق، مقیاس DPI، ورودی نامتناهی، آستانه‌ی حرکت).
- تست واحد .NET (`PopupPositionTests`): نبودِ مقدار و رفتار پیش‌فرض یکسان با `PlacePopup`، بازیابی دقیق روی مانیتور ۱۰۰٪ و ۱۵۰٪، Clamp موقعیت بیرون از WorkArea، مانیتور حذف‌شده (نزدیک‌ترین)، WorkArea کوچک‌شده، مختصات نامتناهی، لیست خالی مانیتور و کوچک‌شدن Popup روی WorkArea کوچک.
- تست واحد JS (`popup-position.test.js`): وجود کلید `PopupPosition` با همان قالب canonical، بازیابی در همه‌ی بازکردن‌ها از جمله Hover، ذخیره فقط از `CompletePopupDrag`، و این‌که مسیر جای‌گذاری برنامه‌ای یا `OnLocationChanged` مقدار ذخیره‌شده را بازنویسی نمی‌کند.
- تست Chromium با Host ساختگی (`dock-drag.mjs`): کلیک کوتاه Popup را باز می‌کند و Drag نمی‌فرستد؛ عبور از آستانه یک `drag` با `dragId` می‌فرستد و Popup را باز نمی‌کند؛ **ژست سریعی که در یک حرکت از جزیره بیرون می‌رود هم Drag می‌شود (بدون Capture این تست شکست می‌خورد)**؛ پاسخ `dockDragEnded` ژست را می‌بندد و پاسخ کهنه ژست بعدی را ریست نمی‌کند؛ Hover پس از Drag تا نزدیک شدن تازه باز نمی‌شود؛ حرکت زیر آستانه کلیک است؛ `pointercancel` بی‌اثر است؛ مقدار Snap در Load، تغییر تنظیمات و ذخیره به Host می‌رسد.
- تست Chromium بدون Host (`panel-drag.mjs`): حرکت آزاد جزیره و جعبه‌ی `#dockView`، Snap چپ، Drag دور از لبه، چرخه‌ی تکراری، و Clamp پس از کوچک شدن Viewport.

## رویه‌ی تست دستی روی Windows

1. جزیره را با یک حرکت سریع (بیش از ۱۰۰ پیکسل در یک حرکت) بگیرید و رها کنید: پنجره باید همراه اشاره‌گر آمده باشد (قبلاً هیچ حرکتی رخ نمی‌داد).
2. روی جزیره کلیک کوتاه کنید بدون حرکت: Popup باز می‌شود و پنجره جابه‌جا نمی‌شود.
3. جزیره را به وسط صفحه بکشید و رها کنید: بدون Snap می‌ماند؛ نزدیک لبه (کمتر از ۲۴ DIP) رها کنید: با فاصله‌ی ۸ DIP به لبه می‌چسبد.
4. برنامه را ببندید و دوباره اجرا کنید: Dock در همان موقعیت است.
5. مقیاس نمایشگر را از ۱۰۰٪ به ۱۵۰٪ تغییر دهید: Dock داخل Work Area می‌ماند و بریده نمی‌شود.
6. مانیتور دوم را قطع کنید: Dock روی مانیتور باقی‌مانده و داخل Work Area است.
7. جزیره را از لبه به وسط بکشید و رها کنید: باید Undock شود و شناور بماند؛ این چرخه را سه بار تکرار کنید: هر بار همان جعبه‌ی شروع بازمی‌گردد.
8. در میانه‌ی Drag کلید `Escape` را بزنید: پنجره به کادر شروع برمی‌گردد و چیزی ذخیره نمی‌شود.
9. هدر Popup را بکشید: پنجره جابه‌جا می‌شود و Popup در میانه‌ی Drag بسته نمی‌شود؛ پس از بستن و بازکردن دوباره (کلیک روی جزیره)، با Hover و پس از restart، Popup در همان موقعیت بازمی‌شود. آن را تا بیرون از WorkArea بکشید: پس از رها شدن داخل WorkArea Clamp می‌شود. اگر موقعیت ذخیره‌شده دور از Dock باشد، Hover راهروی عبور ندارد و با قاعده‌ی `outside` بسته می‌شود.
10. پس از هر Drag، لاگ فقط برای همان مواردی که در بریج صریح آمده باید خط `Native window drag was refused. Code=0000; Reason=…` داشته باشد (دکمه پیش از شروع حلقه رها شده، اشاره‌گر یا پنجره در دسترس نیست، Drag دیگری در جریان است، یا نمای Fullscreen)؛ این خط حالا `Mode`، `Presentation` و `Box` را هم دارد و هر گذارِ حالت پنجره یک خط `Window state changed. Source=native|host; From=…; To=…` تولید می‌کند. هیچ Drag رد‌شده‌ای نباید همراه با تغییر Normal/Maximized باشد و هیچ حالتی نباید بی‌دلیل بین Normal و Maximized بچرخد (SHV-15). ابزار بررسی لاگ: `node scripts/window-log-check.mjs <logfile>`.

## محدودیت‌های شناخته‌شده

- **Windows tested: NO** در این اجرا. Drag واقعی WPF/WebView2، حلقه‌ی `DispatcherFrame`، Snap روی لبه‌ی صفحه، رفتار چندمانیتوره و بازگردانی Registry پس از restart نیازمند اجرای واقعی روی Windows است و در Linux شبیه‌سازی نشده است.
- آستانه‌ی Drag ثابت ۵px است و در این وظیفه قابل تنظیم نشده؛ فقط فاصله‌ی Snap قابل تنظیم است.
- نشانگر بصری Snap (Highlight لبه) اضافه نشده است.
- در Drag از هدر Popup، Snap فقط در حالت Dock اعمال می‌شود؛ موقعیت رهاشده‌ی Popup با همان هندسه‌ی canonical داخل WorkArea مانیتور مالک Clamp و در `PopupPosition` ذخیره می‌شود و پس از تغییر حالت/restart بازمی‌گردد. Drag پنجره‌ی Full و حالت تمام‌صفحه رفتار قبلی خود را دارند (تمام‌صفحه عمداً جابه‌جا نمی‌شود).
- حلقه‌ی حرکت دستی (`GetCursorPos` + `IsLeftButtonDown` + `SetWindowPos`) جای `DragMove()` را گرفته و در Linux فقط ریاضی آن (`DockDragFollow`) تست شده است؛ رفتار واقعی با WebView2، تغییر DPI در میانه‌ی Drag، پنجره‌ی Topmost و Session Lock هنوز روی Windows تأیید نشده است.
- پاسخ `dockDragEnded` از Host با `ExecuteScriptAsync` فرستاده می‌شود؛ ترتیب واقعی آن نسبت به `pointerup` و رفتار WebView2 هنگام Unload صفحه روی Windows تأیید نشده است. UI با `dragId` پاسخ کهنه را نادیده می‌گیرد و در بدترین حالت Tracker با `pointerup` محلی بسته می‌شود.
- **SHV-15 (تشخیص و بازتولید):** ترتیب تصمیم Drag حالا پیش از هر تغییر حالت پنجره است
  (`WindowDragPolicy.Plan` در Core)، پس یک Drag رد‌شده `Normal→Maximized` تولید نمی‌کند؛
  این نقص با خواندن کد و با تست قطعی `WindowInteractionTests` نشان داده شده است، نه با
  بازتولید روی Windows. توالی گزارش‌شده (`Code=0000` + رفت‌وبرگشت Normal/Maximized) در
  محیط این مخزن **NOT REPRODUCED** است؛ Harness ویندوزی
  `scripts/windows/Invoke-WindowScenarios.ps1` و بررسی‌کنندهٔ لاگ
  `scripts/window-log-check.mjs` برای همان ماتریس اضافه شده‌اند و اجرای آن‌ها روی
  Windows 10/11 هنوز **NOT RUN** است. جزئیات در
  `docs/evidence/shv-15-native-drag-reproduction.md`.
