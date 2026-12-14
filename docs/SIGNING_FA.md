# امضای Authenticode — تقویم شاوین ۴.۰

این بسته **امضا نشده** است. برای انتشار عمومی، حداقل فایل‌های زیر باید امضا شوند:

- `ShavinCalendar.exe`
- `ShavinCalendar.dll`
- `ShavinCalendar.Core.dll`
- `ShavinCalendar-4.0.0-preview.1-Setup.exe`
- `Uninstall.exe` (پس از ساخت توسط NSIS)

---

## ۱. پیش‌نیاز

- گواهی Code Signing معتبر (EV یا OV) از CA.
- `signtool.exe` از Windows SDK.
- Timestamp URL معتبر (مثلاً `http://timestamp.digicert.com`).

گواهی را در Current User\Personal یا با PFX و رمز نگه دارید. رمز را در مخزن قرار ندهید.

---

## ۲. امضای EXE و DLL

```powershell
$cert = Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert |
        Where-Object { $_.Subject -like "*Shavin*" } |
        Select-Object -First 1

$files = @(
  "artifacts\publish\win-x64\ShavinCalendar.exe",
  "artifacts\publish\win-x64\ShavinCalendar.dll",
  "artifacts\publish\win-x64\ShavinCalendar.Core.dll"
)

foreach ($file in $files) {
  signtool sign /fd SHA256 /sha1 $cert.Thumbprint /tr http://timestamp.digicert.com /td SHA256 $file
  signtool verify /pa /all $file
}
```

## ۳. ساخت و امضای Setup

NSIS می‌تواند در پایان build امضا کند:

```nsi
!finalize 'signtool sign /fd SHA256 /sha1 <THUMBPRINT> /tr http://timestamp.digicert.com /td SHA256 "%1"'
```

یا پس از build:

```powershell
signtool sign /fd SHA256 /sha1 $cert.Thumbprint /tr http://timestamp.digicert.com /td SHA256 `
  artifacts\installer\ShavinCalendar-4.0.0-preview.1-Setup.exe
signtool verify /pa /all artifacts\installer\ShavinCalendar-4.0.0-preview.1-Setup.exe
```

## ۴. امضای Uninstall.exe

`Uninstall.exe` در زمان نصب ساخته می‌شود. برای امضای آن:

1. `WriteUninstaller` را به یک فایل موقت تغییر دهید.
2. فایل را امضا کنید.
3. آن را در بسته قرار دهید.

یا از `!finalize` برای امضای Setup و از یک اسکریپت post-install برای امضای Uninstall استفاده کنید. برای عرضه تجاری، روش اول توصیه می‌شود.

## ۵. بررسی

```powershell
Get-AuthenticodeSignature .\Setup\ShavinCalendar-4.0.0-preview.1-Setup.exe | Format-List
```

انتظار: `Status = Valid`، `SignerCertificate` معتبر، timestamp موجود.

## ۶. نکات

- بدون Timestamp، امضا پس از انقضای گواهی معتبر نخواهد بود.
- SmartScreen reputation با امضای EV و دانلود پایدار بهتر می‌شود، اما تضمینی نیست.
- گواهی را در CI به‌صورت Secret نگه دارید و در لاگ چاپ نکنید.
- SHA-256 بسته را پس از امضا دوباره محاسبه و منتشر کنید.
