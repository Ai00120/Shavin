# عبور موس از Dock به Popup و Pin/Auto-close — P2-03

این سند قرارداد بستن Popup را ثبت می‌کند: عبور موس از Dock به Popup، بستن پس از خروج نهایی،
Pin موقت و پایدار، و مهار dismiss هنگام باز بودن modal، منوی context یا فوکوس در فیلد متنی.
باز شدن با Hover و fallback کلیک در P2-02 ثبت شده و بدون تغییر مانده است (`docs/DOCK_HOVER_FA.md`).

## تنظیمات پایدار

| کلید | مقادیر | پیش‌فرض | محل ذخیره |
|---|---|---|---|
| `hoverCloseDelayMs` | عدد صحیح ۲۰۰ تا ۳۰۰۰ | `800` | `preferences` در سند v3 |
| `popupPinSticky` | `true` \| `false` | `false` | `preferences` در سند v3 |

`hoverCloseDelayMs` هم فاصله‌ی عبور (grace period) بین Dock و Popup را می‌سازد و هم تأخیر بستن
پس از خروج نهایی را. هر دو کلید در `PREFERENCE_RULES` در `storage.js` مستقل اعتبارسنجی می‌شوند؛
مقدار نامعتبر فقط همان کلید را به پیش‌فرض برمی‌گرداند، کلیدهای ناشناخته حفظ می‌شوند و schema
تغییر نکرده است (همچنان v3). هر دو در تنظیمات (بخش Dock) قابل تغییر هستند.

**تصمیم محصولی پیشنهادی (نه قطعی):** مقدار پیش‌فرض `800` میلی‌ثانیه انتخاب شد تا عبور آرام
(حدود ۷۰ پیکسل بر ثانیه روی فاصله‌ی ۵۶ پیکسلی Dock→Popup) هم بدون بسته‌شدن انجام شود.
این عدد قابل تغییر است و اگر تیم محصول مقدار دیگری بخواهد، فقط همین پیش‌فرض و جدول بالا عوض می‌شود.

## ماشین حالت

ماژول خالص `src/ShavinCalendar.App/Web/js/ui/popup-dismiss.js` مالک گذارها است؛ تایمر تزریق
می‌شود تا تست واحد بدون زمان واقعی ممکن باشد.

| رویداد | رفتار |
|---|---|
| باز شدن با Hover (`source: 'hover'`) | شروع مهلت grace با `hoverCloseDelayMs` |
| باز شدن با کلیک/سیستم (`source: 'click'`/`'user'`) | بدون مهلت؛ Popup باز می‌ماند |
| `pointerenter` روی Popup | لغو مهلت (موس رسیده است) |
| `pointerleave` از Popup | شروع مهلت بستن؛ پس از پایان، Popup بسته می‌شود |
| پایان مهلت در حالی که Pin/modal/context/input فعال است | بسته نمی‌شود |
| Pin موقت | تا پایان همین نشست Popup، بستن Hover را مهار می‌کند |
| Pin پایدار | در `popupPinSticky` ذخیره می‌شود و پس از اجرای مجدد هم فعال است |
| `closed()` | مهلت، حالت موس و Pin موقت پاک می‌شوند |

ترتیب Pin: هر کلیک روی دکمه‌ی سنجاق، حالت را به‌صورت `none → temp → sticky → none` می‌چرخاند.
دکمه `aria-pressed` و برچسب/`title` را با وضعیت فعلی هم‌زمان می‌کند و `data-pin` را روی
`none|temp|sticky` می‌گذارد.

## مهار dismiss

بستن خودکار Hover در این حالت‌ها معلق می‌شود و پس از رفع شرط، دوباره با همان تأخیر ادامه می‌یابد:

- Pin (`temp` یا `sticky`)؛
- باز بودن modal (هر `.modal-backdrop` داخل `#modalRoot`)؛
- باز بودن منوی context پلتفرم (رویداد `contextmenu` روی Popup تا اولین `pointerdown`/`pointermove`/`keydown` بعدی)؛
- فوکوس روی `input`/`textarea`/`select`/`contenteditable` (تا `focusout`).

## semantics کلید Escape و کلیک بیرون

- **Escape:** اگر فوکوس داخل فیلد متنی باشد، اولین Escape فقط فیلد را blur می‌کند و Popup باز
  می‌ماند؛ Escape بعدی Popup را می‌بندد. اگر modal باز باشد، Escape به modal می‌رسد و آن را
  می‌بندد (modal رویداد را stop می‌کند). در حالت عادی Escape Popup را می‌بندد و Pin موقت را پاک می‌کند.
- **کلیک بیرون:** در Host، کلیک روی پنجره‌ی برنامه‌ی دیگر باعث `Deactivated` می‌شود و Popup را
  می‌بندد، مگر Pin فعال باشد. Popup بازشده با Hover هرگز فعال نشده است، بنابراین `Deactivated`
  برای آن رخ نمی‌دهد و بستن آن وظیفه‌ی تایمر Hover در UI است.
- **حلقه‌ی بسته‌شدن (R-08):** پس از بستن خودکار، تا وقتی موس از Orb بیرون نرفته باشد، Hover
  دوباره باز نمی‌کند؛ بنابراین Popup بلافاصله باز/بسته نمی‌شود.

## قرارداد Host و UI

- `bridge.uiState({ overlayOpen, popupPinned })` روی همان action موجود `uiState` فرستاده می‌شود؛
  action جدیدی به `BridgeMessageValidator.AllowedActions` اضافه نشده است و Host فقط فیلدهایی را
  می‌خواند که دریافت کرده است (سازگار با پیام قدیمی که فقط `overlayOpen` داشت).
- `MainWindow.OnDeactivated` شرط `_mode == "popup" && !_overlayOpen && !_dialogOpen && !_popupPinned`
  را بررسی می‌کند. `SetMode("dock")` مقدار `_popupPinned` را صفر می‌کند؛ Pin پایدار هنگام باز شدن
  دوباره از UI گزارش می‌شود.
- دسترس‌پذیری: دکمه‌ی سنجاق `aria-pressed`، `aria-label` و `title` دارد و با صفحه‌کلید قابل استفاده است.

## تست

```bash
node --test tests-js/popup-dismiss.test.js
python3 -m http.server 8099 --bind 127.0.0.1 --directory src/ShavinCalendar.App/Web &
node tests-js/browser/popup-dismiss.mjs
node tests-js/browser/dock-hover.mjs
node tests-js/browser/host-bridge.mjs
```

- تست واحد: گذارهای ماشین (grace، enter/leave، Pin، مهار، clamp)، اعتبارسنجی و ماندگاری دو کلید،
  و قرارداد متنی Host/UI.
- تست Chromium: عبور از فاصله، خروج نهایی، Pin موقت و پایدار (با reload)، مهار با modal،
  context menu و فیلد متنی، و semantics Escape.
- تست Host Bridge (mock): پیام `uiState` با `popupPinned` در سه حالت Pin.

## محدودیت‌های شناخته‌شده

- تست واقعی Windows (focus، `Deactivated`، عبور موس روی دسکتاپ، منوی context بومی) در محیط
  Linux قابل اجرا نیست و در گزارش PR «Windows tested: NO» ثبت شده است.
- در build مرورگری، Popup تمام viewport را می‌پوشاند؛ بنابراین خروج موس از Popup با
  `dispatchEvent` شبیه‌سازی می‌شود و کلیک بیرون معادل Host ندارد.
- منوی راست‌کلیک کامل (P2-05) هنوز وجود ندارد؛ در این وظیفه فقط وضعیت «منوی context باز است»
  برای مهار dismiss پیاده شده و P2-05 آن را به منوی واقعی وصل می‌کند.
