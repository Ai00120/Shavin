# وضعیت ساخت و انتشار — Shavin Calendar 4.0

## وضعیت فعلی

| مورد | مقدار |
|---|---|
| نسخه | `4.0.0-preview.1` |
| وضعیت | `developer-preview-unsigned` |
| محیط ساخت | Linux x86_64 |
| خروجی Windows | cross-compiled `win-x64` |
| اجرای WPF/WebView2 | **انجام نشده** |
| اجرای Setup/Uninstall | **انجام نشده** |
| Authenticode | **انجام نشده** |
| Windows CI | workflow موجود؛ در این محیط اجرا نشده |

## چه چیزی ساخته شد

- `Setup/ShavinCalendar-4.0.0-preview.1-Setup.exe` — NSIS، per-user، self-contained app.
- `Portable/ShavinCalendar-Portable-win-x64.zip` — self-contained portable.
- `Source/` — کامل.
- `Tests/`، `LICENSES/`، `docs/` و `handoff/`.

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
8. اجرای Windows CI و ثبت artifact/log.

## نکته صداقت

این بسته **سورس + خروجی cross-build ویندوز** است، نه یک release تأییدشده روی Windows. فایل Setup یک PE واقعی است، اما بدون اجرای Windows نمی‌توان آن را «نصب‌شده و تست‌شده» نامید.
