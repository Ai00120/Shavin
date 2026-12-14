# تصمیم‌های معماری، ریسک‌ها و موضوعات باز — Shavin

## 1. تصمیم‌های معماری پایه (ADR)

| ADR | تصمیم | قاعده اجرایی |
|---|---|---|
| ADR-001 | حفظ WPF + WebView2 به‌عنوان baseline | مهاجرت به WinUI 3 فقط پس از spike و شواهد واقعی Windows در focus، Acrylic، DPI و multi-monitor. |
| ADR-002 | یک هسته داده مشترک | Event، Task، Note، Inbox، Reminder، Focus و Trade نباید ذخیره‌سازی موازی یا source of truth تکراری بسازند. |
| ADR-003 | حفظ schema v3 تا تصویب مدل جدید | تغییر schema فقط با proposal، ADR، migration idempotent، backup verified، rollback و fixtures. |
| ADR-004 | Local-first و offline-first | هیچ sync، telemetry، cloud LLM یا انتقال داده شخصی بدون opt-in صریح اضافه نشود. |
| ADR-005 | semantics زمانی صریح | تاریخ all-day از نوع date-only؛ timed event با IANA TZID و wall-clock semantics؛ DST gap/fold بدون حدس پنهان. |
| ADR-006 | جلوگیری از حذف خاموش recurrence | فیلدهای RRULE/ICS پشتیبانی‌نشده حفظ شوند یا گزارش روشن بدهند؛ ویرایش عنوان نباید recurrence را بازسازی و ناقص کند. |
| ADR-007 | Natural-language parser فقط پیشنهاددهنده | تاریخ/زمان/یادآور استخراج می‌شود؛ Event/Task ساختاریافته فقط پس از تأیید کاربر ذخیره می‌شود. |
| ADR-008 | جست‌وجوی معنایی کاملاً محلی و اختیاری | ابتدا exact search؛ semantic فقط پس از benchmark حافظه/latency و اثبات offline. |
| ADR-009 | پیوست‌ها در مخزن محلی مدیریت‌شده | سند فقط metadata/reference نگه دارد؛ MIME/size/path validation، hash و backup/restore لازم است. |
| ADR-010 | Trading Journal غیرتجویزی | ثبت و تحلیل انضباط مجاز؛ سیگنال، forecast یا توصیه Buy/Sell در scope نیست. |
| ADR-011 | تنظیمات باید اثر واقعی داشته باشند | کلید preference بدون UI/apply/persistence تست‌شده قابلیت محسوب نمی‌شود. |
| ADR-012 | Release gate واقعی Windows | تا اتمام Windows QA و وجود گواهی واقعی، نسخه unsigned Preview/RC باقی می‌ماند. |

## 2. ریسک‌های اصلی

| ID | ریسک | شدت | کاهش ریسک | Prompt |
|---|---|---|---|---|
| R-01 | اصلاحات local با Remote main متفاوت‌اند | بحرانی | تطبیق snapshot/diff قبل از هر تغییر؛ عدم بازنویسی patch محلی | P1-01..03 |
| R-02 | Debounced save هنگام خروج از دست برود | بحرانی | Flush + Host ACK + shutdown gate و تست خروج فوری | P1-04 |
| R-03 | preferences خراب startup را متوقف کند | بالا | schema validation و fallback محدود با حفظ داده | P1-05 |
| R-04 | Event edit duration/reminders/RRULE را از بین ببرد | بحرانی | preservation/round-trip tests و مقایسه قبل/بعد | P1-03 |
| R-05 | Host/UI handshake در main معیوب باشد | بحرانی | قرارداد واحد، timeout/retry و Windows runtime validation | P1-01 |
| R-06 | RRULE ناشناخته بی‌صدا حذف شود | بالا | preserve raw یا unsupported-property report | P1-03, P8-01 |
| R-07 | UI Reminder فقط بخشی از مدل را ویرایش کند | بالا | editor چندیادآوره و تست round-trip | P5-03 |
| R-08 | Hover باعث focus theft یا close loop شود | بالا | state machine، delay قابل تنظیم و تست Windows | P2-02, P2-03 |
| R-09 | Drag فقط در Header باشد نه Dock | متوسط | اثبات event wiring و سناریوی جابه‌جایی واقعی | P2-04 |
| R-10 | mixed DPI/multi-monitor بدون اعتبارسنجی باشد | بالا | ماتریس Windows و ثبت screenshot/log | P2-06 |
| R-11 | refresh همه viewها را render کند | متوسط | profiling قبل/بعد؛ active-only render | P8-06 |
| R-12 | Reminder فقط با process فعال کار کند | بالا | Native scheduler، restart/resume و idempotency | P5-04 |
| R-13 | attachment path/MIME/size ناامن باشد | بالا | local managed store، quarantine و traversal tests | P4-06, P8-04 |
| R-14 | مدل semantic محلی سنگین/کند باشد | متوسط | spike و benchmark با stop gate | P4-08 |
| R-15 | Holiday ایران منبع/مجوز نامطمئن داشته باشد | بالا | provenance دقیق؛ برچسب partial/unofficial تا تأیید | P3-06, P8-04, P8-08 |
| R-16 | روش قمری با مرجع منطقه‌ای فرق کند | متوسط | provider/adjust/source آشکار و آزمون مرجع | P3-03 |
| R-17 | Installer upgrade تراکنشی نباشد | بالا | staging، rollback و preservation data | P8-07 |
| R-18 | Authenticode certificate موجود نباشد | بالا برای public release | unsigned preview؛ امضا فقط با cert معتبر | P8-08 |
| R-19 | privacy leakage در log/network | بحرانی | static audit، sanitized logs، no egress | P8-04 |
| R-20 | scope creep و prompt چندوظیفه‌ای | متوسط | یک وظیفه، سختی حداکثر ۵/۱۰ و split در صورت نیاز | Governance |

## 3. موضوعات باز که باید پیش از تصمیم مرتبط حل شوند

| موضوع | قاعده فعلی | محل تصمیم |
|---|---|---|
| schema برای Inbox/Attachment/Focus/Trade | proposal جداگانه؛ schema v3 تا تصویب حفظ شود | P4/P5/P6 proposal؛ P8-02 migration |
| Optional encryption | ابتدا threat model و key recovery؛ بدون کلید امن enable نشود | P8-05 |
| Holiday ایران | غیررسمی/پوشش محدود تا تأیید منبع و license | P3-06/P8-04/P8-08 |
| Semantic search | exact local search baseline؛ semantic فقط در صورت benchmark مثبت | P4-08 |
| Global hotkey | register/unregister/conflict policy در Windows Host | P4-02 |
| Cloud/Google/Outlook sync | خارج از scope فعلی؛ پیش‌فرض ممنوع | تصمیم محصول جداگانه |
| Market data feed | خارج از scope؛ Trading Journal فقط ثبت دستی/محلی | P6 |
| Signing certificate | بدون cert معتبر، unsigned preview | P8-08 |
| Supported Windows versions | فقط نسخه‌هایی که در زمان release واقعاً تست شده‌اند | P8-08 |

## 4. خط قرمزهای مهندسی

- `docs/history/` و `handoff/` حذف یا بازنویسی نشوند.
- هیچ Commit/Push/Merge به `main` بدون اجازه جداگانه انجام نشود.
- هیچ فایل داده کاربر پاک، truncate یا بی‌صدا migrate نشود.
- لاگ‌ها نباید عنوان رویداد، متن یادداشت، شرح یا محتوای معاملاتی را ثبت کنند.
- تست Chromium جایگزین تست WPF/WebView2 واقعی نیست.
- موفقیت Build/CI به‌تنهایی تأیید UX، focus، DPI، installer یا اعلان Windows نیست.
