# SHV-17 — مسیر امن امضای Authenticode: طراحی و شاهد

این سند جدا می‌کند چه چیزی در این مخزن **خودکار و اجراشده** است و چه چیزی
**اجرا نشده** و فقط با گواهی واقعی روی Windows معنا پیدا می‌کند.

## ۱. مسئله

مخزن هیچ گواهی Code Signing ندارد و وضعیت انتشار `developer-preview-unsigned`
است. هدف SHV-17 این بود که مسیر امضا **آماده و امن** باشد بدون اینکه گواهی جعل
شود یا وضعیت واقعی بیلد بهتر از آنچه هست نشان داده شود.

## ۲. طراحی

```text
release-windows.yml
  job validate  → nightly-validation (بدون هیچ Secret)
  job package   → environment: release-signing
                  secrets: AUTHENTICODE_PFX_BASE64, AUTHENTICODE_PFX_PASSWORD
                  publish → makensis → Invoke-AuthenticodeSigning.ps1
                  → make_portable.py → make_manifest.py
                  → release-gate.mjs --strict → upload
```

| لایه | مسئولیت | محل |
|---|---|---|
| سیاست و تصمیم | فهرست فایل‌های واجب‌الامضا، برنامه‌ی امضا/رد، اعتبارسنجی رکورد، وضعیت دروازه | `js/core/signing.js` (pure) |
| امضا و تأیید | import گواهی از Secret، `signtool sign`/`verify`، نوشتن رکورد | `scripts/windows/Invoke-AuthenticodeSigning.ps1` |
| مشتق‌شدن وضعیت | `signed`، بلوک `signature` و پسوند `-unsigned` | `scripts/release_signing.py` → `make_manifest.py`، `make_portable.py` |
| دروازه‌ی انتشار | `signing` از رکورد + بازتاب وضعیت در گزارش | `scripts/release-gate.mjs`، `js/core/release-gate.js` |

## ۳. قواعد امنیتی پیاده‌شده

- هیچ گواهی، رمز، کلید خصوصی یا PFX در مخزن نیست؛ Secretها فقط محیط
  `release-signing` را می‌بینند و هیچ workflow دیگری `secrets.` نمی‌خواند
  (`tests-js/windows-validation-docs.test.js`).
- PFX پس از import بلافاصله حذف می‌شود؛ امضا با `/sha1 <thumbprint>` انجام
  می‌شود، پس رمز هیچ‌وقت آرگومان `signtool` نیست. گواهی importشده در `finally`
  از store حذف می‌شود.
- رکورد تأیید فقط `subject`/`issuer`/`thumbprintSha256`/`notAfter` و زمان
  timestamp را نگه می‌دارد؛ هیچ مقدار Secretی در آن نیست.
- `release-gate.mjs` هر مسیر رکورد را دوباره hash می‌کند؛ رکورد قدیمی یا مربوط به
  بایت‌های دیگر `fail` است، نه `pass`.
- بیلد بدون گواهی: `planSigning` → `skip`، دروازه `not-run` (رکورد
  `certificateConfigured: false` با `status: "unsigned"` هم `not-run` است، نه
  `fail`)، برچسب `developer-preview-unsigned`؛ هیچ شکستی برای preview ساخته
  نمی‌شود.
- بیلد با `--require-signing`/`SHV_REQUIRE_SIGNING=1`/`Signing required: yes`:
  نبودِ گواهی، Secret ناقص، گواهی منقضی یا تأیید ناموفق → `--strict` شکست
  می‌خورد.

## ۴. شاهد خودکار در این checkout (اجرا شد)

| بررسی | نتیجه |
|---|---|
| `node --test tests-js/signing.test.js` | ۲۸ تست، همه pass |
| `node --test tests-js/release-gate.test.js` | ۲۷ تست، همه pass |
| `node --test tests-js/windows-validation-docs.test.js` | ۱۱ تست، همه pass |
| `npm run check` | ۱۵۵ فایل، pass |
| `npm run test:browser:all` | ۷۰ سوئیت، ۷۰ pass، ۰ fail (۱۴ دقیقه) |
| `dotnet test src/ShavinCalendar.Core.Tests/...` | ۶۶۷ تست، ۰ fail (روی Linux با `DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1`) |
| `bash scripts/test-all.sh` | «All automated suites passed» (js 1336 pass / 2 skip `makensis`، .NET 667 pass، همه‌ی سوئیت‌های مرورگر pass) |
| `node scripts/release-gate.mjs --no-write` | `developer-preview-unsigned`، `signing` = `not-run`، همه‌ی consistency‌ها pass |
| `node scripts/release-gate.mjs --strict --require-signing` | exit 1 با پیام «signing is required» (fail-closed) |
| `python3 scripts/release_signing.py --print` | `{"present": false, "verified": false, "status": "developer-preview-unsigned"}` |

## ۵. اجرا نشده (NOT RUN)

- اجرای واقعی `signtool sign`/`verify` با گواهی واقعی روی Windows.
- `Import-PfxCertificate` روی runner ویندوز و رفتار store.
- SmartScreen reputation، اعتبارسنجی گواهی توسط CA و امضای `Uninstall.exe`
  (که NSIS هنگام نصب می‌سازد).
- امضای Setup در job واقعی `release-windows` (تا وقتی مالک مخزن Secretها را
  تنظیم نکند، مراحل با رکورد «unsigned» اجرا می‌شوند).

هیچ‌کدام از این موارد در PR ادعا نشده‌اند؛ افزودن مرحله امضا وضعیت انتشار را
`stable` نمی‌کند.
