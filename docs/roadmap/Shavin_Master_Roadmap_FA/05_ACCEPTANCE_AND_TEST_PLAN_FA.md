# برنامه تست، پذیرش و Release Gates برای Shavin

## 1. اصل

Test pass در یک لایه، لایه‌های دیگر را پوشش نمی‌دهد. برای مثال، Chromium نمی‌تواند focus و acrylic پنجره WPF را اثبات کند؛ Windows build هم به‌تنهایی WebView2 ready handshake یا reminder scheduling را اثبات نمی‌کند.

## 2. هرم تست

| لایه | چه چیزی را اثبات می‌کند | نمونه |
|---|---|---|
| L0 Static / contract | syntax، type، schema، allowed actions | npm check، dotnet build، analyzers |
| L1 Unit | منطق خالص دامنه، تاریخ، recurrence، parser، selectors | JS node tests، .NET xUnit |
| L2 Component / integration | storage+domain، bridge protocol، import/export، task states | Host Bridge tests، import transaction، migration fixtures |
| L3 Browser E2E | RTL/LTR، views، forms، pointer/keyboard، user workflows | Playwright Chromium، screenshot baseline |
| L4 Windows host integration | WPF/WebView2 lifecycle، focus، tray، notifications، hotkey، file dialogs | Windows runner + real interactive Windows evidence |
| L5 Product acceptance | سناریوهای واقعی کاربر، داده واقعی/مصنوعی، معیار خوانایی و عملکرد | user acceptance checklist + release review |

## 3. گیت‌های عمومی هر پرامپت

پیش از تغییر: ثبت HEAD، branch، `git status`, test baseline، scope و backup/restore point متناسب با ریسک.

پس از تغییر:

1. `npm run check` و `node --test tests-js/*.test.js`؛
2. `dotnet test src/ShavinCalendar.Core.Tests/ShavinCalendar.Core.Tests.csproj`؛
3. Browser Integration و Host Bridge؛
4. تست اختصاصی prompt؛
5. `bash scripts/test-all.sh` یا workflow معادل؛
6. Build WPF/Windows در CI؛
7. تست دستی Windows در هر تغییری که Native window/focus/DPI/tray/scheduler/file picker/installer را لمس می‌کند؛
8. گزارش diff، نتیجه تست، محدودیت‌ها و عدم Commit/Push.

تست‌های نامرتبطی که در baseline از قبل fail بوده‌اند جداگانه گزارش شوند. تغییر نباید شکست جدید اضافه کند.

## 4. Test data و fixtureها

- تاریخ‌ها: نوروز، اسفند ۲۹/۳۰، مرز سال، کبیسه، روزهای مجاور ماه.
- زمان: Asia/Tehran، Europe/Amsterdam، America/New_York، Australia/Lord_Howe و حداقل یک zone بدون DST.
- Recurrence: FREQهای چهارگانه، INTERVAL، COUNT، UNTIL date/date-time، BYDAY ordinal، BYMONTH، BYMONTHDAY، WKST، EXDATE، RDATE، override، unsupported fields.
- داده: schema v3، fields missing، unknown keys، duplicate ID/UID، Persian/Arabic/Latin digits، emojis، combining characters، 5MB boundary، pretty/escaped import، corrupt primary/backup.
- Search: corpus فارسی با نیم‌فاصله، ی/ي، ک/ك، اعراب، اعداد فارسی/لاتین، punctuation، URL و متن ترکیبی.
- Trading: جلسات عبوری از نیمه‌شب، عدم معامله، draft ناقص، checklist versioned، record بدون نتیجه.
- Attachments: مسیر با space/فارسی، فایل بزرگ، MIME mismatch، symlink/path traversal، file missing، disk full.

## 5. Windows validation matrix

هر نسخه/فاز مرتبط با Native باید روی Windows واقعی بررسی شود؛ minimum matrix:

| محور | ماتریس/سناریو |
|---|---|
| OS | Windows 10 فقط اگر target/support policy فعلاً معتبر باشد؛ Windows 11 نسخه‌های پشتیبانی‌شده در زمان Release |
| DPI | 100%, 125%, 150%, 200% |
| Displays | تک مانیتور؛ چند مانیتور با DPI یکسان؛ mixed DPI؛ disconnect/reconnect |
| Taskbar | پایین/بالا/چپ/راست، auto-hide، تغییر work area |
| Lifecycle | launch, second launch, hide, show, tray exit, sleep/resume, lock/unlock, sign-in |
| WebView2 | runtime موجود/مفقود، browser process failure، navigation fail، initial data timeout/retry |
| Focus | hover open، Dock→Popup transit، modal، typing، outside-click، pin، Alt+Tab |
| Notifications | permission allowed/blocked، action click، snooze، restart، overdue، duplicate prevention |
| Storage | immediate exit, crash simulation, readonly folder, disk full, backup/restore, corrupt primary |
| Installer | clean install, upgrade, repair, rollback, uninstall/reinstall, data preservation, standard user |
| Accessibility | keyboard-only، NVDA/Narrator، high contrast، reduced motion، screen scaling |

برای هر اجرا: تاریخ، نسخه Windows/build، WebView2 Runtime، hardware، DPI، screen layout، app commit، logs، screenshot/video و نتیجه هر test case ثبت شود.

## 6. Performance budgets

اعداد زیر **اهداف پیشنهادی پذیرش** از اسناد ممیزی و چک‌لیست هستند؛ benchmark واقعی baseline هنوز باید ثبت شود:

| عملیات | هدف اولیه |
|---|---:|
| Cold start تا Dock visible | < 3s |
| Open Popup | < 300ms |
| تغییر ماه با 500 رویداد | < 200ms |
| Search با 5,000 رکورد | < 1s |
| Save سند 2MB | < 1s |
| UI | بدون freeze/block طولانی؛ اندازه‌گیری p50/p95 |
| Idle | CPU پایین و بدون رشد RAM پیوسته |

معیار نهایی باید روی Windows واقعی، hardware مشخص و dataset تکرارپذیر سنجیده شود؛ تغییر بودجه نیازمند دلیل و ثبت تصمیم است.

## 7. گیت‌های خروج فاز

| فاز | گیت سخت |
|---|---|
| P1 | no-empty-save؛ handshake/timeout/retry؛ transactional import؛ data preservation؛ shutdown flush؛ startup recovery؛ full automated suites؛ هیچ P0 داده‌ای باز نباشد |
| P2 | Hover/click/Pin/drag/snap؛ pointer transit؛ multi-monitor/DPI؛ no focus theft؛ Windows screenshots/logs |
| P3 | Now & Next selectors؛ timeline/conflict؛ time zones؛ history؛ capacity formula با golden fixtures |
| P4 | Persian parser با golden corpus و explicit confirm؛ Inbox durability؛ hotkey؛ attachments safe; exact search; semantic only if offline benchmark passes |
| P5 | task state/dependencies؛ multiple reminders/actions؛ durable scheduler؛ focus recovery؛ no duplicate/missed notification in accepted cases |
| P6 | pre/post trade round-trip؛ strategy versioning؛ discipline reports؛ no advice; attachments/export |
| P7 | preferences effective and persistent؛ profiles isolated؛ preview rollback؛ accessibility checklist؛ reports accurate |
| P8 | migration/backup restore/retention/encryption decisions; security review; performance budgets; installer repair/rollback; complete Windows QA; checksum/signature status |

## 8. Stable/Commercial Release Gate

Stable اعلام نمی‌شود مگر:

- هیچ P0/P1 حل‌نشده در data safety، security یا launch باقی نمانده باشد؛
- همه P1–P8 requirements پذیرفته‌شده باشند یا scope exclusion صریح داشته باشند؛
- Windows WPF/WebView2 واقعی روی سیستم‌های اعلام‌شده تأیید شده باشد؛
- Installer fresh/upgrade/repair/rollback/uninstall در standard user profile کار کند؛
- data migration، backup/restore و failure injection پاس شوند؛
- Accessibility حداقل روی Keyboard/Narrator/NVDA و high contrast بررسی شده باشد؛
- Performance budgets روی دستگاه/fixture ثبت شوند؛
- third-party licenses and holiday data redistribution terms بررسی شده باشد؛
- code signing status واقعی باشد؛ بدون گواهی، release unsigned preview/RC بماند؛
- checksum از artifact نهایی پس از signing تولید و verify شود؛
- Release manifest، known limitations و Windows evidence ضمیمه شوند.

## 9. استاندارد گزارش هر Prompt

گزارش باید شامل: commit/branch/status before & after؛ root cause؛ فایل‌های تغییرکرده؛ تصمیم‌های معماری/schema؛ test commands و شمارش دقیق؛ screenshot/log references؛ Windows-tested vs not-tested؛ data comparison/backup proof؛ limitations؛ P0/P1 remaining؛ و statement درباره Commit/Push باشد.
