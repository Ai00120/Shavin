# مجوزها و اعلان‌های شخص ثالث — Shavin Calendar 4.0

---

## ۰. Estedad

- فایل‌ها: `Web/assets/Estedad-Regular.woff2`، `Medium`، `SemiBold`، `Bold`.
- مجوز: SIL Open Font License 1.1.
- متن کامل: `Web/assets/OFL-Estedad.txt`.
- منبع: https://github.com/aminabedi68/Estedad

## ۱. Vazirmatn

- فایل‌ها: `Web/assets/Vazirmatn-Regular.woff2`، `Medium`، `SemiBold`، `Bold`.
- مجوز: SIL Open Font License 1.1.
- متن کامل: `Web/assets/OFL-Vazirmatn.txt`.
- منبع: https://github.com/rastikerdar/vazirmatn

## ۲. Microsoft Edge WebView2

- برنامه از Evergreen Runtime نصب‌شده در سیستم استفاده می‌کند.
- بوت‌استرپ رسمی Microsoft در `installer/MicrosoftEdgeWebView2Setup.exe` برای نصب Runtime همراه بسته است.
- استفاده تابع شرایط Microsoft است.
- منبع: https://developer.microsoft.com/microsoft-edge/webview2/

## ۳. .NET 10 و WPF

- Runtime self-contained شامل فایل‌های .NET است.
- مجوز: MIT (برای بخش‌های open source) و شرایط Microsoft برای Windows Desktop Runtime.
- منبع: https://dotnet.microsoft.com/

## ۴. WebView2 SDK

- بسته NuGet: `Microsoft.Web.WebView2` نسخه `1.0.4370.26`.
- مجوز: Microsoft.
- فقط در زمان build استفاده می‌شود و DLLهای runtime همراه publish هستند.

## ۵. NSIS

- نصب‌کننده با NSIS 3.x ساخته می‌شود.
- مجوز: zlib/libpng.
- منبع: https://nsis.sourceforge.io/

## ۶. ابزارهای توسعه (در بسته اجرایی نیستند)

| ابزار | کاربرد | مجوز |
|---|---|---|
| Node.js | اجرای تست JS و ابزار build | MIT |
| Playwright | تست رابط در Chromium | Apache-2.0 |
| xUnit | تست Core دات‌نت | Apache-2.0 |
| Microsoft.NET.Test.Sdk | اجرای تست | MIT |

## ۷. داده تعطیلات

- ایران: `https://www.time.ir/` — داده تقویمی تلفیقی؛ جزئیات در `HOLIDAY_DATA_SOURCES_FA.md`.
- مناسبت‌های بین‌المللی: `https://www.un.org/en/observances` — اطلاعات عمومی.
- این داده‌ها بدون ادعای مالکیت انحصاری و با ذکر منبع توزیع می‌شوند. برای استفاده تجاری گسترده، شرایط منبع را بررسی کنید.

## ۸. Chromium (فقط تست)

Chromium نصب‌شده توسط Playwright فقط برای تست در محیط توسعه استفاده می‌شود و در بسته محصول توزیع نمی‌شود.

## ۹. اعلان

اگر صاحب حق نسخه‌ای معتقد است فایلی بدون مجوز مناسب در این بسته قرار گرفته است، با ذکر فایل و مدرک تماس بگیرید تا بررسی و در صورت نیاز حذف/جایگزین شود.
