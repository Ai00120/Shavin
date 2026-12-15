# Drag واقعی Dock و Snap موقعیت — P2-04

این سند قرارداد جابه‌جایی خود Dock را ثبت می‌کند: ناحیه‌ی Drag همان Orb است، آستانه‌ی حرکت کلیک را از Drag جدا می‌کند، رها شدن نزدیک لبه پنجره را با فاصله‌ی قابل تنظیم به لبه می‌چسباند و موقعیت معتبر پس از اجرای دوباره حفظ می‌شود. ردیابی مربوط: `DCK-05` و کاهش ریسک `R-09`.

## تنظیمات پایدار

| کلید | مقادیر | پیش‌فرض | محل ذخیره |
|---|---|---|---|
| `dockSnapDistance` | عدد صحیح ۰ تا ۶۴ (واحد UI: پیکسل؛ Host آن را DIP می‌گیرد)؛ `0` یعنی Snap خاموش | `24` | `preferences` در سند v3 |

مقدار در `storage.js` داخل `PREFERENCE_RULES` اعتبارسنجی می‌شود. مقدار نامعتبر فقط همین کلید را به پیش‌فرض برمی‌گرداند، کلیدهای ناشناخته حفظ می‌شوند و schema همچنان v3 است. کنترل آن در تنظیمات، بخش «Dock»، با گزینه‌های ۰/۸/۱۶/۲۴/۳۲ (و مقدار دستی معتبر) نمایش داده می‌شود؛ بنابراین شرط ADR-011 (UI + apply + persistence) برآورده است.

## تفکیک کلیک از Drag

ماژول خالص `src/ShavinCalendar.App/Web/js/ui/dock-drag.js` مالک تصمیم است:

| رویداد | رفتار |
|---|---|
| `pointerdown` اصلی روی Orb در حالت Dock | شروع ردیابی، لغو تایمر Hover |
| حرکت کمتر از آستانه (۵px) | هنوز کلیک است؛ هیچ Drag ارسال نمی‌شود |
| عبور از آستانه | یک بار `bridge.drag()` و شروع `DragMove` بومی |
| `pointerup` پس از Drag | کلیک مصنوعی مرورگر تا ۳۰۰ms سرکوب می‌شود |
| `pointerup` بدون عبور از آستانه | کلیک معمولی Popup را باز می‌کند |
| `pointercancel` | پایان بی‌اثر؛ نه Drag و نه کلیک |
| کلیک صفحه‌کلید (Enter/Space) | بدون `pointerdown`، همچنان Popup را باز می‌کند |

پس از Drag، Hover تا خروج و ورود دوباره‌ی اشاره‌گر مسدود می‌ماند تا Popup به‌طور ناخواسته باز نشود. `user-select:none`، `-webkit-user-drag:none` و `touch-action:none` روی Orb از انتخاب متن و Drag پیش‌فرض HTML جلوگیری می‌کنند.

## قرارداد Host و UI

- UI فقط Hit Region و تصمیم آستانه را دارد؛ `MainWindow` مالک `DragMove()`، موقعیت پنجره و persistence است.
- پیام‌های جدید: `{ action: 'drag' }` (بدون تغییر) و `{ action: 'dockSnap', distance }`. action جدید در `BridgeMessageValidator.AllowedActions` مجاز شده و Host مقدار را با `DockSnap.ClampDistance` محدود می‌کند.
- UI مقدار `preferences.dockSnapDistance` را در هر Load و هر تغییر تنظیمات می‌فرستد؛ Host مقدار نامعتبر یا خارج از بازه را به بازه‌ی ۰ تا ۶۴ محدود می‌کند.
- `DragMove()` تا رها شدن دکمه بلوکه می‌شود. پس از بازگشت آن، `CompleteDockDrag()` فقط در حالت Dock اجرا می‌شود: موقعیت نهایی خوانده، Snap اعمال، تایمر ذخیره متوقف و موقعیت ذخیره می‌شود.

## الگوریتم Snap

`src/ShavinCalendar.Core/DockSnap.cs` یک تابع خالص و تست‌پذیر است:

1. پنجره همیشه با حاشیه‌ی ۸ DIP داخل Work Area صفحه‌ی جاری نگه داشته می‌شود (min/max work area).
2. اگر `dockSnapDistance` صفر باشد، فقط Clamp انجام می‌شود و هیچ چسبیدنی رخ نمی‌دهد.
3. اگر فاصله‌ی افقی تا لبه‌ی چپ یا راست کمتر یا مساوی مقدار تنظیم‌شده باشد، به همان لبه می‌چسبد؛ همین قاعده برای بالا/پایین جداگانه اعمال می‌شود.
4. Snap فقط پس از رها شدن دکمه اعمال می‌شود، نه در میانه‌ی Drag؛ بنابراین پنجره هنگام حرکت به لبه نمی‌چسبد.
5. Work Area از صفحه‌ی میزبان پنجره گرفته می‌شود؛ بازطراحی چندمانیتوره در P2-06 است و این وظیفه فقط از Work Area جاری استفاده می‌کند.

## ماندگاری موقعیت

موقعیت در `HKCU\Software\ShavinCalendar` با کلیدهای `DockLeft` و `DockTop` ذخیره می‌شود. `DockPosition` در Core متن invariant را می‌سازد و فقط اعداد متناهی را می‌پذیرد؛ `NaN`، `Infinity` و متن خراب نادیده گرفته می‌شوند و مکان پیش‌فرض استفاده می‌شود. موقعیت معتبر در `SetMode('dock')` و تغییر نمایشگر دوباره Clamp می‌شود. پس از هر Drag، مقدار Snap‌شده ذخیره می‌شود؛ بنابراین اجرای دوباره همان موقعیت را بازمی‌گرداند.

## تست

```bash
node --test tests-js/dock-drag.test.js
node --test tests-js/*.test.js
npm run check
dotnet test src/ShavinCalendar.Core.Tests/ShavinCalendar.Core.Tests.csproj
python3 -m http.server 8099 --bind 127.0.0.1 --directory src/ShavinCalendar.App/Web &
node tests-js/browser/dock-drag.mjs
node tests-js/browser/dock-hover.mjs
node tests-js/browser/popup-dismiss.mjs
node tests-js/browser/host-bridge.mjs
bash scripts/test-all.sh
```

- تست واحد JS: آستانه، Tap، Drag یک‌باره، `buttons=0`، دکمه‌ی غیراصلی، `pointercancel`، clamp، اعتبارسنجی و round-trip کلید `dockSnapDistance`، همگامی ثابت‌های C#/JS و قرارداد متنی Host/UI.
- تست واحد .NET: Snap چپ/راست/بالا/پایین، مرز شامل فاصله، خاموش بودن با صفر، Clamp داخل Work Area، Work Area کوچک‌تر از پنجره، Work Area مانیتور دوم و رد کردن مختصات نامتناهی.
- تست Chromium با Host ساختگی: کلیک کوتاه Popup را باز می‌کند و Drag نمی‌فرستد؛ عبور از آستانه یک `drag` می‌فرستد و Popup را باز نمی‌کند؛ حرکت زیر آستانه کلیک است؛ `pointercancel` بی‌اثر است؛ مقدار Snap در Load، تغییر تنظیمات و ذخیره به Host می‌رسد.

## محدودیت‌های شناخته‌شده

- **Windows tested: NO** در این اجرا. Drag واقعی WPF/WebView2، Snap روی لبه‌ی صفحه، رفتار چندمانیتوره و بازگردانی Registry پس از restart نیازمند اجرای واقعی روی Windows است و در Linux شبیه‌سازی نشده است.
- آستانه‌ی Drag ثابت ۵px است و در این وظیفه قابل تنظیم نشده؛ فقط فاصله‌ی Snap قابل تنظیم است.
- نشانگر بصری Snap (Highlight لبه) اضافه نشده است.
- بازطراحی چندمانیتوره (P2-06)، منوی راست‌کلیک/wheel (P2-05) و تنظیمات کامل UI خارج از محدوده بودند.
- در Drag از هدر Popup رفتار قبلی حفظ شده و Snap فقط در حالت Dock اعمال می‌شود.
