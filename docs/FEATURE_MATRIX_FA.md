# ماتریس ویژگی‌ها — Shavin Calendar 4.12.0-preview.1

این ماتریس بر اساس **سورس و آزمون‌های واقعی موجود** است، نه ادعای انتشار Stable. وضعیت ویندوز در انتهای سند آمده است.

## ۱. تقویم و نماها

| ویژگی | وضعیت | شاهد / محدودیت |
|---|---|---|
| نمای ماه، هفته، روز، سال، فهرست | پیاده‌شده | سوئیت‌های Chromium؛ اسکرین‌شات‌ها در `docs/screenshots/` |
| ناوبری، Today، date picker، ماه/سال سریع | پیاده‌شده | آزمون UI |
| اولین روز هفته، شماره هفته، آخر هفته، فرمت/ارقام/چگالی | پیاده‌شده | تنظیمات و `calendar-system.js` |
| روز انتخاب‌شده/today/تعطیل/رویداد/وظیفه/یادداشت | پیاده‌شده | کلاس‌ها و `aria-label`؛ اتکای صرف به رنگ نیست |
| تاریخ‌های ماه مجاور و رویداد چندروزه | پیاده‌شده | `monthGrid` و `buildOccurrenceIndex` |
| واکنش‌گرایی، DPI، کیبورد | جزئی | کیبورد پیاده‌شده؛ DPI/چندمانیتور روی Windows آزمون نشده |

## ۲. تقویم‌ها

| ویژگی | وضعیت | شاهد / محدودیت |
|---|---|---|
| جلالی | پیاده‌شده و تست‌شده | `jalali.test.js`؛ مقایسه ICU ۱۹۰۰–۲۱۰۰ |
| میلادی | پیاده‌شده و تست‌شده | تست‌های civil |
| هجری Umm al-Qura | پیاده‌شده؛ مشروط | وابسته به `Intl`؛ fixtureهای Ramadan/Eid |
| هجری جدولی | پیاده‌شده و تست‌شده | round-trip ۲۰۰ سال |
| انتخاب تقویم اصلی/فرعی | پیاده‌شده | تنظیمات |
| نمایش روش/منبع هجری | پیاده‌شده | metadata و تنظیمات |
| کبیسه هجری | اصلاح‌شده | `isHijriLeapYear` |

## ۳. رویداد، تکرار و وظیفه

| ویژگی | وضعیت | شاهد / محدودیت |
|---|---|---|
| CRUD رویداد، duplicate/delete | پیاده‌شده | UI و مدل |
| تمام‌روز/زمان‌دار/چندروزه | پیاده‌شده | مدل و نماها |
| مکان، توضیح، URL، دسته، رنگ، اولویت، وضعیت | پیاده‌شده | مدل |
| حضورکنندگان | فقط ذخیره/نمایش محدود | UI کامل مدیریت حضور ندارد |
| تکرار روزانه/هفتگی/ماهانه/سالانه، interval، weekdays، nth weekday | پیاده‌شده | `recurrence.js` و تست‌ها |
| COUNT/UNTIL | پیاده‌شده | تست‌ها |
| استثنا: این رخداد/این و بعد/کل مجموعه | پیاده‌شده | UI و `exdates`/`overrides` |
| DST در تکرار | پیاده‌شده در سطح wall-clock | تست‌های timezone |
| جست‌وجو/فیلتر تاریخ/عنوان/دسته/اولویت/وضعیت | پیاده‌شده | UI search |
| وظیفه با due date/time، priority، category، reminder | پیاده‌شده | مدل/UI |
| چرخه‌ی عمر وظیفه: `status` با transition مجاز، `completedAt` سازگار، تخمین، قدم بعدی، لینک رویداد/یادداشت | پیاده‌شده | `model.js`، فهرست روز، فرم ویرایش؛ تست `task-lifecycle`؛ `docs/TASK_LIFECYCLE_FA.md` |
| یادآور چندگانه | مدل تا ۸ مورد | UI فقط یک reminder در فرم دارد؛ بقیه بدون تغییر حفظ می‌شوند |

## ۴. یادآور و اعلان

| ویژگی | وضعیت | محدودیت |
|---|---|---|
| یادآور رویداد و وظیفه | پیاده‌شده | حداکثر ۸ مورد در مدل؛ فرم یک مورد |
| اعلان Tray/balloon | پیاده‌شده | Windows native toast/Action Center نیست |
| کلیک اعلان → باز کردن روز | پیاده‌شده | از طریق `notificationClicked` |
| Snooze/Dismiss/Open event action | **پیاده‌نشده** | نیازمند Windows toast/action handler |
| ادامه یادآور بعد از بستن برنامه/ورود مجدد | **جزئی** | فقط با Startup و اجرای برنامه؛ زمان‌بند OS ندارد |
| Sleep/Resume و overdue | جزئی | بررسی ۶۰ ثانیه‌ای هنگام اجرا |
| تشخیص مسدود بودن اعلان | جزئی | خطای permission نمایش داده می‌شود؛ Focus Assist تشخیص داده نمی‌شود |

## ۵. زمان و iCalendar

| ویژگی | وضعیت | محدودیت |
|---|---|---|
| IANA timezone، DST gap/overlap | پیاده‌شده و تست‌شده | ۶ منطقه representative |
| all-day date-only | پیاده‌شده | تست‌ها |
| VTIMEZONE export | پیاده‌شده | تولید transition |
| VTIMEZONE import | **جزئی** | TZIDهای IANA؛ تعریف سفارشی parse نمی‌شود |
| RRULE/RDATE/EXDATE/RECURRENCE-ID | پیاده‌شده | زیرمجموعه RFC 5545 |
| VALARM | پیاده‌شده | DISPLAY |
| UTF-8/فارسی/folding/escaping | پیاده‌شده | تست‌ها |
| import preview + strategy + destination | پیاده‌شده | backup قبل از merge |
| گزارش نهایی import | Toast خلاصه | گزارش تفصیلی modal ندارد |

## ۶. UI/UX و دسترس‌پذیری

| ویژگی | وضعیت | محدودیت |
|---|---|---|
| فارسی پیش‌فرض، RTL، انگلیسی LTR | پیاده‌شده | آزمون UI |
| تم تاریک/روشن/کنتراست بالا | پیاده‌شده | Screenshot |
| فونت Vazirmatn با OFL | پیاده‌شده | مجوز در LICENSES |
| Tooltip/aria-label برای دکمه‌ها | پیاده‌شده | audit کامل screen-reader نشده |
| Focus visible، keyboard | پیاده‌شده | آزمون خودکار محدود |
| reduced motion | پیاده‌شده | CSS class |
| 100/125/150/200% DPI | **آزمون نشده** | نیازمند Windows |
| Acrylic واقعی/fallback | پیاده‌شده best-effort | `WindowEffects`؛ روی Windows تأیید نشده |

## ۷. Dock/Popup/Full

| ویژگی | وضعیت | محدودیت |
|---|---|---|
| سه حالت Dock/Popup/Full | پیاده‌شده | WPF host |
| Popup anchored to Dock | اصلاح‌شده | جهت بالا/پایین و clamp |
| ذخیره موقعیت Dock | اصلاح‌شده | registry HKCU |
| تغییر مانیتور/taskbar | اصلاح‌شده | `SystemEvents.DisplaySettingsChanged`؛ Windows تأیید نشده |
| Drag واقعی | پیاده‌شده | `DragMove` |
| outside-click dismissal | پیاده‌شده | `Deactivated` + overlay state |
| Tray/single instance/startup | پیاده‌شده | WPF/WinForms |
| بدون Desktop shortcut | اصلاح‌شده | Installer دیگر نمی‌سازد |
| تیره‌شدن Dock در حالت بی‌استفاده (SHV-11) | پیاده‌شده (Chromium) | `tests-js/dock-idle-dim.test.js` + سوئیت Chromium؛ تیره‌شدن واقعی WPF/WebView2 روی Windows تأیید نشده |

## ۸. داده، امنیت و بسته

| ویژگی | وضعیت | محدودیت |
|---|---|---|
| ذخیره اتمیک/backup/restore/quarantine | پیاده‌شده و تست‌شده | تست‌های .NET Core (کل Core در CI: ۴۲۱/۴۲۱، ۲۰۲۶-۱۲-۲۳) |
| تأیید SHA-256 پشتیبان | اصلاح‌شده | تست byte-identical |
| مهاجرت v2→v3 | پیاده‌شده و تست‌شده | JS tests |
| سقف ۵MB | پیاده‌شده | bridge 6MB |
| Log sanitization | پیاده‌شده و تست‌شده | بدون محتوای تقویم |
| CSP/allowlist/origin | پیاده‌شده | host-bridge test |
| Installer per-user/WebView2/Start Menu/Startup/uninstall | ساخته‌شده + تراکنشی (P8-07) | اجرا نشده Windows |
| Repair/Rollback خودکار | پیاده‌شده (P8-07) | اجرای Windows انجام نشده |
| Authenticode | **انجام نشده** | بدون certificate |
| Windows CI build | workflow سبز روی `windows-latest` | Runtime ویندوز اجرا نشده؛ فقط build و تست خودکار |
| Portable ZIP | ساخته‌شده | اجرا نشده Windows |

## ۹. جمع‌بندی

**آماده برای Preview:** بله، به‌عنوان `developer-preview-unsigned`.
**گزارش میدانی:** کاربر نصب و اجرای موفق روی Windows را گزارش کرده؛ اما رفتار Dock/Hover، خوانایی ساعت، عمق تنظیمات، شخصی‌سازی و سرعت را ناکافی می‌داند. جزئیات: `AI_AUDIT_AND_IMPROVEMENT_BRIEF_FA.md`.
**آماده Stable/Commercial:** خیر. Gates باقی‌مانده: اجرای واقعی Windows، تأیید Windows برای نصب/ارتقا/repair/rollback، DPI/چندمانیتور، Snooze/OS reminder، code signing.
