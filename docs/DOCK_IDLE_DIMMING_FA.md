# تیره‌شدن Dock در حالت بی‌استفاده (SHV-11)

نسخه: `4.12.0-preview.1` — وضعیت: Developer Preview

## مسئله

Dock یک جزیره‌ی همیشه‌روی صفحه است. اگر همیشه با همان شفافیت و درخشش کامل
بماند، در گوشه‌ی دسکتاپ چیزی است که کاربر نگاهش نمی‌کند ولی دیده می‌شود. راه‌حل
ساده‌ی «شفافیت پنجره را کم کن» درست نیست: `windowOpacity` (P7-01) یک انتخاب
کاربر برای همه‌ی سطح‌های برنامه است و نباید برای رفتار Dock بازنویسی شود.
بنابراین این قابلیت یک تنظیم مستقل است، نه یک حالت از `windowOpacity`.

## سه کلید پایدار

| کلید | بازه | پیش‌فرض | معنا |
|---|---|---|---|
| `dockIdleDimEnabled` | `true`/`false` | `false` | قابلیت روشن است یا نه |
| `dockIdleDelayMs` | ۳۰۰۰ تا ۱۲۰۰۰۰ | `15000` | چقدر بی‌استفاده بماند تا تیره شود |
| `dockIdleOpacity` | ۳۰ تا ۹۵ | `55` | شفافیت هدف، نسبت به `windowOpacity` |

همه additive و optional هستند: `schemaVersion` همان ۵ است، مهاجرت اجرا نمی‌شود
و سندی که این کلیدها را ندارد با پیش‌فرض‌های بالا باز می‌شود. مقدار نامعتبر فقط
همان کلید را به پیش‌فرض برمی‌گرداند و در `meta.preferenceIssues.invalid` فقط
**نام** کلید ثبت می‌شود.

محدوده‌ها دو اعلان دارند و باید یکی بمانند:

- `js/core/appearance.js`: `DOCK_IDLE_DELAY_MIN_MS`، `DOCK_IDLE_DELAY_MAX_MS`،
  `DOCK_IDLE_DELAY_DEFAULT_MS`، `DOCK_IDLE_OPACITY_MIN_PERCENT`،
  `DOCK_IDLE_OPACITY_MAX_PERCENT`، `DOCK_IDLE_OPACITY_DEFAULT_PERCENT`،
  `DOCK_IDLE_ENABLED_DEFAULT` و `DOCK_IDLE_PREVIEW_FLOOR`.
- `src/ShavinCalendar.Core/DockIdleDimming.cs`: `MinDelayMs`، `MaxDelayMs`،
  `DefaultDelayMs`، `MinOpacityPercent`، `MaxOpacityPercent`،
  `DefaultOpacityPercent`، `DefaultEnabled`، `OpacityFloor` و `SafetyPollMs`.

`tests-js/dock-idle-dim.test.js` این دو اعلان را مقایسه می‌کند، پس تغییر یکی
بدون دیگری تست را می‌شکند.

## چرا پیش‌فرض خاموش است

تیره‌شدن یک تغییر رفتار قابل‌مشاهده در یک سطح همیشه‌روی صفحه است. تا وقتی
مالک محصول صریحاً تصمیم نگیرد، پیش‌فرض امن «بدون تغییر» است: `false`. کاربر
می‌تواند هم تأخیر و هم شفافیت هدف را انتخاب کند.

## مقدار مؤثر

```
effective = windowOpacity × (dockIdleOpacity / 100)
effective = max(effective, 0.35)        // DockIdleDimming.OpacityFloor
```

- `windowOpacity` خودش هرگز نوشته نمی‌شود؛ فقط خوانده می‌شود. با خروج از حالت
  تیره دقیقاً همان مقداری برمی‌گردد که کاربر انتخاب کرده است.
- کف `0.35` یعنی داک هرگز شفافیت صفر یا ناخوانا نمی‌گیرد. برای مقایسه: کف
  شفافیت پنجره ۰٫۶ است، پس با `windowOpacity = 100%` و `dockIdleOpacity = 30%`
  نتیجه ۰٫۳ است و به کف ۰٫۳۵ می‌رسد؛ با `windowOpacity = 60%` نتیجه ۰٫۲۱ است و
  باز هم به ۰٫۳۵ می‌رسد.
- تیره‌شدن فقط **رنگ** را عوض می‌کند: جعبه‌ی پنجره، ناحیه‌ی Hit-test، Region
  کپسولی و رفتار کلیک دست‌نخورده می‌مانند، پس داک در حالت تیره هم کلیک‌پذیر است.

## چه زمانی تیره می‌شود

`DockIdleDimming.CanDim(conditions)` در Core یک تابع خالص است و Host فقط
واقعیت‌ها را می‌دهد:

| شرط | یعنی |
|---|---|
| `Enabled` | کاربر روشن کرده است |
| `InDockMode` | پنجره در حالت Dock است (Popup/Full هرگز) |
| `!PointerInside` | نشانگر روی جزیره نیست (از نمونه‌ی واقعی مکان‌نما) |
| `!OverlayOpen` | مودال یا دیالوگ بومی باز نیست |
| `!WindowActive` | پنجره فعال/فوکوس‌دار نیست |
| `!HighContrast` | تم کنتراست بالا یا `SystemParameters.HighContrast` نیست |
| `!Dragging` | درگ بومی در جریان نیست |
| `!Dormant` | پنجره Load شده، دیده می‌شود، Minimize نیست و خروج شروع نشده |

## ماشین حالت و تایمر

`DockIdleSession` (Core، خالص) سه حالت دارد:

```
Idle ──Arm()──▶ Waiting ──Expire(token)──▶ Dimmed
  ▲                │                          │
  └──── Reset() ◀──┴──────────────────────────┘
```

- هر `Arm()` یک توکن تازه می‌سازد. کال‌بکی که با توکن قدیمی برسد
  (`Expire(oldToken)`) هیچ کاری نمی‌کند، پس تایمری که پس از تغییر حالت یا ورود
  نشانگر در صف مانده باشد نمی‌تواند داک را تیره کند.
- `Reset()` گزارش می‌دهد که آیا چیزی برای بازگرداندن بود؛ Host فقط در همان
  حالت شفافیت را دوباره رسم می‌کند.
- تایمر یک `DispatcherTimer` با اولویت `Normal` است، یک نمونه در هر لحظه
  (`_dockIdleTimer`)، و در `Closed` متوقف و رها می‌شود. فرکانس بالا وجود ندارد:
  یک تایمر با تأخیر انتخاب‌شده (حداقل ۳ ثانیه) و، پس از تیره‌شدن، **یک** نمونه‌ی
  ایمنی هر `SafetyPollMs` (۱۰۰۰ میلی‌ثانیه) برای گرفتن نشانگری که صفحه دیگر
  نمی‌بیند. مقدارها در Core اعلام شده‌اند تا تست بتواند آن‌ها را ببیند.

## بازگردانی فوری

شفافیت کامل بلافاصله (بدون محو) در این رخدادها برمی‌گردد:

- ورود نشانگر به جزیره: پیام `dockPointer` با `inside: true` از صفحه، یا
  `MouseEnter` خود WPF.
- فوکوس/فعال‌سازی پنجره (`Activated`).
- هر کلیک (`PreviewMouseDown`).
- تغییر حالت به Popup/Full (`SetMode`).
- باز شدن مودال (`uiState.overlayOpen`).
- تغییر تم به کنتراست بالا، تغییر نمایشگر/DPI، بازگشت از Sleep و بارگذاری
  دوباره‌ی صفحه (هر سه از نمونه‌ی واقعی مکان‌نما دوباره ارزیابی می‌شوند).

ترک جزیره فقط تایمر را از نو شروع می‌کند؛ محو‌شدن (۱۸۰ میلی‌ثانیه) تنها وقتی
اجرا می‌شود که `AnimationsReduced` (تنظیم `reducedMotion`،
`SystemParameters.ClientAreaAnimation` یا `SystemParameters.HighContrast`) روشن
نباشد. `reducedMotion` حالت تیره را حذف نمی‌کند، فقط گذار را.

## مرز Native/WebView

جزیره و دسکتاپ یک پنجره‌اند، پس رویداد `pointerleave` صفحه در همه‌ی حالت‌ها
قابل‌اعتماد نیست (بارگذاری دوباره‌ی صفحه، جابه‌جایی پنجره زیر نشانگر ساکن).
Host پیش از هر تیره‌کردن، مکان واقعی نشانگر را با `GetCursorPos` می‌سنجد و اگر
نشانگر داخل مستطیل پنجره باشد تیره نمی‌کند. اگر مکان‌نما یا مستطیل پنجره
خوانده نشود، فرض «روی داک» است: تیره‌شدن هرگز بر پایه‌ی حدس انجام نمی‌شود.

## تنظیمات و پیش‌نمایش

- `#dockIdleDimSetting` (چک‌باکس، با یک نام دیداری از طریق `checkRow`)،
  `#dockIdleDelaySelect` و `#dockIdleOpacitySelect` (هر دو با دکمه‌ی بازگردانی
  خودشان، `data-reset-setting`). سوئیچ دکمه‌ی بازگردانی جدا ندارد، مثل بقیه‌ی
  سوئیچ‌های همین دیالوگ؛ «بازگردانی ظاهر» هر سه کلید را برمی‌گرداند.
- `#dockIdlePreview` یک ترکیب کوچک‌شده‌ی واقعی از جزیره است (`.dock-orb`،
  `.dock-mark`، ساعت/روز/ماه) که از همان توکن‌های تم رسم می‌شود،
  `pointer-events:none` است (پس کلیک تنظیمات را نمی‌بلعد) و
  `dockIdlePreviewOpacity()` همان فرمول Host را با کف `DOCK_IDLE_PREVIEW_FLOOR`
  حساب می‌کند. مقدار از `state.prefs` زنده خوانده می‌شود، نه از عکس لحظه‌ی باز
  شدن دیالوگ، پس دو تغییر در یک نشست هر دو در پیش‌نمایش دیده می‌شوند.
- در تم `high-contrast` و `@media (forced-colors: active)` پیش‌نمایش با
  `opacity:1!important` مات می‌ماند، مثل Host.
- هر سه کلید در محدوده‌ی **بازگردانی ظاهر** (`APPEARANCE_RESET_KEYS`) هستند و
  در پروفایل‌ها (`PROFILE_PREFERENCE_RULES`) نیستند: یک «ظاهر ذخیره‌شده» نباید
  سیاست دیداری ماشین را با خود ببرد.

## تست

```bash
node --test tests-js/dock-idle-dim.test.js
node --test tests-js/appearance.test.js
node --test tests-js/settings-preview.test.js
dotnet test src/ShavinCalendar.Core.Tests/ShavinCalendar.Core.Tests.csproj --filter DockIdleDimming
python3 -m http.server 8099 --bind 127.0.0.1 --directory src/ShavinCalendar.App/Web &
node tests-js/browser/dock-idle-dim.mjs
```

- تست واحد: پیش‌فرض خاموش، بازه‌ی هر کلید، بازگشت تک‌کلیدی، round-trip ذخیره و
  بارگذاری، پیش‌نمایش، پروفایل، تطابق اعلان JS و Core، و قرارداد Bridge/Host.
- `DockIdleDimmingTests.cs`: کف و سقف‌ها، کف خوانایی مقدار مؤثر، جدول
  `CanDim`، توالی Arm/Expire/Reset، رد توکن کهنه و اینکه یک نشست تیره دوباره
  Arm نمی‌شود.
- تست Chromium: پیام `dockIdle` در بارگذاری و در هر تغییر، پیام `dockPointer`
  با ورود/خروج نشانگر، پیش‌نمایش زنده، مات‌ماندن در کنتراست بالا، مستقل‌بودن از
  شفافیت پنجره، رد مقدارهای نامعتبر و بازیابی پس از restart.

## تصویر مرجع

`docs/screenshots/ui-polish/dock-idle-dim-settings.png` — گرفته‌شده از
Chromium (پیکسل واقعی صفحه، نه Windows): ردیف سوئیچ، دو انتخاب و پیش‌نمایش
زنده با مقدار پیش‌فرض ۵۵٪. تصویر مرجع بصری است، شاهد اجرای WPF نیست.

## وضعیت اعتبارسنجی

- خودکار (Linux/Chromium): همان تست‌های بالا.
- Windows/WPF/WebView2: **NOT RUN**. تیره‌شدن واقعی `Window.Opacity`، رفتار
  `GetCursorPos` روی یک پنجره‌ی `WS_EX_TOOLWINDOW`، Sleep/Resume، تغییر
  نمایشگر و رفتار کلیک روی داک تیره فقط با اجرای واقعی روی Windows تأیید
  می‌شود (بخش ۳-د در `docs/WINDOWS_VALIDATION_CHECKLIST_FA.md`).
