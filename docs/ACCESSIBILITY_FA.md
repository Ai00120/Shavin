# دسترس‌پذیری و تجربه RTL/LTR — P7-04

این سند نتیجه‌ی ممیزی و اصلاح دسترس‌پذیری رابط وب Shavin است (A11Y-01 و LOC-01). دامنه، سطح‌های واقعی همان نسخه‌ای هستند که در `index.html` و `js/ui/` وجود دارند: Dock، Popup، Full، دیالوگ‌ها، تنظیمات، جست‌وجو، Inbox، Focus، Review، معاملات و بقیه‌ی نماهای P3–P6. هیچ ویژگی، تنظیم یا کلید داده‌ی جدیدی اضافه نشده است؛ `schemaVersion` همچنان ۳ است و هیچ مهاجرتی اجرا نمی‌شود.

## روش ممیزی

- ممیزی خودکار روی هر سطح با `tests-js/browser/accessibility.mjs` اجرا می‌شود: نام قابل‌دسترس (accname)، role، وضعیت تب، شناسه‌ی تکراری و نمونه‌های کنتراست.
- منطق مشترک در `js/core/a11y.js` است و DOM، شبکه، storage یا ساعت ندارد: ترتیب منابع نام، آستانه‌های WCAG (۴٫۵ برای متن معمولی، ۳ برای متن بزرگ و گرافیک) و محاسبه‌ی کنتراست.
- بررسی دستی مسیر فقط‌صفحه‌کلید روی هر سطح انجام شد: Tab/Shift+Tab، Enter/Space، Escape، Arrow در tablist و بازگشت focus به opener.
- خروجی خام اسکن و اسکرین‌شات‌ها در `evidence/screenshots/accessibility-*.png` هستند و نسخه‌ی قابل‌مشاهده در PR زیر `docs/screenshots/P7-04-accessibility-*.png` قرار دارد.

## یافته‌ها و اصلاح الگو

| دسته | علت مشترک | اصلاح |
|---|---|---|
| کنترل بدون نام | کنترل‌های ساخته‌شده با `div`/`span` و `onclick`، یا دکمه‌ی آیکونی که فقط `title` داشت | الگوی `formRow` در `dom.js`؛ برچسب واقعی برای input/select/textarea، گروه نام‌دار برای بلوک‌های ترکیبی، `aria-label` برای دکمه‌های آیکونی |
| ترتیب و تله‌ی focus | دیالوگ focus را نمی‌گرفت و Tab به تقویم پشت آن می‌رسید | `openModal` نام دیالوگ را از heading می‌گیرد، focus را داخل کارت می‌برد، Tab/Shift+Tab را می‌بندد و focus را به opener برمی‌گرداند |
| Escape دوباره | Escape در دیالوگ، سطح Popup/Full پشت آن را هم می‌بست | هندلر سراسری هنگام باز بودن دیالوگ خارج می‌شود؛ فقط بالاترین دیالوگ پاسخ می‌دهد |
| تب‌های بدون semantics | `.tab` فقط کلاس فعال داشت | `role="tab"`، `aria-selected`، `aria-controls`، یک Tab stop و Arrow/Home/End با جهت RTL/LTR |
| نام فارسی در UI انگلیسی | متن ثابت `index.html` فارسی بود و با تغییر locale عوض نمی‌شد | `syncStaticLabels()` همان کنترل‌ها را از i18n هر دو زبان نام‌گذاری می‌کند |
| کنتراست کم | `--faint` تیره/روشن و رنگ‌های وضعیت در تم روشن و high-contrast کف را رد می‌کردند | توکن‌های `--faint`، `--gold`، `--red`، `--green`، `--purple`، `--orange` و `--on-green` در هر سه تم؛ focus ring از accent توکن استفاده می‌کند |
| معنا فقط با رنگ | آخر هفته، تعطیلی و وضعیت‌ها فقط رنگ داشتند | خط‌چین زیر آخر هفته، نشان `◆` برای تعطیلی، و نام روز شامل تعطیلی/تعداد رویداد/کار/یادداشت |
| reduced motion | فقط transition/animation صفر می‌شد و transform hover باقی می‌ماند | `prefers-reduced-motion` و کلاس ذخیره‌شده هر دو transform hover را هم خنثی می‌کنند |
| RTL/LTR و متن مختلط | جداکننده‌ی نام‌ها همیشه «،» فارسی بود | جداکننده بر اساس locale (`،` برای فارسی، `,` برای انگلیسی) و `dir="ltr"` برای ساعت/منطقه در نوار جلسه |

## نام و semantics

- هر `input`/`select`/`textarea` یک `label` واقعی با `for` دارد؛ اگر کنترل از قبل `id` داشته باشد همان استفاده می‌شود.
- بلوک‌های ترکیبی (فهرست یادآور، پیوست‌ها، انتخاب روزهای هفته) `role="group"` و `aria-labelledby` دارند.
- دکمه‌های آیکونی (`×`, `✎`, `⧉`, پاک‌کردن و…) `aria-label` دارند؛ `title` تنها منبع نام نیست.
- روزهای تقویم نام کامل دارند: تاریخ، روز هفته، امروز/انتخاب‌شده، آخر هفته، تعطیلی و شمارش رویداد/کار/یادداشت.
- دیالوگ با `role="dialog"`، `aria-modal="true"` و `aria-labelledby` به heading خودش معرفی می‌شود.
- tablist یک Tab stop است؛ ArrowLeft در RTL به تب بعدی و ArrowRight به تب قبلی می‌رود و در LTR برعکس.
- دیالوگ تنظیمات یک tablist عمودی برای بخش‌ها دارد (`role="tablist"` +
  `role="tabpanel"`، `aria-selected`، roving tabindex، Arrow/Home/End)؛ زیر
  ۷۲۰px همان فهرست یک `<select>` می‌شود و focus اولیه روی همان نوار است، پس یک
  Tab به اولین کنترل بخش می‌رسد. `#settingsSearch` برچسب و راهنمای خود را دارد و
  Escape فقط فیلد را پاک می‌کند، نه دیالوگ را.

## focus و صفحه‌کلید

- `:focus-visible` یک حلقه‌ی ۳ پیکسلی با `var(--accent)` می‌کشد؛ در `forced-colors` از `Highlight` سیستم استفاده می‌شود.
- دیالوگ focus را روی کارت می‌گذارد (کارت `tabindex="-1"` دارد)، Tab را داخل نگه می‌دارد و در بستن به opener برمی‌گردد. اگر opener حذف شده باشد focus به `body` برنمی‌گردد تا صفحه اسکرول/رویداد pointer مصنوعی ایجاد نکند.
- مسیرهای اصلی فقط با صفحه‌کلید: باز کردن Popup/Full، انتخاب روز، ساخت رویداد، ذخیره، باز کردن تنظیمات/جست‌وجو/تاریخ، جابه‌جایی تب‌ها و بستن با Escape.
- نوار نما **دو توقف** دارد (ADR-019): پنج تب اصلی یک Tab stop با Arrow/Home/End و `aria-selected`، و دکمه‌ی دوقلوی `#viewMore` توقف دوم که نام و آیکن نمای فعال را می‌خواند و `aria-current` را روی نمای پشتیبان می‌گذارد. منوی بازشده یک ستون است (Arrow/Home/End بدون آینه‌شدن در RTL)، `Escape` و `Tab` می‌بندند و focus به همان دکمه برمی‌گردد؛ کلیک بیرون هم می‌بندد. صفحه‌ی جست‌وجو تب ندارد و Escape در آن به نمای پیشین برمی‌گردد، نه اینکه صفحه را ببندد.
- Tab در دیالوگ به عناصر پنهان نمی‌رسد؛ `focusableIn` فقط عناصر دارای layout و خارج از `.hidden` را برمی‌گرداند.
- حلقه‌ی انتخاب روز و تب یک `outline` درون‌سو است و حلقه‌ی focus یک
  `box-shadow`؛ بنابراین وقتی یک سرصفحه‌ی انتخاب‌شده با صفحه‌کلید focus می‌گیرد،
  هر دو حلقه هم‌زمان دیده می‌شوند و focus حلقه‌ی انتخاب را پاک نمی‌کند (SHV-10).
  در `forced-colors` حلقه‌ی focus سیستمی (۳px `Highlight`) روی انتخاب می‌آید و
  حلقه‌ی انتخاب هم سیستمی و درون‌سو می‌ماند.

## کنتراست

`tests-js/a11y.test.js` توکن‌های واقعی `style.css` را می‌خواند و برای هر سه تم بررسی می‌کند:

- متن/پس‌زمینه، متن/glass، متن/glass-strong، muted و faint روی هر دو سطح شیشه‌ای ≥ ۴٫۵:۱
- accent، red و gold روی glass-strong ≥ ۴٫۵:۱
- حلقه‌ی focus ≥ ۳:۱
- `green`/`on-green` روی سطح سبز ≥ ۴٫۵:۱

تم `high-contrast` همه‌ی توکن‌های مشترک را صریح اعلام می‌کند تا هیچ رنگ تم تیره به‌طور ناخواسته به آن نشت نکند.

## RTL/LTR و حفظ داده

- تغییر locale فقط `dir`، `lang`، رشته‌ها و نام‌های قابل‌دسترس را عوض می‌کند؛ هیچ رویداد/کار/یادداشت/Inbox/معامله بازنویسی نمی‌شود.
- تست مرورگر قبل و بعد از تغییر locale، JSON همان مجموعه‌ها را مقایسه می‌کند و برابری را assert می‌کند.
- عنوان لاتین در نمای روز RTL خوانا می‌ماند و ساعت/منطقه‌ی جلسه با `dir="ltr"` جدا می‌شوند.
- در بزرگ‌نمایی (text size = large) هدر Full، status bar، tablist و modal-card نباید overflow افقی داشته باشند؛ تست مقدار `scrollWidth - clientWidth` را ≤ ۲ پیکسل نگه می‌دارد.

## reduced motion

- `@media (prefers-reduced-motion: reduce)` و `body.reduced-motion` هر دو transition/animation را صفر و `scroll-behavior` را `auto` می‌کنند و transform hover را خنثی می‌کنند.
- کلید `reducedMotion` یک preference موجود است و در تست هم حالت OS و هم حالت ذخیره‌شده بررسی می‌شود.

## تست

```bash
npm test
npm run check
node --test tests-js/a11y.test.js
python3 -m http.server 8099 --bind 127.0.0.1 --directory src/ShavinCalendar.App/Web &
node tests-js/browser/accessibility.mjs
```

`npm test` همه‌ی تست‌های واحد از جمله `tests-js/a11y.test.js` را اجرا می‌کند. `accessibility.mjs` روی Chromium اجرا می‌شود و معادل تست Windows نیست.

## محدودیت‌ها و وضعیت Windows

- NVDA/Narrator، high contrast واقعی ویندوز و رفتار WebView2 روی Windows در این محیط (Linux) اجرا نشدند؛ وضعیت «Windows tested: NO» است.
- اسکن خودکار نام/role/کنتراست را پوشش می‌دهد، اما کیفیت اعلام صفحه‌خوان و ترتیب خواندن در NVDA/Narrator فقط با تست دستی روی Windows تأیید می‌شود.
- محدوده‌ی این کار فقط الگوهای مشترک، DOM semantics و localization بود؛ منطق نماها، مدل داده و schema تغییر نکرده‌اند.
