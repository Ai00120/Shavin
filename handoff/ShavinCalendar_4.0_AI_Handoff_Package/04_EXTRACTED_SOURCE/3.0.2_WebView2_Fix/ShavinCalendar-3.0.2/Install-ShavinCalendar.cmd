@echo off
setlocal
cd /d "%~dp0"
title Shavin Calendar 3.0 Installer
powershell.exe -STA -NoProfile -ExecutionPolicy Bypass -File "%~dp0Install-ShavinCalendar.ps1"
if errorlevel 1 (
  echo.
  echo Installation failed. See the error above.
  pause
  exit /b 1
)
echo.
echo Shavin Calendar 3.0 installed successfully.
pause
