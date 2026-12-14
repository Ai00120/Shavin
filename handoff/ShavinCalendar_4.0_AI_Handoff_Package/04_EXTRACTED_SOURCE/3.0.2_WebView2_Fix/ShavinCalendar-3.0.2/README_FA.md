# Shavin Calendar 3.0.2 — اصلاح خطای راه‌اندازی WebView2

## علت خطا
گزارش Event Viewer نشان داد `WebView2CompositionControl` هنگام ساخت پنجره به اسمبلی
`Microsoft.Windows.SDK.NET, Version=10.0.17763.10` نیاز دارد، اما پروژه با
`net8.0-windows` بدون حداقل Target OS نسخه‌بندی‌شده ساخته شده بود.

## اصلاح
- Target Framework به `net8.0-windows10.0.17763.0` تغییر داده شد.
- SupportedOSPlatformVersion نیز روی `10.0.17763.0` تنظیم شد.
- این تنظیم باعث می‌شود SDK مرجع Windows SDK لازم را به گراف وابستگی‌های build اضافه کند.
- نصب‌کننده گزارش `Install.log` را در `%LOCALAPPDATA%\ShavinCalendar` ثبت می‌کند و برنامه را از مسیر نصب‌شده اجرا می‌کند.
- داده‌های موجود کاربر پاک یا بازنویسی نمی‌شوند.

## نصب
1. این بسته را در یک پوشه جدید استخراج کنید.
2. همه نسخه‌های در حال اجرای Shavin Calendar را ببندید.
3. `Install-ShavinCalendar.cmd` را اجرا کنید.
4. در پایان، برنامه باید از مسیر `%LOCALAPPDATA%\Programs\ShavinCalendar` اجرا شود.

## اعتبارسنجی
این بسته بر اساس stack trace واقعی کاربر اصلاح شده است؛ با این حال Build و اجرای نهایی WPF/WebView2 باید در Windows انجام شود.
