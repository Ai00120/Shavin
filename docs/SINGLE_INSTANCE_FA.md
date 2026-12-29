# تک‌نمونه‌ای، چرخه‌ی خروج و Startup — SHV-01

این سند قرارداد اجرای تک‌نمونه‌ای Shavin Calendar را تعریف می‌کند. هدفش رفع
دو ایراد مرتبط است:

1. اجرای دوم برنامه هم رویداد «فعال‌سازی» را ست می‌کرد و هم در `OnExit` خودش
   رویداد «خروج» مشترک را؛ در نتیجه نمونه‌ی اول درست هنگام فعال‌سازی شروع به
   بسته شدن می‌کرد و پنجره‌اش وسط خاموشی نمایش داده می‌شد.
2. پیام فعال‌سازی دیرهنگام (بعد از شروع خروج) هیچ گاردی نداشت و خطای آن به
   `DispatcherUnhandledException` می‌رسید؛ یعنی دیالوگ خطای عمومی و پایان برنامه.

schema داده، ترجیحات و رابط کاربری تغییر نمی‌کند. `schemaVersion` همان ۴ است و
هیچ مهاجرت یا فیلد جدیدی اضافه نشده است.

## ۱. مالکیت رویدادهای نام‌دار

هر کاربر ویندوز یک جفت نام مشترک دارد:

| نام | کاربرد |
|---|---|
| `Local\ShavinCalendar.Instance.<SID>` | mutex تک‌نمونه‌ای |
| `Local\ShavinCalendar.Activate.<SID>` | فعال‌سازی نمونه‌ی در حال اجرا |
| `Local\ShavinCalendar.Quit.<SID>` | خروج کامل (مسیر `--quit` نصب‌کننده) |
| `Local\ShavinCalendar.ReminderTick.<SID>` | بیدارکردن زمان‌بند پایدار یادآور |

`InstanceSignalPlan.ForExit` در `src/ShavinCalendar.Core/InstanceSignals.cs`
تنها مرجع تصمیم است:

- فقط فرآیندی که مالک mutex است اجازه دارد رویدادها را ست کند.
- mutex فقط توسط مالک آزاد می‌شود.
- هر رویداد تنها وقتی ست می‌شود که thread شنونده‌ی همان رویداد واقعاً زنده
  باشد؛ یک startup شکست‌خورده رویدادی را بیدار نمی‌کند.
- یک فرآیند غیرمالک (اجرای دوم یا `--remind-tick`) هیچ رویدادی را در
  `OnExit` ست نمی‌کند. اجرای دوم فقط پیش از `Shutdown()` رویداد فعال‌سازی را
  ست می‌کند و `--quit` همان درخواست صریح مستند نصب‌کننده می‌ماند.

لاگ خروج فقط مقادیر غیرحساس را ثبت می‌کند:
`Owner=<bool>; WokeActivate=<bool>; WokeQuit=<bool>; WokeReminderTick=<bool>`.

## ۲. چرخه‌ی عمر

`ShutdownLifecycle` در `src/ShavinCalendar.Core/ActivationGuard.cs` یک ماشین
حالت کوچک است و `MainWindow` فقط از طریق آن وضعیت را عوض می‌کند:

| رویداد | وضعیت | فعال‌سازی مجاز؟ |
|---|---|---|
| شروع عادی | `ExitCommitted=false`, `ShutdownInProgress=false` | بله |
| بستن پنجره (X) | بدون تغییر؛ close لغو و به Dock برمی‌گردد | بله |
| شروع خروج (tray/`--quit`) | `ShutdownInProgress=true` | خیر (`shutdown-in-progress`) |
| انصراف در پیام ذخیره | `CancelShutdown()` | بله |
| تأیید خروج / SessionEnding | `CommitExit()` (یک‌طرفه) | خیر (`exit-committed`) |
| Dispatcher در حال خاموشی | — | خیر (`dispatcher-shutdown`) |
| پنجره‌ی هنوز Load نشده | — | خیر (`window-not-loaded`) |

نکته‌ی مهم: `OnClosing` هرگز `BeginShutdown`/`CommitExit` را صدا نمی‌زند. بستن
سطح فقط به Dock برمی‌گردد و یک اجرای دوم بعد از آن باید همچنان بتواند پنجره را
فعال کند.

`MainWindow.ActivateFromExternalLaunch()` پیش از هر `SetMode`/`Show`/`Activate`
از `ShutdownLifecycle.CanActivate(IsLoaded, Dispatcher.HasShutdownStarted)`
می‌پرسد، دلیل رد را با کد ثابت (`ActivationGuard.Describe`) در لاگ می‌نویسد و
کل مسیر را در `try/catch` محلی نگه می‌دارد؛ خطای دیرنگام فقط
`AppLog.Exception("ExternalActivation", ...)` می‌شود و به دیالوگ خطای عمومی
نمی‌رسد. شنونده‌ی `App` هم همین محافظت را به‌عنوان لایه‌ی دوم دارد.

## ۳. Startup و میانبر قدیمی

تنها مکانیزم Startup، مقدار `ShavinCalendar` در
`HKCU\Software\Microsoft\Windows\CurrentVersion\Run` است؛ نصب‌کننده و
`StartupRegistration` هر دو همین نام را می‌نویسند و نصب‌کننده هیچ میانبری در
پوشه‌ی Startup نمی‌سازد. `Setup.exe /repair` و `Uninstall.exe /repair` مقدار
Run را دست نمی‌زنند و `KeepStartupChoice` انتخاب «خاموش» کاربر را در ارتقا
حفظ می‌کند.

نسخه‌های پیش‌نمایش قدیمی `Startup\Shavin Calendar.lnk` می‌ساختند. برای همین
`LegacyStartupShortcut.RemoveIfOwned()` فقط در فرآیند مالک mutex اجرا می‌شود و:

1. مسیر دقیق `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\Shavin Calendar.lnk`
   را بررسی می‌کند؛ اگر فایل نباشد کاری نمی‌کند.
2. مقصد `.lnk` را با `WScript.Shell` می‌خواند.
3. `StartupShortcutPolicy.IsOwnedShortcut` تصمیم می‌گیرد: نام فایل باید دقیقاً
   `Shavin Calendar.lnk` باشد، مقصد باید یک مسیر مطلق با نام
   `ShavinCalendar.exe` باشد و یا برابر executable جاری باشد یا در پوشه‌ی
   `ShavinCalendar` (مسیر پیش‌فرض نصب‌کننده) قرار بگیرد.
4. فقط اگر همه‌ی شرط‌ها برقرار باشد فایل حذف می‌شود؛ در غیر این صورت
   `Legacy startup shortcut kept. Reason=not-owned` ثبت می‌شود و میانبر کاربر
   دست‌نخورده می‌ماند. اگر مقصد قابل خواندن نباشد، هیچ حذفی انجام نمی‌شود.

## ۴. آزمون‌ها و شواهد

خودکار (Linux، همین مخزن):

- `dotnet test src/ShavinCalendar.Core.Tests/ShavinCalendar.Core.Tests.csproj`:
  مالکیت رویداد برای مالک/غیرمالک/بدون شنونده، ترتیب close/activate،
  یک‌طرفه بودن `CommitExit` و سیاست حذف میانبر Startup.
- `node --test tests-js/startup-single-instance.test.js`: سیم‌کشی واقعی
  `App.OnExit`، شاخه‌ی اجرای دوم، گارد فعال‌سازی، `OnClosing`، مسیرهای خروج و
  هم‌نامی مقدار Run بین برنامه و نصب‌کننده.
- کامپایل cross-target اپ (`dotnet build src/ShavinCalendar.App`) روی Linux
  فقط **کامپایل** است، نه اجرای WPF.

اجرای واقعی Windows (چند نمونه، Run key، میانبر قدیمی، logoff/SessionEnding،
پنجره‌ی در حال خروج) **NOT RUN** است و در بخش ۱۰ و ۱۰-ب
`docs/WINDOWS_VALIDATION_CHECKLIST_FA.md` به‌صورت دستی بررسی می‌شود. شاهد
Chromium یا Linux جای شاهد WPF/WebView2 را نمی‌گیرد.
