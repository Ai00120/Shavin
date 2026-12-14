$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$install = Join-Path $env:LOCALAPPDATA 'Programs\ShavinCalendar'
$dataDir = Join-Path $env:LOCALAPPDATA 'ShavinCalendar'
$startup = [Environment]::GetFolderPath('Startup')
$installLog = Join-Path $dataDir 'Install.log'
function Write-InstallLog([string]$Message) {
  try {
    New-Item -ItemType Directory -Force -Path $dataDir | Out-Null
    Add-Content -LiteralPath $installLog -Value ("[{0:O}] {1}" -f (Get-Date), $Message)
  } catch {}
}
Write-InstallLog 'Installer started.'
Write-Host 'Shavin Calendar 3.0 - installation' -ForegroundColor Cyan

$dotnet = Get-Command dotnet -ErrorAction SilentlyContinue
$sdk8 = $false
if ($dotnet) { $sdk8 = [bool]((& dotnet --list-sdks 2>$null) | Where-Object { $_ -match '^8\.' }) }
if (-not $dotnet -or -not $sdk8) {
  $winget = Get-Command winget -ErrorAction SilentlyContinue
  if (-not $winget) { throw '.NET 8 SDK is missing and winget is unavailable. Install .NET 8 SDK, then run this installer again.' }
  Write-Host 'Installing .NET 8 SDK...' -ForegroundColor Yellow
  winget install --id Microsoft.DotNet.SDK.8 --exact --silent --accept-package-agreements --accept-source-agreements
  $dotnet = Get-Command dotnet -ErrorAction SilentlyContinue
  if (-not $dotnet) { throw '.NET SDK was installed or updated. Close this window, reopen the installer, and run it again.' }
  $sdk8 = [bool]((& dotnet --list-sdks 2>$null) | Where-Object { $_ -match '^8\.' })
  if (-not $sdk8) { throw '.NET 8 SDK is not available in this session. Reopen this installer after the SDK installation.' }
}

# Ensure the Evergreen WebView2 Runtime is present.
$wvInstalled = $false
$runtimeRoots = @(
  (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\EdgeWebView\Application'),
  (Join-Path $env:ProgramFiles 'Microsoft\EdgeWebView\Application'),
  (Join-Path $env:LOCALAPPDATA 'Microsoft\EdgeWebView\Application')
)
foreach ($runtimeRoot in $runtimeRoots) {
  if (Test-Path $runtimeRoot) {
    $runtimeExe = Get-ChildItem $runtimeRoot -Filter 'msedgewebview2.exe' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($runtimeExe) { $wvInstalled = $true; break }
  }
}
if (-not $wvInstalled) {
  Write-Host 'Installing Microsoft Edge WebView2 Evergreen Runtime...' -ForegroundColor Yellow
  $bootstrapper = Join-Path $env:TEMP 'MicrosoftEdgeWebview2Setup.exe'
  Invoke-WebRequest 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' -OutFile $bootstrapper
  Start-Process $bootstrapper -ArgumentList '/silent','/install' -Wait
}


New-Item -ItemType Directory -Force -Path $install,$dataDir | Out-Null
# Migrate existing JSON without overwriting newer user data.
$oldData = Join-Path $root 'ShavinCalendar.data.json'
$newData = Join-Path $dataDir 'ShavinCalendar.data.json'
if ((Test-Path $oldData) -and -not (Test-Path $newData)) { Copy-Item $oldData $newData }
# Also migrate from a prior app folder if it is next to this installer.
$oldBak = Join-Path $root 'ShavinCalendar.data.json.bak'
if ((Test-Path $oldBak) -and -not (Test-Path ($newData + '.bak'))) { Copy-Item $oldBak ($newData + '.bak') }
if (-not (Test-Path $newData) -and -not (Test-Path ($newData + '.bak'))) {
  try {
    Add-Type -AssemblyName System.Windows.Forms
    $picker = New-Object System.Windows.Forms.OpenFileDialog
    $picker.Title = 'Select your previous ShavinCalendar.data.json (Cancel to start fresh)'
    $picker.Filter = 'Shavin Calendar data|ShavinCalendar.data.json|JSON files|*.json|All files|*.*'
    $picker.Multiselect = $false
    if ($picker.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
      Copy-Item $picker.FileName $newData
      Write-Host 'Previous calendar data imported.' -ForegroundColor Green
    }
  } catch { Write-Warning "Data import dialog was unavailable: $($_.Exception.Message)" }
}

Write-Host 'Building and publishing the Windows application...' -ForegroundColor Yellow
Write-Host 'Target: .NET 8 / Windows 10 build 17763 or newer (required by WebView2 Composition Control).' -ForegroundColor DarkGray
& dotnet publish (Join-Path $root 'ShavinCalendar.csproj') -c Release -r win-x64 --self-contained true -p:PublishSingleFile=false -p:WindowsPackageType=None -o (Join-Path $root 'publish')
if ($LASTEXITCODE -ne 0) { throw 'dotnet publish failed. Check NuGet/network access and the build output.' }
Get-ChildItem $install -Force -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force
Copy-Item (Join-Path $root 'publish\*') $install -Recurse -Force

$exe = Join-Path $install 'ShavinCalendar.exe'
if (-not (Test-Path $exe)) { throw 'Published executable was not found.' }
$lnkPath = Join-Path $startup 'Shavin Calendar.lnk'
$ws = New-Object -ComObject WScript.Shell
$lnk = $ws.CreateShortcut($lnkPath)
$lnk.TargetPath = $exe
$lnk.WorkingDirectory = $install
$lnk.Description = 'Shavin Calendar 3.0 - Floating calendar'
$lnk.WindowStyle = 7
$lnk.Save()
Write-InstallLog "Installed to: $install"
Write-Host "Installed to: $install" -ForegroundColor Green
Write-Host "Startup entry: $lnkPath" -ForegroundColor Green
try {
  $proc = Start-Process -FilePath $exe -WorkingDirectory $install -PassThru
  Start-Sleep -Seconds 3
  if ($proc.HasExited) {
    Write-InstallLog "Application exited immediately. ExitCode=$($proc.ExitCode)"
    Write-Warning "Application exited during startup. See $dataDir\\ShavinCalendar.log and Install.log."
  } else {
    Write-InstallLog "Application process started. PID=$($proc.Id)"
    Write-Host "Shavin Calendar process started (PID $($proc.Id))." -ForegroundColor Green
  }
} catch {
  Write-InstallLog "Application launch failed: $($_.Exception)"
  throw
}
