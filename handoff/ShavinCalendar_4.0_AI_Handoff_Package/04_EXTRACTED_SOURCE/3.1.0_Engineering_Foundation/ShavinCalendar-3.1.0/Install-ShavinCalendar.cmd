@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Install-ShavinCalendar.ps1"
if errorlevel 1 (
  echo.
  echo Shavin Calendar installation did not complete.
  pause
  exit /b 1
)
echo.
echo Installation finished. Verify the floating Dock is visible.
pause
