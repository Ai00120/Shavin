# مدل تهدید و ممیزی سطح حمله (P8-04 / SEC-01…03، DAT-01، DAT-09، HOL-01)

این سند مدل تهدید جاری Shavin Calendar 4.0.0-preview.1 را ثبت می‌کند: دارایی‌ها، مرزهای اعتماد،
نقاط ورود، کنترل‌های موجود، شواهد تست و ریسک‌های باقی‌مانده. مبنا: شاخه‌ی `main` در
Commit `d193fb2` (پس از P8-03). هیچ ادعای اجرای Windows در این سند وجود ندارد؛ بخش ۹ وضعیت
واقعی را می‌گوید.

---

## ۱. دارایی‌ها

| دارایی | محل | حساسیت |
|---|---|---|
| رویداد، وظیفه، یادداشت، صندوق ورودی، تمرکز، طرح معامله | `%LOCALAPPDATA%\ShavinCalendar\ShavinCalendar.data.json` | شخصی |
| کپی پیوست‌ها | `%LOCALAPPDATA%\ShavinCalendar\attachments\att_<32hex><ext>` | شخصی |
| پشتیبان‌ها + sidecar هش + کپی پیوست‌ها | `%LOCALAPPDATA%\ShavinCalendar\Backups` | شخصی |
| لاگ عملیاتی | `%LOCALAPPDATA%\ShavinCalendar\ShavinCalendar.log` | عملیاتی، بدون محتوا |
| cache مرورگر | `%LOCALAPPDATA%\ShavinCalendar\WebView2` | قابل بازسازی |
| کلید/اعتبارنامه | ندارد (برنامه اعتبارنامه ذخیره نمی‌کند؛ گذرواژه‌ی اختیاری کانتینر پشتیبان P8-05 فقط در حافظه می‌ماند) | — |

دارایی‌هایی که باید محافظت شوند: محرمانگی محتوای شخصی، یکپارچگی سند (نبود بازنویسی خاموش)،
و نبود خروج شبکه‌ای (ADR-004).

## ۲. مرزهای اعتماد

```
                 (غیرقابل اعتماد)                    (قابل اعتماد نسبی)
  فایل .ics ─┐                                ┌─ سند JSON روی دیسک
  فایل JSON ─┼─► UI (WebView2, https://shavin.local) ─► bridge allowlist ─► Host (WPF)
  پیوست     ─┘         │                                   │                    │
  dataset   ───────────┘                                   │                    ├─► attachments\
  تعطیلات                                                   │                    ├─► Backups\
                                                            │                    └─► log
  صفحه/فریم/منبع خارجی ──(باید مسدود شود)──► WebView2 ◄──── CSP + WebResourceRequested
```

- مرز ۱ (Web ↔ Host): پیام فقط از origin محلی و فقط با اکشن allow-list.
- مرز ۲ (Host ↔ فایل‌سیستم): هر مسیر از سیاست میزبان ساخته می‌شود، نه از ورودی.
- مرز ۳ (UI ↔ شبکه): هیچ درخواست خارج از `https://shavin.local` مجاز نیست.
- مرز ۴ (Import ↔ سند زنده): ورود داده یک تراکنش است؛ شکست، سند زنده را تغییر نمی‌دهد.

## ۳. نقاط ورود و رفتار واقعی

| # | نقطه ورود | نمونه‌ی مخرب | کنترل فعلی | شاهد |
|---|---|---|---|---|
| ۱ | پیام bridge | origin دیگر، اکشن ناشناخته، payload بزرگ | `IsTrustedWebSource(e.Source)` + `BridgeMessageValidator` (protocol/action allow-list/۱۲MB/depth 32) | `ValidationAndLoggingTests`, `privacy-audit.test.js` |
| ۲ | ناوبری WebView2 | `https://evil.example` یا `file://` | `NavigationStarting` لغو می‌کند؛ `NewWindowRequested` مسدود | `privacy-audit.test.js` (static) |
| ۳ | منبع صفحه | fetch تصویر/اسکریپت/فونت خارجی | CSP (`default-src 'self'`, `connect-src 'self'`, `worker-src 'none'`, `media-src 'none'`) + `WebResourceRequested` با ۴۰۳ | `privacy-audit.test.js` |
| ۴ | Permission / Download | دوربین، میکروفون، دانلود خودکار | `PermissionRequested = Deny`، `DownloadStarting.Cancel` | `privacy-audit.test.js` (static) |
| ۵ | JSON ورودی | `events: "nope"`، سند خراب، سند بزرگ | `assertImportableShape` + سقف ۲۰MB خام/۵MB canonical + `validateData` | `privacy-audit.test.js`, `size-limits.test.js` |
| ۶ | ICS ورودی | `SUMMARY:<script>`، تزریق خط `ATTENDEE` | پارسر متنی + `escapeText`؛ مقدار به‌عنوان متن می‌ماند | `ics.test.js`, `privacy-audit.test.js` |
| ۷ | پیوست | `..\..\evil`، `.exe`، `.html`/`.svg`، فایل بزرگ | `AttachmentPolicy` (id pattern + containment + blocklist + ۲۵MB) و `AttachmentStore` (کپی temp→move، بدون overwrite) | `AttachmentStoreTests`, `attachments.test.js` |
| ۸ | باز کردن پیوست | اجرای محتوای فعال با shell | `IsBlockedExtension(path)` پیش از `Process.Start` | `privacy-audit.test.js` (static) |
| ۹ | متن کاربر در DOM | `<img onerror=…>` در عنوان | فقط `textContent`/`createTextNode`؛ هیچ `innerHTML`/`eval` | `privacy-audit.test.js` |
| ۱۰ | لاگ | عنوان/یادداشت/شرح در خط لاگ | محتوا هرگز به لاگر داده نمی‌شود؛ `reason` به کد محدود نرمال می‌شود؛ `LogSanitizer` مسیر پروفایل و newline را پاک می‌کند | `ValidationAndLoggingTests`, `privacy-audit.test.js` |
| ۱۱ | dataset تعطیلات | ادعای «رسمی» بدون مجوز | `licenseStatus` + `integrity` + برچسب `partial`/`unofficial` | `holidays.test.js`, `privacy-audit.test.js` |
| ۱۲ | پشتیبان/بازیابی | نام با traversal، سند جدیدتر از schema | `PrepareRestoreAsync` (نام، هش، shape، سقف schema، safety backup) | `BackupServiceTests` |

## ۴. کنترل‌های SEC-01 (Bridge)

- origin: `e.Source` (سند فرستنده) بررسی می‌شود؛ `WebView.CoreWebView2.Source` فقط fallback است.
- action: فقط `BridgeMessageValidator.AllowedActions`؛ اکشن ناشناخته با خطا رد می‌شود.
- اندازه: `MaxMessageBytes` = دو برابر سقف export + ۱MB؛ عمق JSON ۳۲.
- handshake: `handshakeId` فقط `[A-Za-z0-9_-]{1,64}`؛ در غیر این صورت `null`.

## ۵. کنترل‌های SEC-02 (متن و لاگ)

- رندر: `js/ui/dom.js` فقط `textContent`، `createTextNode` و `setAttribute` دارد؛ هیچ
  `innerHTML`/`outerHTML`/`insertAdjacentHTML`/`document.write`/`eval`/`new Function` در UI نیست.
- CSP: `script-src 'self'` بدون inline و بدون `unsafe-eval`؛ `style-src 'self'` بدون
  `unsafe-inline` (استایل‌ها فقط از stylesheet و CSSOM می‌آیند).
- لاگ: فقط کد، شمارنده، بولین و مسیر خود برنامه. `reason` ذخیره به `change|migration`
  نرمال می‌شود. `LogWriter` هر خط را با `LogSanitizer` پاک می‌کند (مسیر پروفایل، newline، سقف ۸۰۰).
- گزارش تشخیص: صریحاً `Calendar content: NOT INCLUDED` و فقط لاگ sanitize‌شده.

## ۶. کنترل‌های SEC-03 (WebView2)

- `SetVirtualHostNameToFolderMapping(..., DenyCors)`.
- `NavigationStarting`: فقط `https://shavin.local`.
- `NewWindowRequested`: `Handled = true`؛ `PermissionRequested`: `Deny`؛ `DownloadStarting`: `Cancel`.
- `AddWebResourceRequestedFilter("*", All)` + `WebResourceRequested`: هر درخواست
  `http|https|ws|wss|ftp|file` به میزبان دیگر با ۴۰۳ لغو می‌شود. `data:`/`blob:` دست‌نخورده می‌ماند
  تا asset بسته‌بندی‌شده و دانلود blob محلی کار کند.
- DevTools، context menu پیش‌فرض، script dialog، autofill و password autosave خاموش.

## ۷. کنترل‌های DAT-01 / DAT-09 / HOL-01

- DAT-01: تنها `fetch` برنامه، dataset تعبیه‌شده‌ی تعطیلات با مسیر نسبی است؛ هیچ telemetry،
  sync، cloud LLM یا analytics وجود ندارد. `privacy-audit.test.js` هر `fetch`/`XHR`/`WebSocket`/
  `sendBeacon`/`EventSource`/Worker را در کل درخت UI اسکن می‌کند.
- DAT-09: سند فقط فراداده نگه می‌دارد؛ نام فایل در مخزن ساخته می‌شود؛ کپی temp→move؛ هیچ
  متد حذف/جابه‌جایی عمومی؛ پیوست گم‌شده/تغییرکرده گزارش می‌شود. فهرست blocklist شامل محتوای
  فعال (`html`, `htm`, `xhtml`, `svg`, `mht`, `mhtml`, `swf`, `chm`, `hlp`)، Office ماکرو‌دار
  (`docm`, `xlsm`, `pptm`) و بسته/دیسک (`msix`, `appx`, `iso`, `vhd`, `vhdx`) است و در Host و JS
  یکسان نگه داشته می‌شود.
- SEC-04: رمزگذاری at-rest **اختیاری و پیش‌فرض خاموش** است و فقط پشتیبان را پوشش
  می‌دهد (`BackupEncryptionService`، ADR-015). کلید از گذرواژه با PBKDF2-HMAC-SHA256
  (۶۰۰٬۰۰۰ تکرار، salt تازه) مشتق و با AES-256-GCM رمز می‌شود؛ هیچ کلید، salt مشترک،
  escrow یا کد بازیابی ذخیره نمی‌شود و گذرواژه در سند، sidecar، لاگ و پیام پل نیست.
  گم شدن گذرواژه فقط کانتینرها را از دست می‌دهد چون پشتیبان plaintext مسیر بازیابی
  رسمی است. خروجی plaintext فقط با تأیید جداگانه و مقصدی بیرون پوشه‌ی داده ممکن است.
  DPAPI رد شده است چون رمز را به یک کاربر/ماشین Windows گره می‌زند.
- HOL-01: هر dataset `country`، `region`، `category` (کلید `official`/`religious`/`observances`)،
  `sourceUrl`، `license`، `licenseStatus`، `version`، `retrievedAt`، `effectiveYears` و
  `integrity.sha256` دارد. dataset با مجوز تأییدنشده `partial`/`unofficial` می‌ماند.

## ۸. شواهد تست

| تست | چه چیزی را ثابت می‌کند |
|---|---|
| `tests-js/privacy-audit.test.js` | نبود کانال شبکه، CSP، نبود sink ناامن DOM، origin/اکشن، guardهای WebView2، نبود محتوای کاربر در لاگ، رد JSON/ICS/پیوست مخرب، provenance تعطیلات |
| `tests-js/attachments.test.js` | blocklist فعال، traversal، سقف‌ها، بدون path در ارجاع |
| `tests-js/size-limits.test.js` | سقف‌های بایت canonical |
| `tests-js/ics.test.js`, `ics-roundtrip.test.js` | متن ICS و round-trip |
| `tests-js/bridge-contract.test.js`, `bridge-handshake.test.js` | allow-list اکشن و قرارداد handshake |
| Core `ValidationAndLoggingTests` | نرمال‌سازی reason، sanitize لاگ، شکل سند |
| Core `AttachmentStoreTests` | مسیر امن، refusal محتوای فعال، کپی بدون overwrite |
| Core `BackupServiceTests` | بازیابی امن و safety backup |
| Core `BackupEncryptionTests` | پیش‌فرض خاموش، تأیید اجباری، چرخش کلید، گذرواژه‌ی اشتباه، فایل خراب، قابل‌حمل بودن، گم شدن گذرواژه و خروجی plaintext |

اجرای دستی اسکن: `node --test tests-js/privacy-audit.test.js`.

## ۹. وضعیت Windows

تست‌های policy واقعی WebView2 (navigation/download/permission/egress) روی Windows اجرا نشده‌اند.
این سند فقط قرارداد کد و اسکن static را ثبت می‌کند؛ Chromium در Linux معادل WebView2 نیست.

**Windows tested: NO** — نیازمند اجرای دستی روی Windows 10/11 با WebView2 Evergreen و ثبت
لاگ/اسکرین‌شات از سناریوهای: ناوبری خارجی، درخواست منبع خارجی، دانلود، permission، باز کردن
پیوست مجاز و پیوست مسدود.

## ۱۰. ریسک‌های باقی‌مانده

| ریسک | شدت | وضعیت |
|---|---|---|
| R-15: مجوز dataset تعطیلات ایران تأیید نشده (`licenseStatus: unconfirmed`) | بالا | کاهش‌یافته با برچسب `partial`/`unofficial` و نمایش منبع/مجوز؛ تصمیم حقوقی باز است |
| داده در حالت سکوت رمزنگاری نشده (بدون DPAPI/BitLocker اجباری) | متوسط | خارج از این وظیفه؛ به امنیت پروفایل ویندوز وابسته است |
| باز کردن پیوست مجاز (PDF/Office) با برنامه پیش‌فرض | متوسط | فایل در مخزن مدیریت‌شده و hash‌شده است؛ اجرای sandbox مرورگر/Office مسئولیت آن برنامه است |
| نبود Authenticode برای نصب‌کننده | متوسط | خارج از این وظیفه (انتشار) |
| کش WebView2 محتوای رندرشده را در LocalAppData نگه می‌دارد | پایین | همان مرز پروفایل کاربر؛ قابل پاک‌سازی |
| CSP متا نمی‌تواند `frame-ancestors` اعمال کند | پایین | صفحه در WebView2 بدون iframe رندر می‌شود؛ `frame-src 'none'` و `DenyCors` فعال است |
| بسته‌شدن به WebView2 Runtime مایکروسافت | پایین | Evergreen؛ به‌روزرسانی امنیتی از Edge Update |
| محتوای فایل پیوست از نظر نوع واقعی بررسی نمی‌شود (فقط پسوند) | پایین | فقط پسوند دروازه است؛ فایل در مخزن کپی می‌شود و اجرا نمی‌شود تا کاربر باز کند |

## ۱۱. تناقض‌های سندی که اصلاح شد

- `docs/ARCHITECTURE_FA.md` نسخه‌ی قدیمی CSP را نقل می‌کرد (بدون `style-src`/`img-src`/`font-src`/
  `media-src`/`worker-src`/`manifest-src`/`form-action`/`base-uri`). اکنون همان رشته‌ی
  `index.html` است.
- `docs/ATTACHMENTS_FA.md` فقط «نوع‌های اجرایی/اسکریپتی» را نام می‌برد؛ فهرست گسترده‌ی
  محتوای فعال در همان سند به‌روزرسانی شد.
