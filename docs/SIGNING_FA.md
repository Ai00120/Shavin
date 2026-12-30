# امضای Authenticode — تقویم شاوین

این سند دو چیز جدا را توضیح می‌دهد: **وضعیت واقعی امروز** (بسته امضا نشده است) و
**مسیر امن امضا در انتشار** که کد آماده کرده اما تا وقتی مالک مخزن گواهی را
تنظیم نکند اجرا نمی‌شود (SHV-17، R-18).

## ۰. وضعیت شاهد امضا

| شناسه | بررسی | روش | محیط | محل شاهد | نتیجه |
|---|---|---|---|---|---|
| `AUTHENTICODE-VERIFIED` | امضای EXE/DLL/Setup و Timestamp | `signtool verify /pa /all` | Windows + گواهی Code Signing | `artifacts/signing/signature-verification.json` و خروجی `signtool` | NOT RUN — هیچ رکورد تأییدشده‌ای در این checkout نیست |

قواعد ثابت:

- هیچ گواهی، رمز PFX یا کلید خصوصی در مخزن نیست و هرگز نباید اضافه شود.
  `docs/`، `artifacts/`، `dist/` و هیچ فایل git نباید PFX یا رمز داشته باشد.
- وضعیت انتشار این مخزن `developer-preview-unsigned` است. افزودن مرحله امضا به
  workflow، وضعیت را stable نمی‌کند؛ برچسب فقط از رکورد تأیید واقعی می‌آید.
- `SHA256SUMS.txt` و `RELEASE_MANIFEST.json` پس از امضا و از همان فایل‌های
  امضاشده ساخته می‌شوند؛ اگر امضا انجام شود، hash منتشرشده hash بایت‌های
  امضاشده است.
- `signtool verify` موفق بدون Timestamp کافی نیست؛ رکورد باید برای امضا
  `status: "valid"` و برای timestamp هم `status: "valid"` داشته باشد.
- وجود گواهی در CI به‌تنهایی شاهد امضا نیست: کد با «گواهی نامعتبر»، «منقضی» و
  «امضا نشده» مثل شکست برخورد می‌کند، نه مثل موفقیت.

---

## ۱. Secrets و محیط امن (سمت مالک مخزن)

مرحله امضا فقط در job `package` از `.github/workflows/release-windows.yml` اجرا
می‌شود و آن job در محیط محافظت‌شده `release-signing` کار می‌کند. هیچ workflow
دیگری — نه `pr-validation.yml` و نه `nightly-validation.yml` — هیچ Secretی
نمی‌خواند، پس fork و PR هرگز به گواهی دسترسی ندارند.

دو Secret لازم است (نام‌ها در `js/core/signing.js` هم ثابت شده‌اند):

| نام Secret | مقدار | محل |
|---|---|---|
| `AUTHENTICODE_PFX_BASE64` | کل فایل PFX، Base64 تک‌خطی | Environment secret روی `release-signing` |
| `AUTHENTICODE_PFX_PASSWORD` | رمز همان PFX | Environment secret روی `release-signing` |

مراحل سمت مالک (یک بار؛ در مخزن چیزی ثبت نمی‌شود):

1. گواهی Code Signing معتبر (EV یا OV) از CA بگیرید.
2. PFX را با رمز قوی بسازید و آن را **بیرون** از مخزن نگه دارید.
3. مقدار Base64 را بسازید:
   `[Convert]::ToBase64String([IO.File]::ReadAllBytes('C:\secure\shavin.pfx'))`
4. در GitHub → Settings → Environments محیط `release-signing` را بسازید و
   Protection rule بگذارید (Required reviewers و Allowed branches/tags). اگر این
   محیط وجود نداشته باشد GitHub آن را بدون محافظت می‌سازد؛ ساختن دستی آن بخشی از
   راه‌اندازی است.
5. همان دو Secret را روی همان محیط ذخیره کنید (نه Repository secret، نه داخل
   فایل workflow).
6. اختیاری/برای stable: متغیر مخزن `SHV_REQUIRE_SIGNING=1` را بگذارید یا
   `workflow_dispatch` را با `require_signing` اجرا کنید. در این حالت نبودِ
   گواهی، گواهی ناقص، گواهی منقضی و تأیید ناموفق، job را **fail** می‌کند.
7. `VERSION.txt` را هم‌زمان به‌روز کنید: `Authenticode signed: yes` و — اگر
   انتشار واقعاً stable است — `Status: stable` و `Signing required: yes`.

> رمز PFX فقط به `Import-PfxCertificate` داده می‌شود و هیچ‌وقت آرگومان یک
> فرایند فرزند (`signtool`) نیست. هیچ
> `Write-Host`/`Out-File`/preference/`localStorage`/sidecar آن را نمی‌نویسد. PFX
> رمزگشایی‌شده فقط در `$env:RUNNER_TEMP` با نام تصادفی، برای چند میلی‌ثانیه،
> وجود دارد و بلافاصله پس از import حذف می‌شود؛ خودِ امضا با انتخاب گواهی از
> store توسط Thumbprint انجام می‌شود (`/sha1`). گواهی importشده در `finally` از
> store حذف می‌شود.

---

## ۲. سیاست محصول: چه چیزی باید امضا شود

فهرست در `REQUIRED_SIGNED_ARTIFACTS` (`js/core/signing.js`) و در
`scripts/windows/Invoke-AuthenticodeSigning.ps1` است و تست‌ها هم‌خوانی آن‌ها را
نگه می‌دارند:

| نقش (`role`) | فایل | محل |
|---|---|---|
| `app` | `ShavinCalendar.exe` | `artifacts/publish/win-x64` |
| `app-assembly` | `ShavinCalendar.dll` | `artifacts/publish/win-x64` |
| `core-assembly` | `ShavinCalendar.Core.dll` | `artifacts/publish/win-x64` |
| `setup` | `ShavinCalendar-<version>-Setup.exe` | `artifacts/installer` |

- `ShavinCalendar-Portable-win-x64.zip` و `Master.zip` بسته‌بندی همین فایل‌ها
  هستند و transitively پوشش داده می‌شوند؛ خودشان امضا نمی‌شوند.
- `Uninstall.exe` را NSIS هنگام نصب می‌سازد؛ امضای آن در این نسخه انجام
  **نمی‌شود** و به‌عنوان شکاف مستند باقی می‌ماند.
- Timestamp سرور: `http://timestamp.digicert.com` (RFC 3161) با
  `/tr ... /td SHA256` و digest امضا `SHA256` (`/fd SHA256`).

---

## ۳. ترتیب اجرا در workflow بسته‌بندی

`.github/workflows/release-windows.yml` → job `package`:

```text
validate (nightly-validation) → publish → makensis → Sign and verify
  → make_portable.py → make_manifest.py → release-gate.mjs --strict → upload
```

دلایل ترتیب:

1. امضا **بعد از** اعتبارسنجی کامل اجرا می‌شود، تا باینری امضانشده‌ای که تست
   نشده امضا نشود.
2. امضا **قبل از** checksum و manifest است تا hashها بایت‌های امضاشده را توصیف
   کنند. Portable ZIP هم پس از امضا ساخته می‌شود تا فایل‌های داخلش امضاشده
   باشند.
3. هیچ مرحله‌ای `continue-on-error` ندارد؛ شکست امضا یا تأیید، job را fail
   می‌کند.

---

## ۴. رکورد تأیید و مشتق‌شدن وضعیت

مرحله امضا یک رکورد JSON در
`artifacts/signing/signature-verification.json` می‌نویسد (format
`shavin-signature-verification`، version `1`):

```json
{
  "format": "shavin-signature-verification",
  "version": 1,
  "certificateConfigured": true,
  "digestAlgorithm": "SHA256",
  "timestampAuthority": "http://timestamp.digicert.com",
  "artifacts": [
    {
      "role": "app",
      "name": "ShavinCalendar.exe",
      "path": "artifacts/publish/win-x64/ShavinCalendar.exe",
      "sha256": "…",
      "status": "valid",
      "digestAlgorithm": "SHA256",
      "signer": { "subject": "CN=…", "issuer": "CN=…", "thumbprintSha256": "…", "notAfter": "…" },
      "timestamp": { "status": "valid", "authority": "http://timestamp.digicert.com", "time": "…" }
    }
  ]
}
```

قواعد خواندن این رکورد:

- `scripts/release-gate.mjs` هر مسیر ثبت‌شده را **دوباره hash می‌کند**. اگر
  digest رکورد با بایت‌های فعلی نخواند، دروازه‌ی `signing` مقدار `fail` می‌گیرد
  (`stale-evidence`)؛ یک رکورد قدیمی نمی‌تواند بیلد جدید را امضاشده معرفی کند.
- `scripts/release_signing.py` — که `make_manifest.py` و `make_portable.py`
  استفاده می‌کنند — همان قاعده را با همان سیاست تکرار می‌کند و یک Node test
  هم‌خوانی دو پیاده‌سازی را روی یک fixture مشترک بررسی می‌کند.
- `signed` در manifest و پسوند `-unsigned` در برچسب از همین نتیجه مشتق می‌شوند؛
  هیچ‌جا رشته‌ی «signed: true» دست‌نویس وجود ندارد.
- دروازه‌ی `signing` در `js/core/release-gate.js` سه حالت دارد: بدون رکورد →
  `not-run` (بسته unsigned می‌ماند و برچسب `developer-preview-unsigned` است)؛
  رکورد ناقص/نامعتبر/کهنه/منقضی → `fail`؛ رکورد کامل برای همه‌ی فایل‌های سیاست
  → `pass`.
- رکوردی که مرحله‌ی Windows **بدون گواهی** می‌نویسد (`certificateConfigured:
  false` و همه‌ی رکوردها `status: "unsigned"`) هم `not-run` است، نه `fail`؛ به
  این ترتیب یک بیلد preview بدون گواهی سالم می‌ماند و همچنان `-unsigned` است. اگر
  رکورد ادعای گواهی کند ولی هیچ امضای معتبری نداشته باشد، دروازه `fail` است.
- `--strict` در حالت «امضا لازم است» (پرچم `--require-signing`، متغیر
  `SHV_REQUIRE_SIGNING=1`، یا `Signing required: yes` در `VERSION.txt`) با
  `fail` یا `not-run` شکست می‌خورد؛ یعنی انتشار stable بدون امضای تأییدشده ممکن
  نیست.

---

## ۵. اجرای دستی روی Windows (بدون CI)

اگر می‌خواهید روی ماشین خودتان امضا کنید:

```powershell
$pfx = 'C:\secure\shavin.pfx'
$files = @(
  'artifacts\publish\win-x64\ShavinCalendar.exe',
  'artifacts\publish\win-x64\ShavinCalendar.dll',
  'artifacts\publish\win-x64\ShavinCalendar.Core.dll',
  'artifacts\installer\ShavinCalendar-4.12.0-preview.1-Setup.exe'
)
foreach ($file in $files) {
  signtool sign /fd SHA256 /f $pfx /tr http://timestamp.digicert.com /td SHA256 $file
  signtool verify /pa /all $file
}
Get-AuthenticodeSignature $files[3] | Format-List
```

انتظار: `Status = Valid`، `SignerCertificate` معتبر و timestamp موجود.

برای استفاده از همان اسکریپت CI روی ماشین خودتان (بدون نوشتن رمز در تاریخچه
shell):

```powershell
$env:AUTHENTICODE_PFX_BASE64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes('C:\secure\shavin.pfx'))
$env:AUTHENTICODE_PFX_PASSWORD = '<رمز>'
pwsh -NoProfile -File scripts/windows/Invoke-AuthenticodeSigning.ps1 -RequireSigning
Remove-Item Env:\AUTHENTICODE_PFX_PASSWORD
```

---

## ۶. نکات و محدودیت‌ها

- بدون Timestamp، امضا پس از انقضای گواهی معتبر نخواهد بود.
- SmartScreen reputation با امضای EV و دانلود پایدار بهتر می‌شود، اما تضمینی
  نیست؛ اعتبار گواهی و reputation سمت CA/Microsoft است و در CI بررسی نمی‌شود.
- اجرای واقعی `signtool` با گواهی واقعی در این مخزن **NOT RUN** است. تست‌های
  خودکار فقط سیاست، خواندن رکورد، مشتق‌شدن وضعیت و fail-closed بودن را می‌سنجند
  و هیچ‌کدام شاهد «امضاشده بودن» بسته‌ی منتشرشده نیستند.
- `BrandingText` نصب‌کننده و متن Portable دیگر ادعای «unsigned» نمی‌کنند؛ وضعیت
  واقعی از `VERSION.txt`، manifest و رکورد تأیید خوانده می‌شود.
