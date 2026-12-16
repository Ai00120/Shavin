# میانبر سراسری ثبت سریع (P4-02 / CAP-02)

## این قابلیت چه کاری می‌کند؟

یک میانبر سراسری ویندوز، پنل «ثبت سریع» را باز می‌کند تا کاربر بدون پیدا کردن پنجره‌ی تقویم، یک جمله را در صندوق ورودی ثبت کند. Host مالک ثبت میانبر است، UI فقط پنل را نمایش می‌دهد و ذخیره فقط از مسیر معتبر صندوق ورودی (P4-01) انجام می‌شود.

مدل داده، schema و مسیر ذخیره تغییر نمی‌کند: هر ثبت یک آیتم `inbox_<uuid>` با `state = draft` است و هیچ رویداد/کار/یادداشت/تحلیل زبانی ساخته نمی‌شود (P4-03 و بعد از آن خارج از این وظیفه‌اند).

## میانبر پیش‌فرض و پیکربندی

| مورد | مقدار |
| --- | --- |
| پیش‌فرض | `Ctrl+Alt+S` |
| محل ذخیره | `preferences.quickCaptureHotkey` (رشته، متن متعارف) |
| فعال/خاموش | `preferences.quickCaptureEnabled` (بولین، پیش‌فرض `true`) |
| تغییر | تنظیمات → «میانبر سراسری ثبت سریع» |

قواعد متن میانبر (هم در `src/ShavinCalendar.Core/HotkeyGesture.cs` و هم در `js/core/hotkey.js`، با تست هم‌خوانی):

- یک کلید + حداقل یکی از `Ctrl`، `Alt`، `Win`؛ `Shift` تنها رد می‌شود چون تایپ معمولی است.
- کلیدها: `A`–`Z`، `0`–`9`، `F1`–`F24` و کلیدهای نام‌دار `Space`, `Enter`, `Escape`, `Tab`, `Backspace`, `Insert`, `Delete`, `Home`, `End`, `PageUp`, `PageDown`, `Up`, `Down`, `Left`, `Right`.
- متن به شکل متعارف ذخیره و لاگ می‌شود: ترتیب `Ctrl+Alt+Shift+Win` و سپس کلید. حداکثر ۳۲ نویسه.
- مقدار خراب یا خارج از قاعده، در بارگذاری به پیش‌فرض برمی‌گردد و باعث توقف برنامه نمی‌شود (`normalizePreferences`).

## چرخه‌ی ثبت

| رویداد | رفتار |
| --- | --- |
| Startup | به‌محض آماده شدن handle پنجره، میانبر پیش‌فرض ثبت می‌شود تا پیش از آمادگی UI هم کار کند. |
| همگام‌سازی UI | UI بعد از handshake و در هر تغییر تنظیمات، `hotkey` را با `{ enabled, gesture }` می‌فرستد. اگر همان میانبر قبلاً ثبت شده باشد، پاسخ `Unchanged` است و **بار دوم ثبت نمی‌شود**. |
| تغییر میانبر | ابتدا میانبر قبلی آزاد و سپس میانبر جدید ثبت می‌شود. |
| خاموش کردن | میانبر آزاد می‌شود و وضعیت `Disabled` گزارش می‌شود. |
| خروج/بستن پنجره | `OnClosed` سرویس را dispose می‌کند و ثبت آزاد می‌شود؛ اجرای دوباره از صفر ثبت می‌کند. |
| Relaunch / instance دوم | نمونه‌ی دوم به `single-instance` موجود تکیه می‌کند و هرگز میانبر ثبت نمی‌کند؛ فقط نمونه‌ی مالک پنجره ثبت می‌کند. |
| Sleep/Resume | میانبر در حافظه‌ی ویندوز باقی می‌ماند و در resume دوباره ثبت نمی‌شود (پرهیز از ثبت تکراری). اگر ویندوز ثبت را از دست بدهد، ارسال مجدد تنظیمات، یک ثبت تازه می‌سازد. |

## شکست امن (conflict / permission)

- `RegisterHotKey` ناموفق → `reason` یکی از `AlreadyRegistered` (کد ۱۴۰۹)، `AccessDenied` (کد ۵)، `Unknown`؛ برنامه **متوقف نمی‌شود**.
- پیام روشن در سه جا: لاگ (`Quick capture hotkey is unavailable...`)، یک بالون tray برای هر دوره‌ی شکست، و خط وضعیت در تنظیمات.
- UI هم‌زمان یک toast هشدار نشان می‌دهد (`hotkeyConflict` / `hotkeyPermission` / `hotkeyInvalid` / `hotkeyUnavailable`).
- پس از شکست، هیچ میانبر نیمه‌ثبت‌شده باقی نمی‌ماند؛ تغییر به میانبر دیگر یا خاموش کردن، مسیر بازیابی است.

## کانال Bridge

| جهت | نام | توضیح |
| --- | --- | --- |
| UI → Host | `hotkey` | `{ enabled, gesture }`؛ پاسخ، وضعیت اعمال‌شده است. |
| UI → Host | `hotkeyState` | فقط خواندن وضعیت فعلی. |
| UI → Host | `quickCapture` | باز کردن پنل (همان مسیری که tray و میانبر استفاده می‌کنند). |
| Host → UI | `window.ShavinHost.openQuickCapture()` | پنل را باز و فیلد متن را فوکوس می‌کند. |
| Host → UI | `window.ShavinHost.hotkeyStateChanged(state)` | وضعیت ثبت پس از هر تغییر/شکست. |

`state` شامل `enabled`, `registered`, `gesture`, `requestedGesture`, `status`, `reason`, `errorCode` است.

## فوکوس و عدم دزدی فوکوس

- میانبر، درخواست صریح کاربر است؛ پنجره به popup می‌رود، فعال می‌شود و فیلد متن فوکوس می‌گیرد.
- باز شدن با hover همان قرارداد قبلی را دارد و فعال‌سازی نمی‌کند (R-08)؛ این مسیر تغییری نکرده است.
- کلیک روی tray یا دکمه‌ی «ثبت سریع» در popup نیز فقط از همان `OpenQuickCapture` استفاده می‌کند.

## دسترسی

- پنل `role="dialog"` با عنوان `aria-labelledby`، فیلد متنی `aria-label`، خط وضعیت `role="status" aria-live="polite"`.
- `Escape` پنل را می‌بندد و متن نیمه‌کاره در `preferences.inboxDraftText` می‌ماند؛ `Ctrl+Enter` ذخیره می‌کند؛ `Enter` خط جدید است.
- ثبت خالی پیام صریح می‌دهد و پنل را باز نگه می‌دارد.
- متن کاربر فقط با `textContent` نمایش داده می‌شود؛ هیچ `innerHTML`/`eval`/`document.write` در مسیر این قابلیت نیست.

## تست

| لایه | فایل |
| --- | --- |
| .NET (Core) | `src/ShavinCalendar.Core.Tests/HotkeyGestureTests.cs`, `GlobalHotkeyControllerTests.cs`, `ValidationAndLoggingTests.cs` |
| Node (مدل و هم‌خوانی با C#) | `tests-js/hotkey.test.js` |
| Chromium (پنل، فوکوس، ذخیره در صندوق، Escape، conflict) | `tests-js/browser/quick-capture.mjs` |

**Windows واقعی:** ثبت واقعی `RegisterHotKey`، conflict با یک برنامه‌ی دیگر، sleep/resume، چند instance و startup باید روی Windows واقعی آزموده شود؛ در محیط Linux (این تغییر) اجرا نشده و «NOT TESTED» گزارش می‌شود. چک‌لیست در `docs/WINDOWS_VALIDATION_CHECKLIST_FA.md` است.
