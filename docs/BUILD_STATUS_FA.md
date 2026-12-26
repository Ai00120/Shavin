# وضعیت ساخت و انتشار — Shavin Calendar 4.12

## وضعیت فعلی

| مورد | مقدار |
|---|---|
| نسخه | `4.12.0-preview.1` |
| وضعیت | `developer-preview-unsigned` |
| وضعیت نسخه 4.12 | فقط فراداده و شماره نسخه تغییر کرده؛ بسته اجرایی جدید ساخته نشده است |
| خروجی Windows نسخه 4.12 | **هنوز ساخته نشده** |
| اجرای WPF/WebView2 | **انجام نشده** |
| اجرای Setup/Uninstall | **انجام نشده** |
| Authenticode | **انجام نشده** |
| Windows CI | GitHub Actions؛ build/تست خودکار روی `windows-latest` و Chromium روی `ubuntu-24.04` (run `51610324962` روی head `4bee065`، PR #75؛ nightly با dispatch: run `51608188714`، کامپایل NSIS 3.13)؛ Runtime ویندوز اجرا نشده |
| مرز شواهد | ماتریس `BUILD-VERIFIED` … `AUTHENTICODE-VERIFIED` در `WINDOWS_VALIDATION_CHECKLIST_FA.md` بخش ۰-الف؛ اجرای واقعی همچنان `NOT RUN` |

## وضعیت بسته‌های 4.12

- Setup نسخه 4.12: **ساخته نشده**.
- Portable نسخه 4.12: **ساخته نشده**.
- خروجی‌ها و شواهد نسخه 4.0 مربوط به build قبلی‌اند و به نسخه 4.12 تعمیم داده نمی‌شوند.
- سورس و فراداده نسخه 4.12 در این شاخه به‌روزرسانی شده‌اند.

## چه چیزی تأیید نشده

- اجرای واقعی `ShavinCalendar.exe` روی Windows.
- رندر WebView2، شفافیت، Acrylic، DPI، چندمانیتور، Tray، Startup.
- نصب تازه/ارتقا/حذف/بازیابی روی Windows.
- اجرای WebView2 bootstrapper و رفتار بدون Runtime.
- SmartScreen و امضای دیجیتال.

## Gateهای لازم برای Stable

1. اجرای `WINDOWS_VALIDATION_CHECKLIST_FA.md` روی Windows 10/11 x64.
2. تأیید نصب/ارتقا/حذف و حفظ داده.
3. تأیید DPI 100/125/150/200% و چندمانیتور.
4. تأیید WebView2 Runtime و fallback.
5. تأیید داده migration با فایل واقعی v2.
6. تأیید iCalendar با fixtureهای خارجی.
7. امضای Authenticode با certificate واقعی.
8. تأیید Runtime و نصب‌کننده روی Windows؛ jobهای build/تست خودکار CI سبز هستند (run `51396768610`) اما WPF/WebView2 و Setup را اجرا نمی‌کنند.

## دروازه‌های ماشین‌خوان (P8-08)

وضعیت بالا دیگر فقط متن نیست: `docs/RELEASE_QA_GATES_FA.md` ماتریس ده دروازه را
نگه می‌دارد و `node scripts/release-gate.mjs` آن را از شواهد واقعی محاسبه می‌کند.

- `node scripts/release-gate.mjs` → گزارش انسانی + `docs/evidence/release-gate.json`
- `node scripts/release-gate.mjs --strict` → چک بسته‌بندی (artifact گم‌شده یا hash ناهمخوان = خروج ۱)
- شواهد ویندوز در `docs/evidence/windows/` ثبت می‌شود؛ اکنون **NOT RUN** است.

برچسب `VERSION.txt` و `docs/RELEASE_MANIFEST.json` با نتیجه‌ی دروازه‌ها مقایسه می‌شود،
پس وضعیت انتشار را نمی‌توان دستی بالاتر از شواهد نوشت.

## نکته صداقت

این بسته **سورس + خروجی cross-build ویندوز** است، نه یک release تأییدشده روی Windows. فایل Setup یک PE واقعی است، اما بدون اجرای Windows نمی‌توان آن را «نصب‌شده و تست‌شده» نامید.
