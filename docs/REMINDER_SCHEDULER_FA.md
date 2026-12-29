# زمان‌بند پایدار یادآور — P5-04 / REM-03

این سند تصمیم، قرارداد و شواهد «زمان‌بند پایدار اعلان Native» را ثبت می‌کند.
یادآورها تا پیش از این وظیفه فقط با یک زنگ‌بند دوره‌ای ۶۰ ثانیه‌ای در حین اجرای
برنامه بررسی می‌شدند؛ اگر برنامه بسته بود، ویندوز خواب بود یا کاربر تازه وارد
می‌شد، یادآوری از دست می‌رفت. سیاست خودِ یادآور (لیست چندتایی، پنج اقدام،
سیاست تکرار، ساعات سکوت) در P5-03 ساخته شده و بدون تغییر باقی می‌ماند؛ این وظیفه
فقط «چه‌وقت بررسی شود» و «کلیک کجا برود» را پایدار می‌کند.

## ADR-013 — Task Scheduler ویندوز برای بیدارکردن، UI برای تحویل

**تصمیم:** یک وظیفه‌ی زمان‌بندی‌شده‌ی per-user در Windows Task Scheduler هر ۵ دقیقه
برنامه را با آرگومان `--remind-tick` اجرا می‌کند. این اجرا فقط یک «تلنگر» است:
یا نمونه‌ی در حال اجرا را بیدار می‌کند یا برنامه را بالا می‌آورد، و بعد UI همان
بررسی یادآور را انجام می‌دهد. **هیچ اعلانی از سمت Host ساخته نمی‌شود.**

**چرا Task Scheduler و نه Windows Toast مستقیم:**

| معیار | Task Scheduler + تحویل در UI (انتخاب‌شده) | Toast با XML + COM (`ToastNotificationManager`) |
|---|---|---|
| کارکرد پس از بستن برنامه | بله (وظیفه‌ی مستقل از process) | فقط با بسته‌ی اپ ثبت‌شده (MSIX/AppUserModelID) |
| نیاز به بسته‌بندی/امضا | ندارد | نیاز به هویت اپ ثبت‌شده در Start Menu |
| یکتایی منطق یادآور | همان `reminders.js` (بدون کپی) | باید dedupe و سیاست را دوباره پیاده کند |
| Action Center و دکمه‌های Toast | ندارد (بالون Tray) | دارد |
| وضعیت Preview بدون امضا (ADR-012) | سازگار | ناسازگار |

هزینه‌ی پذیرفته‌شده: اعلان همچنان بالون Tray است و دکمه‌های Action Center ندارد؛
این مورد در بخش محدودیت‌ها ثبت شده است.

**چرا تحویل در UI و نه در tick:** کلید یکتاسازی تحویل
(`meta.firedReminders` + `meta.reminderActions`) در سند کاربر است و UI آن را
می‌خواند و می‌نویسد. اگر tick خودش اعلان می‌داد، دو مسیر تحویل و دو دفتر dedupe
داشتیم و اعلان تکراری اجتناب‌ناپذیر می‌شد (R-12، AC-2).

## اجزا

| فایل | نقش |
|---|---|
| `js/core/reminder-plan.js` | خالص: از کاندیدها، پلن تحویل می‌سازد (due / future / deferred / expired / closed) و شکل sidecar را می‌سازد و می‌خواند |
| `js/ui/app.js` | `collectReminderCandidates`، `runReminderCheck`، `publishReminderPlan`، `deliverReminder` (تنها مسیر تحویل) |
| `Core/ReminderPlanStore.cs` | `ReminderPlanParser` (اعتبارسنجی و سقف) + ذخیره‌ی اتمیک `reminders.plan.json` |
| `Core/ReminderPlanRequest.cs` | تنها پاکت پذیرفته‌شده‌ی `reminderPlan`: پلن زیر `data` (همان شکل `save`)؛ پلن در ریشه خوانده نمی‌شود (SHV-02) |
| `Core/ReminderTick.cs` | `Decide(plan, now)`: آیا این تلنگر باید برنامه را بالا بیاورد؟ |
| `Core/ReminderTaskDefinition.cs` | XML و آرگومان‌های `schtasks` (تست‌پذیر بدون ویندوز) |
| `App/ReminderTaskService.cs` | اجرای `schtasks.exe` (ثبت/حذف وظیفه) |
| `App/NotificationProbe.cs` | خواندن سوئیچ‌های اعلان ویندوز برای AC-4 |
| `App/App.xaml.cs` | مسیر `--remind-tick`، رویداد بیدارباش تک‌نمونه‌ای |
| `App/MainWindow.xaml.cs` | `RunReminderTick`، پلن، وضعیت زمان‌بند، payload کلیک |

## چرخه‌ی کار

```text
UI (هر ۶۰ ثانیه و در هر رویداد)            Host                          Windows
─────────────────────────────            ─────────────────             ───────
collectReminderCandidates()
  → buildReminderPlan(now)
  → deliverReminder() برای due‌ها
  → serializeReminderPlan()  ──────────►  reminderPlan { data: plan }
                                          ReminderPlanRequest.Read (فقط data)
                                          ReminderPlanParser.Parse
                                          ReminderPlanStore.Save (atomic)
                                          SyncReminderTask(enabled) ──► schtasks /Create
                                                                        (هر ۵ دقیقه)
                                          ── schtasks /Run ──────────► ShavinCalendar.exe --remind-tick
                                          ReminderTick.Decide(plan)
                                            Wake=false → خروج (بدون اعلان)
                                            Wake=true  → بالا آمدن، RunReminderTick
                                          window.ShavinHost.reminderTick()
UI  ◄───────────────────────────────────
runReminderCheck() (همان مسیر، همان دفتر dedupe)
```

`--remind-tick` اگر نمونه‌ای در حال اجرا باشد، به‌جای تحویل، رویداد
`Local\ShavinCalendar.ReminderTick.<SID>` را ست می‌کند و خارج می‌شود؛ بنابراین
همیشه یک مسیر تحویل وجود دارد.

## بازمحاسبه (AC-1)

| رویداد | مسیر | نتیجه |
|---|---|---|
| tick زمان‌بندی‌شده | `App` → `--remind-tick` → `RunReminderTick` | بررسی فوری |
| restart / ورود به ویندوز | همان tick (وظیفه‌ی per-user با trigger ورود) | بررسی فوری |
| بازگشت از خواب | `SystemEvents.PowerModeChanged(Resume)` | بررسی فوری |
| تغییر ساعت/منطقه زمانی | `SystemEvents.TimeChanged` | بررسی فوری |
| باز شدن قفل/ورود | `SystemEvents.SessionSwitch(SessionUnlock/SessionLogon)` | بررسی فوری |
| شروع برنامه توسط کاربر | `ready` → اولین بررسی (۴ ثانیه) و سپس هر ۶۰ ثانیه | بررسی دوره‌ای |

پلن روی دیسک فقط «تحویل‌های پیش‌رو» را نگه می‌دارد (حداکثر ۶۴ مورد) و همه‌ی
زمان‌ها مطلق (`...Z`) هستند، پس مقایسه در tick هیچ تبدیل منطقه‌زمانی لازم ندارد.

## یکتایی تحویل (AC-2)

- کلید نمونه‌ی یادآور همان کلید P5-03 است: `eventId|date|time|minutesBefore` یا
  `task|taskId|date|time|minutesBefore`.
- کلید تحویل (`reminderFireKey`) برای تحویل پایه همان کلید قدیمی است تا تاریخچه‌ی
  نوشته‌شده با نسخه‌های قبلی معتبر بماند؛ تحویل دوباره (snooze/interval) کلید
  `key@nextFireAt` دارد.
- پلن فقط تا وقتی یک تحویل در `firedReminders` نیست آن را «due» اعلام می‌کند،
  پس یک بررسی تکراری، یک tick تکراری و یک اجرای دوباره‌ی برنامه هیچ‌کدام اعلان
  دوم نمی‌سازند. تحویل‌شده بلافاصله از پلن حذف می‌شود.
- تلنگر هرگز خودش اعلان نمی‌دهد؛ پس منبع تحویل یکی است.

## کلیک و deep-link (AC-3)

`bridge.notify` علاوه بر `date` و `eventId`، `kind` و `recordId` را هم می‌فرستد.
Host آن‌ها را در `_lastNotificationKind`/`_lastNotificationRecordId` نگه می‌دارد و
کلیک بالون payload `{ date, kind, recordId, eventId }` را به
`window.ShavinHost.notificationClicked` می‌دهد. UI رکورد را با شناسه پیدا می‌کند و
ویرایشگر همان رویداد/کار را باز می‌کند؛ اگر رکورد حذف شده باشد، فقط روز انتخاب
می‌شود.

## وضعیت غیرفعال بودن اعلان (AC-4)

`NotificationProbe` دو مقدار per-user را می‌خواند:

- `HKCU\Software\Microsoft\Windows\CurrentVersion\PushNotifications\ToastEnabled`
- `HKCU\Software\Microsoft\Windows\CurrentVersion\Notifications\Settings\NOC_GLOBAL_SETTING_TOASTS_ENABLED`

نتیجه به سه حالت تبدیل می‌شود: `available` / `system-disabled` (صفر بودن مقدار) /
`unknown` (خواندن ممکن نشد). پاسخ `notify` فیلد `ok` و `error: "system-disabled"`
و `capability` را برمی‌گرداند و UI یک بار در هر نشست پیام
`reminderNotificationsSystemOff` را نشان می‌دهد؛ کارت درون‌برنامه‌ای همیشه هست،
پس یادآور از دست نمی‌رود. خط وضعیت تنظیمات هم زمان‌بند و هم اعلان را گزارش
می‌کند.

## وضعیت زمان‌بند و fallback

| حالت | معنی | رفتار |
|---|---|---|
| `task` | وظیفه ثبت شد | tick پایدار فعال است |
| `in-process` (`Denied` / `Failed` / `Unsupported`) | ثبت ممکن نشد | فقط زنگ‌بند ۶۰ ثانیه‌ای؛ یک بالون و یک خط وضعیت |
| `unknown` | هنوز پرسیده نشده | متن fallback نمایش داده می‌شود |

ثبت ناموفق هرگز برنامه را متوقف نمی‌کند: یادآورها مثل قبل در حین اجرا کار
می‌کنند و دلیل آن در لاگ، تنظیمات و یک بالون دیده می‌شود.

## حریم خصوصی

- هیچ شبکه، telemetry، همگام‌سازی یا API خارجی اضافه نشده است.
- sidecar در `%LOCALAPPDATA%\ShavinCalendar\reminders.plan.json` است: فقط
  شناسه، زمان مطلق، نوع، عنوان کوتاه (≤۱۲۰ نویسه) و تاریخ/ساعت.
- داده‌ی سند کاربر (schema v3) تغییر نکرده و مهاجرتی اجرا نمی‌شود.

## تست‌ها

- `tests-js/reminder-plan.test.js` — پلن، due/future/deferred/expired/closed،
  sidecar، سقف ۶۴ مورد و خواننده‌ی تدافعی.
- `tests-js/reminder-scheduler-contract.test.js` — تطبیق اعلان‌های JS و C#
  (نسخه، سقف، نام فیلدها، مسیر آرگومان، allowlist پل، نبود تحویل در Host).
- `tests-js/reminder-plan-envelope.test.js` — پیام واقعی پل را می‌گیرد و همان
  پاکت `data` را با fixtureها مقایسه می‌کند؛ پاکت قدیمی `{ plan }` شکست می‌خورد.
- `src/ShavinCalendar.Core.Tests/ReminderPlanBridgeContractTests.cs` — همان
  fixtureها را از اعتبارسنج و `ReminderPlanRequest` واقعی می‌گذراند، پلن
  خاموش/خالی و پاکت قدیمی/خراب را رد می‌کند و ساخت/بازخوانی sidecar و تصمیم tick
  را بررسی می‌کند.
- `tests-js/browser/reminder-scheduler.mjs` — با Host شبیه‌سازی‌شده: تحویل،
  عدم تکرار، پلن ارسالی، tick، deep-link، خط وضعیت، نبود درخواست بیرونی.
- `src/ShavinCalendar.Core.Tests/ReminderSchedulerTests.cs` — پارسر پلن،
  `ReminderTick.Decide`، XML/آرگومان وظیفه، `NotificationCapability`.

## آزمون واقعی Windows

این وظیفه رفتار Native را لمس می‌کند و تأیید آن فقط با اجرای واقعی Windows معتبر
است. در محیط اجرای این تغییر (Linux) امکان‌پذیر نبود، پس وضعیت «NOT RUN» است.
چک‌لیست اجرا روی ویندوز:

1. `schtasks /Query /TN ShavinCalendar\ReminderTick` پس از باز کردن برنامه.
2. یک یادآور ۲ دقیقه بعد بسازید، برنامه را کامل ببندید، منتظر بمانید → بالون.
3. یادآور دیگری بسازید، ویندوز را restart کنید → پس از ورود، بالون.
4. یادآور سوم، سپس sleep و resume → بالون بدون تکرار.
5. منطقه زمانی را تغییر دهید → زمان یادآور مطابق منطقه‌ی مرجع محاسبه شود.
6. اعلان‌های ویندوز را خاموش کنید → پیام «اعلان‌های ویندوز خاموش است» و کارت
   درون‌برنامه‌ای.
7. آفلاین کامل → هیچ تفاوتی در تحویل نباشد.
8. کلیک بالون → ویرایشگر همان رویداد/کار.
9. `%LOCALAPPDATA%\ShavinCalendar\reminders.plan.json` فقط تحویل‌های پیش‌رو را
   داشته باشد.

## محدودیت‌ها

- اعلان بالون Tray است، نه Windows Toast/Action Center؛ دکمه‌های اقدام روی اعلان
  سیستم نیستند (P5-03 کارت درون‌برنامه‌ای را دارد).
- Focus Assist / حالت تمرکز از طریق رجیستری قابل خواندن مطمئن نیست؛ پوشش داده
  نمی‌شود و در `KNOWN_LIMITATIONS_FA.md` ثبت شده است.
- یک یادآور بیش از ۲۴ ساعت دیرتر تحویل داده نمی‌شود (`REMINDER_GRACE_MS`).
- بازه‌ی دقت tick تا ۵ دقیقه است؛ یادآوری که در این فاصله due شود در اولین tick
  تحویل می‌شود (تحویل دیرهنگام، نه ازدست‌رفته).
- اگر کاربر وظیفه‌ی `ShavinCalendar\ReminderTick` را در Task Scheduler حذف یا
  غیرفعال کند، ثبت بعدی (تغییر تنظیم یادآور یا اجرای دوباره‌ی برنامه) آن را
  بازمی‌گرداند.
