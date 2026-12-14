# ماتریس ردیابی نیازمندی‌های Shavin

نسخه ماشین‌خوان در `08_TRACEABILITY_MATRIX.csv` همراه این سند ارائه شده است. وضعیت فعلی بر مبنای `main@2f42a97` است، نه patchهای گزارش‌شده در Working Tree بیرونی. «موجود» به معنای source evidence؛ «تأیید Windows» فقط با شواهد واقعی Windows.

| ID | حوزه | نیازمندی | فاز | پرامپت | شاهد/مبنای وضعیت | معیار پذیرش |
|---|---|---|---|---|---|---|
| GOV-01 | حکمرانی | هر تغییر با baseline branch/commit/working tree ثبت شود. | Gate 0 | همه | Baseline Git فعلی | HEAD، branch، status و diff ثبت باشند. |
| GOV-02 | حکمرانی | هر پرامپت فقط یک وظیفه داشته باشد و سختی ≤5/10 باشد. | همه | همه | قالب پرامپت | یک خروجی واحد و testable؛ سختی ثبت‌شده. |
| GOV-03 | حکمرانی | Commit/Push فقط با اجازه روشن کاربر باشد. | Gate 0 | همه | Git policy | هیچ commit/push خودکار. |
| GOV-04 | حکمرانی | `docs/history/` و `handoff/` verbatim حفظ شوند. | همه | همه | مقایسه SHA مسیرها | عدم تغییر بدون اجازه مستقل. |
| DAT-01 | داده | داده محلی و offline-first؛ no hidden sync/telemetry. | P1/P8 | P1-01,P8-04 | کد/config/network scan | هیچ ارسال محتوای شخصی. |
| DAT-02 | داده | schema migration idempotent, transactional و قابل بازیابی باشد. | P1/P8 | P8-02 | migration fixtures | تکرار migration داده را تغییر ناخواسته ندهد. |
| DAT-03 | داده | save در خروج flush و ACK شود. | P1 | P1-04 | app.js debounce؛ MainWindow shutdown | Save فوری قبل از exit بازیابی‌پذیر باشد. |
| DAT-04 | داده | backup verified قبل از migration/restore/overwrite. | P1/P8 | P8-02,P8-03 | DataFileStore tests | hash backup برابر و source intact. |
| DAT-05 | داده | corrupt preferences باعث startup crash نشود. | P1 | P1-05 | preferences normalization | startup با defaults امن، event data محفوظ. |
| DAT-06 | داده | Import candidate به‌صورت transactional؛ error نباید زنده را mutate کند. | P1 | P1-02 | storage tests | failure => source document byte/semantic unchanged. |
| DAT-07 | داده | مدت، یادآور و RRULE در ویرایش بی‌تغییر حفظ شوند. | P1 | P1-03 | dialogs.js source issue | save/reload comparator برابر باشد. |
| DAT-08 | داده | unsupported recurrence properties حذف خاموش نشوند. | P1/P8 | P1-03,P8-01 | recurrence/ics fixtures | preserve raw or explicit warning/unsupported report. |
| DAT-09 | داده | attachments امن، محلی، محدود و backupable باشند. | P4/P8 | P4-06,P8-02,P8-03,P8-04 | file validation tests | path traversal/overwrite ممنوع؛ restore پیوست. |
| SEC-01 | امنیت | Bridge version/origin/action/size/schema validation داشته باشد. | P1/P8 | P1-01,P8-04 | Core tests + Windows host | origin غیرمجاز و action ناشناخته رد. |
| SEC-02 | امنیت | متن user امن render شود و logs حاوی محتوا نباشد. | P8 | P8-04 | DOM/security tests | XSS payload متن بماند؛ logs scrubbed. |
| SEC-03 | امنیت | permissions/download/external navigation پیش‌فرض محدود. | P8 | P8-04 | WebView2 policy + Windows | untrusted origin/resource مسدود. |
| CAL-01 | تقویم | Jalali/Gregorian/Hijri با convention/provider مشخص. | موجود/P3 | P3-01..03 | core tests / golden fixtures | روش قمری و محدوده پوشش صریح. |
| CAL-02 | تقویم | Month/Week/Day/Year/Agenda بر مدل مشترک. | موجود/P3 | P3-01,P3-02 | browser regression | نمایش‌ها در مرز ماه/سال/هفته همسان. |
| CAL-03 | تقویم | تاریخ‌های تمام‌روز date-only باقی بمانند. | P1/P8 | P1-03,P8-01 | round-trip tests | DST/UTC date shift رخ ندهد. |
| CAL-04 | تقویم | time zone IANA و DST gap/fold explicit. | موجود/P3 | P3-03 | TZ golden tests | ساعت دیواری در تکرار ثابت بماند. |
| CAL-05 | تقویم | روز بعدی/کار مهم/Now & Next. | P3 | P3-01 | selector + UI tests | next event/task با priority & timezone. |
| CAL-06 | تقویم | timeline و conflict/buffer awareness. | P3 | P3-02 | overlap/time fixtures | overlap قابل فهم و بدون block شدن. |
| CAL-07 | تقویم | چند منطقه زمانی و trading sessions. | P3/P6 | P3-03,P6-01 | IANA zone tests | DST/session boundaries درست. |
| CAL-08 | تقویم | تاریخچه گذشته و activity memory. | P3/P7 | P3-04,P7-05 | history fixtures | منبع هر event/task/note قابل بازگشت. |
| CAL-09 | تقویم | daily capacity metric با تعریف شفاف. | P3 | P3-05 | manual calculation fixtures | ظرفیت/overload explainable. |
| HOL-01 | تعطیلات | holiday dataset نسخه‌دار با country/region/category/source/license/effective years و offline integrity. | P3/P8 | P3-06,P8-04,P8-08 | holiday manifests موجود جزئی/ایران غیررسمی | no unsupported official claims; coverage status and provenance visible. |
| ICAL-01 | تبادل داده | iCalendar import/export در subset اعلام‌شده با recurrence/timezone/alarms و unsupported-property report. | P8 | P8-01 | ics.js current subset; custom VTIMEZONE import partial | round-trip supported fixtures; unknown fields not silently lost. |
| LOC-01 | بومی‌سازی | UI Persian RTL و English LTR، numbering, fonts and locale semantics preserve data. | P7 | P7-04,P7-01 | current fa/en UI and local Vazirmatn | screen-reader + mixed-direction strings; no data mutation on locale switch. |
| BUF-01 | مدیریت زمان | زمان آماده‌سازی/رفت‌وآمد/استراحت و buffer بین تعهدات در برنامه روز لحاظ شود. | P3/P5 | P3-02,P3-05,P5-03 | not in current source | calculated only from user-defined parameters; conflicts and unknown duration explicit. |
| DCK-01 | Dock | ساعت/تاریخ Dock خوانا و قابل تنظیم. | P2/P7 | P2-01,P7-01 | screenshots + DPI | خوانایی و اندازه در DPI matrix. |
| DCK-02 | Dock | Hover open/close قابل تنظیم. | P2 | P2-02,P2-03 | Windows pointer tests | delay، cancel، click fallback. |
| DCK-03 | Dock | Popup هنگام عبور موس از Dock به آن باز بماند. | P2 | P2-03 | Windows route scenario | no premature deactivate. |
| DCK-04 | Dock | Pin و dismiss behavior. | P2 | P2-03 | Windows UI tests | pin prevents hover close. |
| DCK-05 | Dock | Drag dock و snap. | P2 | P2-04 | Windows drag tests | dock draggable, click distinguished. |
| DCK-06 | Dock | Context menu و wheel mini-calendar. | P2 | P2-05 | Browser/Windows tests | wheel only over calendar. |
| DCK-07 | Dock | multi-monitor, work area, mixed DPI. | P2 | P2-06 | Windows evidence | no clipping/jump after display changes. |
| CAP-01 | ثبت سریع | Inbox برای متن خام و item ناقص. | P4 | P4-01 | schema + UI tests | draft never lost or forced complete. |
| CAP-02 | ثبت سریع | global hotkey. | P4 | P4-02 | Windows tests | register, conflict, unregister. |
| CAP-03 | ثبت سریع | Persian natural date/time parser. | P4 | P4-03 | golden Persian corpus | candidate extraction, no automatic save. |
| CAP-04 | ثبت سریع | user confirmation and ambiguity resolution. | P4 | P4-04 | browser tests | explicit confirm before Event creation. |
| CAP-05 | ثبت سریع | convert Inbox into Event/Task/Note/Trade note. | P4 | P4-05 | idempotency tests | no duplicate and source reference retained. |
| CAP-06 | ثبت سریع | attachments files/images/links. | P4 | P4-06 | file IO/security | local managed store, backup restore. |
| CAP-07 | جست‌وجو | unified exact search local. | P4 | P4-07 | search fixtures/performance | Persian normalization and filters. |
| CAP-08 | جست‌وجو | offline semantic search only if justified. | P4 | P4-08 | offline benchmark | no external model/API; fallback available. |
| TSK-01 | وظایف | Task lifecycle/status/priority/next action. | P5 | P5-01 | task transitions | event/task distinction preserved. |
| TSK-02 | وظایف | dependencies/waiting/defer counts. | P5 | P5-02 | graph tests | no cycles, repeated defer history. |
| REM-01 | یادآوری | multiple reminders with action states. | P5 | P5-03 | schedule/state tests | add/edit/remove multiple reminders. |
| REM-02 | یادآوری | Done/Later/Snooze/Cancel and escalation policy. | P5 | P5-03 | idempotency tests | stops according to policy. |
| REM-03 | یادآوری | durable Windows scheduler through restart/login/sleep. | P5 | P5-04 | Windows lifecycle evidence | no missing/duplicate notifications. |
| FOC-01 | تمرکز | Focus timer, history, target and DND. | P5 | P5-05 | clock-injected tests | elapsed correct and recoverable. |
| FOC-02 | تمرکز | capture ideas without exiting focus. | P4/P5 | P4-01,P5-05 | integration test | focus state stays active. |
| TRD-01 | معامله | trading sessions by timezone. | P6 | P6-01 | calendar/timezone fixtures | DST and non-trading days. |
| TRD-02 | معامله | pretrade rationale/invalidation/risk/checklist. | P6 | P6-02 | form/validation tests | draft and completed state preserved. |
| TRD-03 | معامله | posttrade result/compliance/notes/chart. | P6 | P6-03 | round-trip + attachment | pretrade fields unchanged. |
| TRD-04 | معامله | strategy rules and discipline review. | P6 | P6-04 | versioned templates | no trading recommendation. |
| TRD-05 | معامله | behavior/compliance reports. | P6/P7 | P6-05,P7-05 | aggregate fixtures | definitions/sample size explicit. |
| TRD-06 | معامله | journal export linked to common calendar. | P6/P8 | P6-06,P8-01 | round-trip export | refs and privacy preserved. |
| CUS-01 | شخصی‌سازی | accent/font/size/density/opacity/dock sizing. | P7 | P7-01 | settings persistence tests | settings effective and persistent. |
| CUS-02 | شخصی‌سازی | templates/profiles personal/work/trading. | P7 | P7-02 | profile isolation tests | switch does not mutate user data. |
| CUS-03 | شخصی‌سازی | live preview and scoped reset. | P7 | P7-03 | state rollback | cancel restores exact prior state. |
| A11Y-01 | دسترس‌پذیری | keyboard/focus/contrast/screen reader/reduced motion. | P7 | P7-04 | manual Windows accessibility | all actions operable and labelled. |
| RPT-01 | گزارش | daily/weekly/monthly cross-module review. | P7 | P7-05 | aggregate tests | drill down to source records. |
| BKP-01 | پشتیبان | scheduled backup/retention/health/restore drill. | P8 | P8-03 | failure injection | backup verified; source preserved. |
| SEC-04 | امنیت | optional at-rest encryption with safe key recovery. | P8 | P8-05 | key management tests | lost key semantics explicit. |
| PERF-01 | عملکرد | only active surface re-renders; profile before optimize. | P8 | P8-06 | benchmark before/after | measured evidence; no regression. |
| REL-01 | انتشار | installer upgrade/repair/rollback and data preservation. | P8 | P8-07 | Windows VM matrix | rollback and preserve data. |
| REL-02 | انتشار | final Windows QA, signed status, manifest/checksum. | P8 | P8-08 | Actions + real Windows screenshots/logs | all gates and hashes verified. |

## قواعد خواندن ماتریس

- هر شناسه باید تا زمان Release وضعیت نهایی داشته باشد: تعریف‌نشده، طراحی‌شده، در حال توسعه، پیاده‌سازی‌شده، تست خودکار، تأیید Windows، پذیرفته‌شده یا خارج از محدوده با تصمیم صریح.
- یک نیازمندی ممکن است چند پرامپت داشته باشد، اما هر پرامپت فقط یک مسئولیت داشته باشد.
- اگر requirement از scope حذف شود، حذف آن نیاز به تصمیم محصول‌مالک و ثبت reason دارد؛ حذف بی‌صدا ممنوع.
