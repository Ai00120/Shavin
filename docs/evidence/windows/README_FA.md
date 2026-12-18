# بسته شواهد ویندوز — Shavin Calendar 4.0

این پوشه محل ثبت شواهد اجرای واقعی روی Windows است. `scripts/release-gate.mjs`
هر فایل `*.json` این پوشه (به‌جز `TEMPLATE.json`) را به‌عنوان یک یا چند رکورد
شاهد می‌خواند. رکوردی که فیلدی از آن خالی باشد یا فایل شاهدش در مخزن نباشد
**معتبر نیست** و هیچ دروازه‌ای را پاس نمی‌کند.

## وضعیت فعلی

**NOT RUN** — هیچ رکورد شواهد ویندوزی در این مخزن وجود ندارد. اجرای WPF/WebView2،
DPI/چندمانیتوره، یادآورها، دسترس‌پذیری، backup/restore، عملکرد و نصب‌کننده روی
Windows واقعی انجام نشده است. بنابراین وضعیت انتشار `developer-preview-unsigned`
است و Stable مسدود می‌ماند (`docs/RELEASE_QA_GATES_FA.md`).

## قالب رکورد

یک فایل JSON با یک شیء یا آرایه‌ای از اشیاء. فیلدهای اجباری:

| فیلد | نمونه | توضیح |
|---|---|---|
| `os` | `Windows 11 Pro 24H2` | باید با `Windows 10` یا `Windows 11` شروع شود |
| `build` | `26100.2314` | خروجی `winver` |
| `architecture` | `x64` | فقط `x64` پذیرفته می‌شود |
| `webView2` | `141.0.3537.57` | نسخه Evergreen Runtime |
| `dpiScales` | `[100, 125, 150, 200]` | مقیاس‌های آزمون‌شده |
| `scenario` | `runtime` | یکی از `runtime`, `dpi`, `multi-monitor`, `reminders`, `installer`, `accessibility`, `backup-restore`, `performance` |
| `result` | `pass` | `pass` یا `fail` |
| `evidence` | `docs/evidence/windows/2026-12-18-runtime.png` | مسیر فایل شاهد (اسکرین‌شات/لاگ/ویدیو) که باید در مخزن موجود باشد |
| `testedAt` | `2026-12-18T09:00:00Z` | زمان اجرا |
| `commit` | `a561818` | commitی که آزمون روی آن انجام شده |

ساختار کامل در `TEMPLATE.json` آمده است. کپی آن بدون پر کردن مقادیر واقعی
معتبر نیست (مقادیر نمونه عمداً نامعتبرند).

## قاعده پذیرش

- هر سناریو باید برای **همه‌ی نسخه‌های Windows ادعاشده** (پیش‌فرض: Windows 10 و
  Windows 11) یک رکورد `pass` داشته باشد؛ یک نسخه کافی نیست.
- یک رکورد `fail` همان سناریو را رد می‌کند، حتی اگر رکورد `pass` هم وجود داشته باشد.
- شاهد باید واقعی باشد. CI، Chromium، mock یا cross-build شاهد Windows نیستند.
- `installer` یعنی چرخه‌ی نصب/ارتقا/repair/rollback/حذف با
  `installer/tests/Invoke-InstallerScenarios.ps1`.

## اجرا

```bash
node scripts/release-gate.mjs
```

گزارش ماشین‌خوان در `docs/evidence/release-gate.json` نوشته می‌شود (تولیدی و
gitignore شده؛ در CI به‌عنوان artifact بارگذاری می‌شود).
