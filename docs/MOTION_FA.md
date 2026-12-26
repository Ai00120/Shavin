# حرکت، گذارها و باقی‌ماندن سطح Dock روی دسکتاپ — UI-08

این سند قرارداد حرکت (motion) و پاک‌سازی سطح را ثبت می‌کند: میکروتعامل‌های کوتاه، گذارهای
Dock/Popup/Full، و علت و درمان مستطیل باقی‌مانده‌ای که پس از Hover روی Dock و بازگشت به
دسکتاپ دیده می‌شد. هیچ کلید سند، schema یا preference تغییر نکرده است (schema v4).

## هدف

Shavin باید سریع و آرام باشد، نه پرجنبش. قاعده‌ها:

- هر تعامل انسانی (Hover، Press، انتخاب، تعویض نما) زیر ۲۰۰ms و فقط روی
  `opacity`/`transform`/`color`/`box-shadow`؛ هیچ ویژگی چیدمانی انیمیت نمی‌شود.
- بدون فنر (spring)، بدون بزرگ‌نماییِ بیش از ۲٪، بدون blur اضافه و بدون تأخیر مصنوعی.
- حرکت هرگز حامل معنا نیست: همه‌چیز بدون آن هم درست کار می‌کند.

## توکن‌های حرکت

در `style.css`، بلوک `:root`:

| توکن | مقدار | کاربرد |
|---|---|---|
| `--motion-fast` | `110ms` | سایه‌ی محو (scrim) پشت دیالوگ |
| `--motion-base` | `150ms` | Hover/Press دکمه‌ها و کپسول داک |
| `--motion-ease` | `cubic-bezier(.2,.7,.3,1)` | خروجی نرم، بدون Overshoot |
| `--motion-nudge` | `2px` | بالاآمدن دکمه‌های سطح (کپسول داک هیچ‌وقت جابه‌جا یا scale نمی‌شود) |

## میکروتعامل‌ها

- **دکمه‌ها:** Hover فقط تغییر رنگ/سایه؛ Press با `scale(.98)` و `filter:brightness(.98)`.
  دکمه‌ی اصلی و خطر همان ۲٪ را دارند. دکمه‌ی غیرفعال هیچ حرکتی ندارد. فهرست مشترک
  `.quick-item … .text-btn` دیگر مدت‌زمان محلی ندارد و از `--motion-base`/`--motion-fast`
  می‌خواند.
- **کپسول داک (جزیره‌ی لبه):** کپسول هیچ‌وقت جابه‌جا یا بزرگ نمی‌شود. Hover فقط
  حلقه‌ی داخلی و سایه را گرم/عمیق‌تر می‌کند و Press هم هیچ تحويلی ندارد؛ سطح
  نقاشی‌شده و مستطیل hit-test  native ثابت می‌مانند تا نشانگر زیر همان نقطه بماند.
  شعاع پیل کامل (`calc(var(--dock-h)/2)`) دست‌نخورده است و
  `tests-js/browser/motion.mjs` مقدار محاسبه‌شده‌ی Hover و Press را از
  `getComputedStyle` می‌خواند و `none` بودن آن را بررسی می‌کند.
  `tests-js/motion.test.js` همین قاعده را روی منبع CSS گارد می‌کند.
- **انتخاب روز تقویم:** همان توکن رنگ و حلقه‌ی ۲px؛ ترنزیشن کوتاه رنگ است، بدون جابه‌جایی خانه.
- **نوار کنار/پنل روز:** بدون انیمیشن ارتفاع؛ فقط ورود کوتاه نما (پایین).
- **دیالوگ تنظیمات:** `dialog-enter` (۱۶۰ms، opacity + ۸px) و پرده‌ی
  `scrim-enter var(--motion-fast)` (۱۱۰ms) هم‌زمان؛ دیالوگ یک‌تکه وارد می‌شود، نه روی
  صفحه‌ی تاریکِ از قبل.
- **تعویض تم:** همان قرارداد قبلی (`theme-switching`، ۱۸۰ms، فقط رنگ) در
  `tests-js/theme-motion.test.js`.
- **گسترش/جمع‌شدن داک:** ورود Popup و Full با `surface-enter` (۱۷۰ms)؛ بازگشت به Dock
  بدون Fade (کپسول نباید هر بار «ظاهر» شود) و خروج فوری است تا لایه‌ی نامرئی کلیک بعدی را نخورد.
- **تعویض نما در Full:** کلاس موقت `view-enter` روی `.calendar-stage` و `.day-panel` با
  `view-enter` ۱۴۰ms (opacity + ۳px). فقط تغییر واقعی نما آن را اجرا می‌کند؛ یک re-render
  (انتخاب روز، ذخیره) آن را تکرار نمی‌کند. کلاس بعد از ۱۸۰ms پاک می‌شود.

## احترام به Reduced Motion و High Contrast

- `prefers-reduced-motion: reduce` و `body.reduced-motion` همه‌ی transition/animation را
  با `!important` خاموش می‌کنند و Hover/Press را به `transform:none` می‌برند.
- `body[data-theme="high-contrast"]` همان Opt-out را دارد؛ سطح High Contrast جامد و بی‌حرکت است
  و Fade رنگ سیستم را نمی‌شوید.
- Host هم همین قاعده را دارد: `AnimateIn` وقتی `mode == "dock"` یا
  `AnimationsReduced` (شامل `SystemParameters.ClientAreaAnimation` و
  `SystemParameters.HighContrast`) باشد، Opacity را بدون انیمیشن روی مقدار نهایی می‌گذارد.
  صفحه وضعیت را با اکشن `motion` (`reduced: true|false`) می‌فرستد و با تغییر زنده‌ی
  `prefers-reduced-motion` هم دوباره می‌فرستد.
- High Contrast پنجره را مات می‌کند: `WindowEffects` در این حالت هم Accent/Acrylic و هم
  System Backdrop نوع DWM را خاموش می‌کند (`OpaqueSurface` + `DwmsbtNone`)، چون ماده‌ی
  Acrylic را DWM خودش رسم می‌کند و با خاموش‌کردن Accent تنها باقی می‌ماند؛ پس هیچ
  سایه/مواد شیشه‌ای روی دسکتاپ نمی‌ماند.

## باقی‌ماندن مستطیل روی دسکتاپ

**تشخیص:** Dock، Popup و Full سه درخت از یک پنجره‌ی Native هستند؛ حالت عوض می‌شود ولی
پنجره جابه‌جا/Resize می‌شود. دو علت واقعی برای مستطیل باقی‌مانده وجود داشت، نه یک لکه‌ی گرافیکی:

1. **ترتیب پیام در بستن.** صفحه ابتدا `close` را می‌فرستاد و در همان تیک، Popup را از DOM
   برمی‌داشت. Host پنجره را کوچک می‌کرد، اما تا رسیدن پیام بعدی، درخت Popup (تمام‌ارتفاع)
   در جعبه‌ی کوچک داک (آن‌زمان ۸۸ DIP مربع، امروز کپسول ۱۴۸×۷۲) بود؛ نتیجه یک
   مستطیل مات در محل داک.
2. **سطح Composition کهنه.** `Acrylic`/Blur و سایه‌ی DWM به مستطیل پنجره گره خورده‌اند.
   Region قبلی هم تا `ApplyWindowRegion` بعدی روی پنجره می‌ماند، پس یک قاب با ابعاد
   بزرگ‌تر از جعبه‌ی جدید رندر می‌شد.

**درمان (بدون Overlay، بدون Topmost و بدون تأخیر دلخواه):**

- **صفحه:** `beginSurfaceSwitch(target)` پیش از هر درخواست `mode`/`close` کلاس
  `surface-switching` را روی `<body>` می‌گذارد. `#app` در این حالت فقط
  `opacity:0!important` است (نه `display:none`/`visibility:hidden`) تا سطح قابل‌کلیک بماند
  و هیچ کلیکی گم نشود. با تأیید Host (`host-mode` یا `window-state` با همان mode) کلاس
  برداشته می‌شود و اگر همان لحظه `prefers-reduced-motion` نباشد، ورود سطح یک‌بار بازپخش
  می‌شود. تأیید کهنه (mode دیگر) سطح را آشکار نمی‌کند و یک مهلت ۴۰۰ms فقط برای گم‌شدن
  پیام Host است، نه بخشی از مسیر سالم.
- **بستن:** `closeToDock()` اول `applyMode('dock')` (رسم درخت داک) و بعد `bridge.close()`
  را می‌فرستد. در لحظه‌ی درخواست، Popup در DOM پنهان و داک رسم‌شده است.
- **Host:** در `SetMode`، فقط وقتی `previousMode != next` (یک تعویض واقعی سطح)، پیش از
  `ApplyPlacement`، `WindowEffects.SuspendBackdrop` (Accent/Acrylic و System Backdrop
  نوع DWM) و `ClearWindowRegion` اجرا می‌شوند؛ یعنی Blur و Region قبلی پیش از تغییر جعبه
  کنار می‌روند. یک Re-placement هم‌حالت (فعال‌سازی از Tray، تغییر نمایشگر، تغییر
  `popupSize`) عمداً Effect را نگه می‌دارد، چون صفحه در آن مسیر Guard ندارد و Suspend
  فقط یک Blink بی‌دلیل می‌ساخت؛ `ApplyWindowRegion` در صورت تغییر امضا خودش Refresh می‌کند.
  پس از Layout، `ApplyWindowRegion` شکل تازه را از `WindowSurface.Plan` می‌گیرد و
  `RefreshCompositionSurface` فقط اگر امضای شکل عوض شده باشد، Effect را برای جعبه‌ی جدید
  دوباره اعمال می‌کند، `SetWindowPos(SWP_FRAMECHANGED)` می‌زند (بدون Move/Size/Z-Order) و
  `DwmFlush` می‌کند تا قاب کهنه قبل از نمایش قاب تازه بازنشسته شود. Resize هم‌شکل (مثلاً
  تغییر زنده‌ی Full) هیچ هزینه‌ای ندارد.
- **تغییر اندازه‌ی کپسول (`dockSize`)**: همان مسیر Suspend/Clear/Refresh را طی می‌کند و
  ناحیه‌ی پیل با ارتفاع جدید دوباره ساخته می‌شود.

هیچ‌کدام از این کارها پنجره را Topmost نمی‌کند، هیچ مستطیل مات دائمی اضافه نمی‌کند و
هیچ `Task.Delay` یا Sleep مصنوعی ندارد.

## هندسه و تست‌ها

- `src/ShavinCalendar.Core/WindowSurface.cs` تنها مالک شکل است (Pure):
  `WindowRegionPlan.Signature`، شعاع داک (`heightPx`، یعنی پیل کامل به قطر ارتفاع پنجره) و Popup
  (`PopupCornerRadiusDip = 44`) و مقیاس DPI. تست‌های `WindowSurfaceTests` در Core آن
  را روی Linux می‌سنجند؛ Host فقط `SetWindowRgn` را صدا می‌زند و مالک واقعی پاک‌سازی
  سطح (Region/Blur/Backdrop) است.
- `tests-js/motion.test.js` قرارداد CSS، ترتیب درخواست/تأیید سطح، حذف Region/Blur و
  احترام به Reduced Motion/High Contrast را از سورس واقعی می‌خواند.
- `tests-js/browser/motion.mjs` با Host شبیه‌سازی‌شده همان توالی گزارش‌شده را اجرا می‌کند:
  Hover → Popup → خروج → داک، ۶ چرخه‌ی پشت‌سرهم، تأیید کهنه، Reduced Motion و
  High Contrast؛ در پایان هیچ Guard، هیچ سطح کهنه و هیچ خطای صفحه باقی نمی‌ماند.
  همین سوئیت Lift/Press واقعی کپسول را از `getComputedStyle` می‌سنجد، Hit-Test مرکز کپسول
  را پس از Reveal بررسی می‌کند و تضمین می‌کند مسیر سالم هرگز منتظر مهلت ۴۰۰ms نمی‌ماند.
- شواهد Chromium جایگزین ویندوز نیست: ترکیب واقعی WPF/WebView2، Acrylic/DWM و
  رفتار اشاره‌گر Native هنوز **NOT RUN** است. سناریوهای دستی این موضوع در بخش
  «۳-د. حرکت، گذار سطح و باقی‌مانده‌ی Dock» فایل
  `docs/WINDOWS_VALIDATION_CHECKLIST_FA.md` ثبت شده‌اند و تا اجرا روی Windows
  وضعیتشان NOT RUN است.
