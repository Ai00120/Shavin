# عبور موس از Dock به Popup و Pin/Auto-close — P2-03

این سند قرارداد بستن Popup را ثبت می‌کند: عبور موس از Dock به Popup، بستن پس از خروج نهایی،
Pin موقت و پایدار، و مهار dismiss هنگام باز بودن modal، منوی context یا فوکوس در فیلد متنی.
باز شدن با Hover و fallback کلیک در P2-02 ثبت شده است (`docs/DOCK_HOVER_FA.md`).
از UX-DOCK-01، Host در حالت Popupِ بازشده با Hover موقعیت واقعی اشاره‌گر را نمونه‌برداری می‌کند و
ناحیه‌ی `dock`/`crossing`/`popup`/`outside` را گزارش می‌دهد؛ مهلت زمانی قبلی فقط fallback build
مرورگری و لایه‌ی دفاعی است.

## تنظیمات پایدار

| کلید | مقادیر | پیش‌فرض | محل ذخیره |
|---|---|---|---|
| `hoverCloseDelayMs` | عدد صحیح ۲۰۰ تا ۳۰۰۰ | `800` | `preferences` در سند v3 |
| `popupPinSticky` | `true` \| `false` | `false` | `preferences` در سند v3 |

`hoverCloseDelayMs` تأخیر بستن پس از خروج نهایی را می‌سازد. عبور از فاصله‌ی Dock→Popup مهلت
جداگانه‌ای دارد (`DOCK_HOVER_CROSSING_MIN_MS`، پیش‌فرض ۱۵۰۰ms) چون در آن فاصله صفحه هیچ رویداد
اشاره‌گری دریافت نمی‌کند. هر دو کلید در `PREFERENCE_RULES` در `storage.js` مستقل اعتبارسنجی می‌شوند؛
مقدار نامعتبر فقط همان کلید را به پیش‌فرض برمی‌گرداند، کلیدهای ناشناخته حفظ می‌شوند و schema
تغییر نکرده است (همچنان v3). هر دو در تنظیمات (بخش Dock) قابل تغییر هستند.

**چرا مهلت عبور جداست (FI-02):** وقتی موقعیت ذخیره‌شده‌ای وجود ندارد، Popupِ بازشده با Hover در ۱۲ DIP بالای جزیره و با لبه‌ی راست آن هم‌تراز قرار می‌گیرد، پس لبه‌ی نزدیک Popup از لبه‌ی بالایی جزیره فقط ۱۲ DIP فاصله دارد و مرکز آن از مرکز جزیره دور است. با موقعیت ذخیره‌شده‌ی Drag، همان جعبه بازیابی می‌شود؛ راهروی عبور از روی جعبه‌ی واقعی Popup ساخته می‌شود (پل بین لبه‌های روبه‌روی دو کادر)، بنابراین Popupِ جابه‌جاشده حتی بدون هم‌پوشانی افقی با Dock هم قابل دسترسی است و بسته‌شدن با همان قاعده‌ی `outside` انجام می‌شود.
در حالت پیش‌فرض، در فاصله‌ی بین آن‌ها اشاره‌گر روی دسکتاپ است و صفحه هیچ `pointerenter`/`pointermove` ای نمی‌گیرد.
Host این فاصله را می‌بیند: هر ۱۰۰ms تا وقتی Popupِ Hover باز است `GetCursorPos` را با مستطیل واقعی
Dock و Popup مقایسه می‌کند (`HoverCrossing.Classify` در Core). تا ناحیه امن است (Dock، راهروی بین دو
کادر، یا Popup) هیچ مهلتی شلیک نمی‌شود؛ با `outside` همان `hoverCloseDelayMs` کاربر آغاز می‌شود.
مهلت `DOCK_HOVER_CROSSING_MIN_MS` فقط وقتی می‌ماند که Host ناحیه را گزارش نکند (build مرورگری)
یا نمونه‌ی معتبری نداشته باشد (`unknown`).

## ردیابی اشاره‌گر در Host (UX-DOCK-01)

- فقط گذار `dock → popup` با `activate: false` و `source: 'hover'` ردیابی را شروع می‌کند؛ باز شدن با
  کلیک، tray، hotkey یا full ردیابی ندارد.
- مستطیل Dock پیش از `ApplyPlacement` خوانده می‌شود (همان کادر واقعی جزیره) و مستطیل Popup در هر نمونه
  از `GetWindowRect` تازه خوانده می‌شود، بنابراین جابه‌جایی دوباره‌ی Popup (تغییر DPI/نمایشگر یا اندازه)
  باعث مستطیل کهنه نمی‌شود.
- `crossing` راهروی بین دو کادر است: پل بین لبه‌های روبه‌روی Dock و Popup (پوسته‌ی محدب دو جعبه)،
  پس جابه‌جایی Popup به چپ/راست/بالا/پایین یا روی نمایشگر دیگر آن را قطع نمی‌کند؛ گوشه‌های
  مستطیل محیطی و خود آن مستطیل «امن» نمی‌شوند.
- هر نمونه‌ی تغییر یافته یک شماره‌ی یکتا (`seq`) دارد و UI نمونه‌ای با `seq` قدیمی‌تر را دور
  می‌ریزد؛ بنابراین نمونه‌ای که پیش از بسته شدن Popup صف شده نمی‌تواند نشست بعدی را ببندد.
- ردیابی در Drag بومی، حالت minimize، modal باز (`_overlayOpen`) و دیالوگ بومی فایل (`_dialogOpen`)
  نمونه نمی‌گیرد تا ناحیه‌ی قبلی حفظ شود و مهار خود UI حاکم بماند. با خروج از Popup یا بسته شدن
  پنجره، تایمر متوقف می‌شود.

## ماشین حالت

ماژول خالص `src/ShavinCalendar.App/Web/js/ui/popup-dismiss.js` مالک گذارها است؛ تایمر تزریق
می‌شود تا تست واحد بدون زمان واقعی ممکن باشد.

| رویداد | رفتار |
|---|---|
| باز شدن با Hover (`source: 'hover'`) | شروع مهلت عبور به‌عنوان fallback: `max(hoverCloseDelayMs, DOCK_HOVER_CROSSING_MIN_MS)` |
| باز شدن با کلیک/سیستم (`source: 'click'`/`'user'`) | بدون مهلت؛ Popup باز می‌ماند |
| `pointerenter` / `pointermove` / `pointerdown` روی Popup | لغو مهلت (موس رسیده است)؛ از این پس «وارد شده» ثبت می‌شود |
| ناحیه‌ی Host `dock` یا `crossing` | لغو مهلت؛ اشاره‌گر در ناحیه‌ی عبور است |
| ناحیه‌ی Host `popup` | لغو مهلت و ثبت «وارد شده»؛ اشاره‌گر روی پنل است |
| ناحیه‌ی Host `outside` | شروع مهلت بستن با `hoverCloseDelayMs` (اگر نشست Hover باشد یا اشاره‌گر قبلاً وارد شده باشد) |
| ناحیه‌ی Host `unknown` | بازگشت به مهلت عبور layout |
| `pointerleave` از Popup | اگر Host در حال ردیابی باشد فقط حالت موس را پاک می‌کند (نمونه‌ی بعدی Host تصمیم می‌گیرد)؛ وگرنه مهلت بستن با `hoverCloseDelayMs` |
| پایان مهلت در حالی که Pin/modal/context/input فعال است | بسته نمی‌شود |
| Pin موقت | تا پایان همین نشست Popup، بستن Hover را مهار می‌کند |
| Pin پایدار | در `popupPinSticky` ذخیره می‌شود و پس از اجرای مجدد هم فعال است |
| `closed()` | مهلت، منبع باز شدن، حالت «وارد شده»، حالت موس، ناحیه و Pin موقت پاک می‌شوند |

سه سیگنال ورود لازم است چون پنجره‌ی Popup زیر اشاره‌گرِ ثابت جابه‌جا می‌شود و Chromium همیشه
`pointerenter` تولید نمی‌کند؛ بدون آن، مهلت عبور می‌توانست در حالی تمام شود که اشاره‌گر روی پنل است.
`pointercancel` روی جزیره دیگر بلوک «باز نشدن پس از بستن خودکار» را پاک نمی‌کند (FI-07: قبلاً دو
هندلر متناقض روی همان رویداد بود).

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
- **حلقه‌ی بسته‌شدن (R-08):** پس از بستن خودکار، تا وقتی موس از جزیره بیرون نرفته باشد، Hover
  دوباره باز نمی‌کند؛ بنابراین Popup بلافاصله باز/بسته نمی‌شود.

## قرارداد Host و UI

- `bridge.mode('popup', { activate, source })` همان action موجود `mode` را می‌فرستد؛ Host فیلد
  `source` را می‌خواند و فقط برای `hover` (با `activate: false`) ردیابی اشاره‌گر را شروع می‌کند.
- Host ناحیه را با `window.ShavinHost.hoverPointerRegion(region, seq)` به صفحه می‌فرستد. این یک
  فراخوانی اسکریپت از Host است، نه action جدید bridge؛ `BridgeMessageValidator.AllowedActions`
  تغییر نکرده است.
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
node tests-js/browser/dock-drag.mjs
node tests-js/browser/host-bridge.mjs
```

- تست واحد: گذارهای ماشین (مهلت عبور، enter/leave، Pin، مهار، clamp)، تفکیک مهلت عبور از
  `hoverCloseDelayMs`، ورود با `pointermove`/`pointerdown`، ناحیه‌های Host (dock/crossing/popup/outside/unknown)،
  لغو مهلت روی Dock و راهرو، بازگشت Popup→Dock، پرش مستقیم Dock→Popup، مهلت کاربر روی `outside`،
  بی‌اثر بودن نمونه‌ی قدیمی، تک‌بودن تایمر در حرکت سریع، اعتبارسنجی و ماندگاری دو کلید، و قرارداد متنی Host/UI.
- تست Chromium: عبور از فاصله، خروج نهایی، ورود با حرکت/کلیک داخل پنل، Pin موقت و پایدار (با reload)،
  مهار با modal، context menu و فیلد متنی، `pointercancel` بی‌اثر روی بلوک reopen، semantics Escape،
  و مسیر پیام `hover-pointer-region` (ناحیه‌ی امن، Back به Dock، پرش سریع، `outside`، نمونه‌ی قدیمی،
  مهار modal، و Escape در حال ردیابی Host).
- تست Host Bridge (mock): پیام `uiState` با `popupPinned` در سه حالت Pin.
- تست Core (`src/ShavinCalendar.Core.Tests/HoverCrossingTests.cs`): طبقه‌بندی ناحیه با هندسه‌ی واقعی
  `DockGeometry.PlaceDock`/`PlacePopup`، راهروی بالا/پایین، مرزها، ورودی غیرمتناهی و نام‌گذاری ناحیه.

## رویه‌ی تست دستی روی Windows

1. موس را روی جزیره نگه دارید تا Popup باز شود، سپس **آرام** (حدود ۲ ثانیه) به سمت Popup حرکت کنید:
   Popup نباید در مسیر بسته شود.
2. همان کار را با حرکت سریع تکرار کنید: Popup باید باز بماند و پس از ورود، با خروج نهایی و
   `hoverCloseDelayMs` بسته شود.
3. موس را روی جزیره نگه دارید و پس از باز شدن Popup چند ثانیه همان‌جا بمانید: Popup نباید بسته شود
   (این مورد در نسخه‌ی قبلی با مهلت ۱۵۰۰ms زودتر بسته می‌شد).
4. Popup را باز کنید و موس را بیرون نگه دارید: پس از `hoverCloseDelayMs` بسته می‌شود و تا خروج/ورود
   دوباره‌ی اشاره‌گر روی جزیره بلافاصله باز نمی‌شود (بدون فلش).
5. Popup را باز کنید و موس را مستقیم روی پنل ببرید بدون `pointerenter` طبیعی (مثلاً از لبه): پنل نباید بسته شود.
6. یک بار Popup را با کلیک باز کنید و بدون ورود به پنل رها کنید: بلافاصله بسته نمی‌شود.

## محدودیت‌های شناخته‌شده

- تست واقعی Windows (focus، `Deactivated`، عبور موس روی دسکتاپ، منوی context بومی) در محیط
  Linux قابل اجرا نیست و در گزارش PR «Windows tested: NO» ثبت شده است. هندسه و طبقه‌بندی ناحیه با
  تست Core و پیام bridge شبیه‌سازی شده‌اند، اما رفتار واقعی WebView2/WPF هنوز تأیید نشده است.
- در build مرورگری، Popup تمام viewport را می‌پوشاند؛ بنابراین خروج موس از Popup با
  `dispatchEvent` شبیه‌سازی می‌شود و کلیک بیرون معادل Host ندارد. این build هیچ نمونه‌ی اشاره‌گر Host
  ندارد، پس همان مهلت `DOCK_HOVER_CROSSING_MIN_MS` را به‌عنوان fallback نگه می‌دارد.
- ردیابی Host یک نمونه‌برداری ۱۰۰ms با `GetCursorPos` است، نه mouse hook سراسری؛ عبور بسیار سریع
  ممکن است بین دو نمونه دیده نشود، اما چون هر دو سر مسیر ناحیه‌ی امن‌اند Popup بسته نمی‌شود. این
  نمونه‌برداری فقط تا وقتی Popupِ Hover باز است اجرا می‌شود.
- منوی راست‌کلیک کامل (P2-05) هنوز وجود ندارد؛ در این وظیفه فقط وضعیت «منوی context باز است»
  برای مهار dismiss پیاده شده و P2-05 آن را به منوی واقعی وصل می‌کند.
