# تست‌ها و شواهد

## اجرا

```bash
bash scripts/test-all.sh
```

این فرمان تست‌های واحد JavaScript، تست‌های .NET Core، آزمون رابط Chromium و آزمون پل Native↔Web با Mock را اجرا می‌کند.

## محتوا

- `fixtures/jalali-golden.json` — fixture مستقل نوروز و تاریخ‌های شاخص جلالی.
- گزارش کامل: `../docs/TEST_REPORT_FA.md`
- لاگ‌های خام: `../docs/evidence/`
- اسکرین‌شات‌ها: `../docs/screenshots/`

## محدودیت

تست‌های واقعی WPF/WebView2/Setup روی Windows در محیط ساخت Linux اجرا نشده‌اند. `../docs/WINDOWS_VALIDATION_CHECKLIST_FA.md` مرجع تأیید ویندوز است.
