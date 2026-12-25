# ماشین حالت Hover بازشدن Popup — P2-02

این سند قرارداد باز شدن Popup با نگه داشتن موس روی Dock را ثبت می‌کند. کلیک همچنان مسیر فوری و اصلی است و Hover فقط یک مسیر اضافه است. بستن خودکار با خروج موس (auto-close)، عبور از Dock به Popup و Pin در P2-03 پیاده شده و در `docs/DOCK_POPUP_DISMISS_FA.md` ثبت شده است.

## تنظیمات پایدار

| کلید | مقادیر | پیش‌فرض | محل ذخیره |
|---|---|---|---|
| `hoverOpenEnabled` | `true` \| `false` | `true` | `preferences` در سند v3 |
| `hoverOpenDelayMs` | عدد صحیح ۱۰۰ تا ۲۰۰۰ | `300` | `preferences` در سند v3 |

هر دو کلید در `storage.js` داخل `PREFERENCE_RULES` اعتبارسنجی می‌شوند. مقدار نامعتبر فقط همان کلید را به پیش‌فرض برمی‌گرداند، کلیدهای ناشناخته حفظ می‌شوند و schema تغییر نکرده است (همچنان v3). مقادیر در تنظیمات (بخش «Dock») قابل تغییر هستند و از همان مسیر `updatePrefs` ذخیره می‌شوند؛ بنابراین شرط ADR-011 (کلید بدون UI/apply/persistence قابلیت نیست) برآورده است.

## ماشین حالت

ماژول خالص `src/ShavinCalendar.App/Web/js/ui/dock-hover.js` مالک گذارها است؛ تایمر تزریق می‌شود تا تست واحد بدون زمان واقعی ممکن باشد.

| رویداد | رفتار |
|---|---|
| `pointerenter` روی جزیره در حالت Dock | شروع تایمر با `hoverOpenDelayMs` (حالت Pending) |
| پایان تایمر | `bridge.mode('popup', { activate: false, source: 'hover' })` |
| `pointerleave` پیش از پایان تایمر | لغو کامل تایمر و بازگشت به Idle |
| `pointercancel` | لغو |
| کلیک روی جزیره | لغو تایمر و باز کردن فوری Popup (`source: 'click'`, `activate: true`) |
| حالت Full یا Popup | Hover غیرفعال است |
| Modal باز | Hover غیرفعال است |
| `hoverOpenEnabled: false` | Hover غیرفعال است |

تکرار `pointerenter` در حال Pending، مهلت قبلی را حفظ می‌کند و آن را از نو شروع نمی‌کند.

## قرارداد Host و UI

- `bridge.mode(mode, { activate, source })` پیام `{ action: 'mode', mode, activate, source }` را می‌فرستد؛ `activate` و `source` فیلدهای اضافه و سازگار با نسخه قبلی هستند و action جدیدی به `BridgeMessageValidator.AllowedActions` اضافه نشده است.
- `MainWindow.SetMode(mode, force, activate, animate, source)` مقدار `ShowActivated` را برابر `next != "dock" && activate` می‌گذارد و فقط وقتی `activate` درست است `Activate()` را صدا می‌زند. در نتیجه Hover، پنجره را فعال نمی‌کند و فوکوس برنامه‌ی دیگر گرفته نمی‌شود (کاهش ریسک R-08). از UX-DOCK-01، `source: 'hover'` با `activate: false` ردیابی اشاره‌گر Host را هم شروع می‌کند (`docs/DOCK_POPUP_DISMISS_FA.md`).
- `OnDeactivated` رفتار بستن با از دست دادن فوکوس را حفظ می‌کند و از P2-03 به بعد Popup سنجاق‌شده را نمی‌بندد. پنجره‌ای که با Hover باز شده هرگز فعال نشده، پس رویداد Deactivated برای آن رخ نمی‌دهد؛ تصمیم بستن در UI گرفته می‌شود و Host از UX-DOCK-01 ناحیه‌ی واقعی اشاره‌گر (`dock`/`crossing`/`popup`/`outside`) را برای همان تایمر می‌فرستد.
- دسترس‌پذیری: `dockBtn` صفت‌های `aria-haspopup="dialog"` و `aria-expanded` را دارد و `applyMode` مقدار `aria-expanded` را هم‌زمان با تغییر سطح به‌روز می‌کند.

## تست

```bash
node --test tests-js/dock-hover.test.js
python3 -m http.server 8099 --bind 127.0.0.1 --directory src/ShavinCalendar.App/Web &
node tests-js/browser/dock-hover.mjs
node tests-js/browser/host-bridge.mjs
node tests-js/browser/dock-readability.mjs
```

- تست واحد: گذارهای ماشین حالت (delay، لغو، Pending تکراری، clamp)، غیرفعال بودن در Full/Modal/خاموش، اعتبارسنجی و ماندگاری دو کلید، و قرارداد متنی Host/UI.
- تست Chromium (fallback مرورگر): enter و leave پیش از delay، باز شدن پس از delay، کلیک فوری، خاموش/روشن بودن تنظیم، تأخیر ۲۰۰ms، غیرفعال بودن در Full و Modal، و ماندگاری تنظیم پس از ذخیره.
- تست Host Bridge (mock): پیام Hover با `activate: false` و `source: 'hover'` و پیام کلیک با `activate: true` و `source: 'click'`.

## محدودیت‌های شناخته‌شده

- تست واقعی Windows (focus، Alt+Tab، تایپ در برنامه‌ی دیگر) در محیط Linux قابل اجرا نیست و در گزارش PR به‌صورت «Windows tested: NO» ثبت شده است.
- بستن Popup با خروج موس (hover-close)، grace period عبور از Dock به Popup و Pin در P2-03 پیاده شده است؛ جزئیات در `docs/DOCK_POPUP_DISMISS_FA.md`.
- Hover فقط روی جزیره شنیده می‌شود، نه حاشیه‌ی ۴px شفاف دور آن؛ این حاشیه عمداً کلیک/هاور را جذب نمی‌کند.
