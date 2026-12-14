# قالب استاندارد پرامپت اجرایی Shavin

این قالب برای هر prompt ID تکمیل می‌شود. یک پرامپت = یک مسئولیت کوچک. متن داخل براکت‌ها با داده همان prompt جایگزین شود.

```text
نقش: مهندس ارشد مسئول اجرای دقیق یک task محدود در Shavin Calendar.

شناسه: [P?-??]
عنوان: [یک وظیفه مشخص]

مبنای مخزن:
- Repository: Ai00120/Shavin
- Branch/HEAD: ابتدا مقدار واقعی را ثبت کن.
- پیش از تغییر: git status --short، git diff --stat، نسخه ابزار و baseline test را ثبت کن.
- patchهای گزارش‌شده قبلی را با سورس واقعی تطبیق بده؛ دوباره‌نویسی کورکورانه ممنوع.

هدف واحد:
[یک نتیجه فنی قابل مشاهده؛ فقط همین کار]

پیش‌نیازهای تأییدشده:
[Prompt IDs / contracts / schema]

محدوده مجاز:
[فایل‌ها یا ماژول‌های محتمل؛ قبل از تغییر از سورس تأیید کن]

محدوده ممنوع:
- هیچ قابلیت خارج از این task اضافه نکن.
- هیچ UI/رفتار/داده قبلی را بدون تست regression تغییر نده.
- بازنویسی گسترده، framework migration یا schema change انجام نده، مگر در همین task صریحاً مجاز شده باشد.
- docs/history/ و handoff/ را مطلقاً دست نزن.
- Commit، Push، merge یا تغییر branch نکن.

روش اجرا:
1. root cause را با کد و تست بازتولید کن.
2. کوچک‌ترین تغییر سازگار را اعمال کن.
3. داده واقعی را آزمایش نکن مگر با copy fixture و backup verified.
4. خطاها باید explicit باشند؛ no silent data loss.
5. اگر نیاز به schema/architecture change خارج از scope دیدی، متوقف شو و گزارش بده.

معیار پذیرش:
[قابل اندازه‌گیری، observable و fail/pass]

تست‌های الزامی:
- تست‌های مستقیم این task؛
- JS unit / .NET unit / Browser integration / Host bridge مطابق اثر تغییر؛
- npm run check؛
- bash scripts/test-all.sh یا معادل دقیق؛
- Windows WPF/WebView2 test هرگاه native behavior درگیر است.

گزارش نهایی اجباری:
- before/after HEAD و git status؛
- فایل‌های تغییرکرده؛
- root cause و راه‌حل؛
- test commands + دقیق pass/fail + محیط اجرا؛
- داده قبل/بعد و backup/hash در صورت تغییر داده؛
- Windows tested / not tested؛
- محدودیت‌ها و ریسک‌های باقی‌مانده؛
- تأیید عدم Commit/Push.

پس از گزارش این task متوقف شو و منتظر تأیید کاربر بمان. task بعدی را شروع نکن.
```

## معیار توقف فوری

در هر یک از این حالت‌ها قبل از ادامه کدنویسی توقف کن:

- داده موجود/Backup احتمال overwrite یا corruption دارد؛
- schema migration لازم است اما در scope/تأیید نیست؛
- test baseline تغییر کرده یا test شکست غیرقابل توضیح دارد؛
- scope برای سختی ≤5/10 زیادی بزرگ است؛
- API یا library جدید نیازمند network/telemetry یا مجوز نامعلوم است؛
- ادعای Windows behavior بدون امکان اجرای Windows مطرح است.
