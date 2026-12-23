# راهنمای بسته سبک انتقال به AI — Shavin Calendar 4.0

این بسته برای **ممیزی، بازطراحی UX و بهبود عملکرد** است، نه برای نصب روی Windows. فایل‌های اجرایی حجیم (Setup، Portable، publish و Master) عمداً حذف شده‌اند تا حجم بسته کم بماند. اگر AI برای تست نصب به فایل اجرایی نیاز داشت، لینک جداگانه Setup/Portable را در اختیارش بگذارید.

---

## ۱. اگر فقط یک فایل می‌توانی بدهی

اولویت اول:

```text
docs/AI_AUDIT_AND_IMPROVEMENT_BRIEF_FA.md
```

این سند شامل گزارش میدانی کاربر، شکاف‌های UX، تحلیل کد، نقشه راه، معیارهای پذیرش و پرامپت آماده برای AI بعدی است.

اگر AI فقط دو فایل بگیرد، فایل دوم:

```text
handoff/ShavinCalendar_4.0_AI_Handoff_Package/01_MASTER_PROMPT/MASTER_PROMPT_SHAVIN_CALENDAR_4_0_FA.md
```

---

## ۲. ترتیب مطالعه پیشنهادی

1. `handoff/.../01_MASTER_PROMPT/MASTER_PROMPT_SHAVIN_CALENDAR_4_0_FA.md` — دستور اصلی محصول.
2. `docs/AI_AUDIT_AND_IMPROVEMENT_BRIEF_FA.md` — گزارش میدانی و برنامه بهبود.
3. `docs/FEATURE_MATRIX_FA.md` — وضعیت واقعی قابلیت‌ها.
4. `docs/KNOWN_LIMITATIONS_FA.md` — محدودیت‌های صادقانه.
5. `docs/ARCHITECTURE_FA.md` و `docs/DEVELOPER_GUIDE_FA.md` — معماری و build.
6. `docs/TEST_REPORT_FA.md` — شواهد تست.
7. `docs/WINDOWS_VALIDATION_CHECKLIST_FA.md` — کارهای تأییدنشده ویندوز.
8. سورس، به‌ویژه:
   - `src/ShavinCalendar.App/MainWindow.xaml`
   - `src/ShavinCalendar.App/MainWindow.xaml.cs`
   - `src/ShavinCalendar.App/Web/index.html`
   - `src/ShavinCalendar.App/Web/style.css`
   - `src/ShavinCalendar.App/Web/js/ui/app.js`
   - `src/ShavinCalendar.App/Web/js/ui/settings.js`
   - `src/ShavinCalendar.App/Web/js/ui/bridge.js`
   - `src/ShavinCalendar.App/Web/js/ui/views.js`
   - `src/ShavinCalendar.Core/DataFileStore.cs`

---

## ۳. چه چیزهایی در این بسته هست؟

- سورس کامل `src/` بدون `bin/` و `obj/`
- `tests-js/` شامل تست‌های واحد و مرورگر
- `installer/ShavinCalendar.nsi` (بدون بوت‌استرپ اجرایی WebView2)
- `scripts/` شامل build/release/test
- `.github/workflows/`
- `docs/` شامل مستندات، شواهد تست، اسکرین‌شات‌ها و تاریخچه
- `handoff/` شامل MASTER_PROMPT و اسناد اولیه
- `Tests/`، `LICENSES/`، `VERSION.txt`، `package.json` و `package-lock.json`

## ۴. چه چیزهایی عمداً نیست؟

- `dist/` و فایل‌های Setup/Portable/Master
- `artifacts/` و خروجی publish
- `node_modules/`
- `bin/` و `obj/`
- `.git/`
- بوت‌استرپ اجرایی `MicrosoftEdgeWebView2Setup.exe`
- فایل‌های رمز/کلید/داده کاربر

اگر AI باید نصب واقعی را بررسی کند، فایل `Setup.exe` یا `Portable.zip` را جداگانه بدهید. برای ممیزی کد و UX، همین بسته کافی است.

---

## ۵. اجرای تست‌ها

```bash
npm ci
npx playwright install chromium
bash scripts/test-all.sh
```

پیش‌نیاز تست‌های .NET: .NET SDK 10.

آخرین نتیجه‌ی خودکار (CI run `51396768610`، ۲۰۲۶-۱۲-۲۳، commit `6d757566`):

- JS: ۱۰۳۷ تست (۱۰۳۶ موفق، ۱ اسکیپ، ۰ ناموفق)
- .NET Core: ۴۲۱ / ۴۲۱
- Chromium: ۵۷ / ۵۷ سوئیت، ۰ ناموفق
- Syntax: ۱۳۰ فایل
- Host bridge mock: بخشی از سوئیت‌های Chromium

این اعداد snapshot همان commit هستند و با افزودن تست تغییر می‌کنند؛ CI روی `main` مرجع است. موفقیت آن‌ها اجرای WPF/WebView2 یا نصب‌کننده روی Windows را تأیید نمی‌کند.

---

## ۶. قواعد مهم برای AI بعدی

- **هیچ موفقیت Windows را بدون شاهد اعلام نکن.** کاربر نصب موفق را گزارش کرده، اما لاگ/نسخه/DPI/ویدئو هنوز ضمیمه نشده است.
- **قبل از تغییر، Baseline بگیر.** نسخه فعلی را اجرا و زمان‌گیری کن.
- **داده کاربر را نشکن.** تغییر schema فقط با migration و backup.
- **تاریخچه را حفظ کن.** `docs/history/` و `handoff/` را حذف نکن.
- **حریم خصوصی:** عنوان رویداد، یادداشت و محتوای تقویم نباید به لاگ یا سرور برود.
- **تغییرات کوچک و تست‌دار.** هر تغییر UX باید acceptance criteria داشته باشد.

---

## ۷. شواهد موردنیاز از کاربر Windows

برای کامل شدن ممیزی، این‌ها را از کاربر بگیرید:

```text
%LOCALAPPDATA%\ShavinCalendar\ShavinCalendar.log
%LOCALAPPDATA%\ShavinCalendar\install.log
winver
نسخه WebView2 از رجیستری
مقیاس DPI و تعداد مانیتور
ویدئوی Dock/Popup/Clock
```

---

## ۸. جمع‌بندی

برای AI بعدی، **Master ZIP ۱۳۸ مگابایتی را نفرستید**. سورس + مستندات + شواهد تست (همین بسته سبک) کافی است. فایل‌های اجرایی را فقط زمانی بدهید که AI باید نصب، Uninstall، SmartScreen یا Portable را واقعاً تست کند.
