$ErrorActionPreference='Stop'
$startup=[Environment]::GetFolderPath('Startup')
$link=Join-Path $startup 'Shavin Calendar.lnk'
if(Test-Path $link){Remove-Item $link -Force}
$install=Join-Path $env:LOCALAPPDATA 'Programs\ShavinCalendar'
if(Test-Path $install){Remove-Item $install -Recurse -Force}
Write-Host 'Shavin Calendar has been removed from Windows Startup and its application files were deleted.' -ForegroundColor Green
Write-Host 'Your notes and events were preserved in %LOCALAPPDATA%\ShavinCalendar.' -ForegroundColor Cyan
