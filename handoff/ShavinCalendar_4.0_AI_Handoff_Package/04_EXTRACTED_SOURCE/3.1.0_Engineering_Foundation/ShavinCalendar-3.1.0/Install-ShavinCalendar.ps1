$ErrorActionPreference = 'Stop'
# Developer Preview installer only.
# A public/customer installer must be built in Windows CI and must not require a .NET SDK.

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$programs = Join-Path $env:LOCALAPPDATA 'Programs'
$install = Join-Path $programs 'ShavinCalendar'
$stage = Join-Path $programs 'ShavinCalendar.staging'
$dataDir = Join-Path $env:LOCALAPPDATA 'ShavinCalendar'
$startup = [Environment]::GetFolderPath('Startup')
$installLog = Join-Path $dataDir 'Install.log'

function Write-InstallLog([string]$Message) {
    try {
        New-Item -ItemType Directory -Force -Path $dataDir | Out-Null
        Add-Content -LiteralPath $installLog -Value ("[{0:O}] {1}" -f (Get-Date), $Message)
    } catch {}
}

try {
    New-Item -ItemType Directory -Force -Path $dataDir,$programs | Out-Null
    Write-InstallLog 'Shavin Calendar 3.1.0 Developer Preview installer started.'
    Write-Host 'Shavin Calendar 3.1.0 — Developer Preview' -ForegroundColor Cyan
    Write-Host 'This package is not a signed commercial installer.' -ForegroundColor Yellow

    $running = Get-Process -Name 'ShavinCalendar' -ErrorAction SilentlyContinue
    if ($running) {
        throw 'Close Shavin Calendar completely (including its tray icon) before installing or updating.'
    }

    $dotnet = Get-Command dotnet -ErrorAction SilentlyContinue
    if (-not $dotnet) {
        throw '.NET 10 SDK is required to build this Developer Preview. This is a developer prerequisite, not a requirement for the planned customer installer.'
    }
    $sdks = & dotnet --list-sdks 2>$null
    if (-not ($sdks | Where-Object { $_ -match '^10\.' })) {
        throw '.NET 10 SDK was not found. Install the .NET 10 SDK, reopen PowerShell, and run this installer again.'
    }

    # WebView2 Runtime is a runtime dependency; it is not the WebView2 NuGet SDK.
    $runtimeRoots = @(
        (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\EdgeWebView\Application'),
        (Join-Path $env:ProgramFiles 'Microsoft\EdgeWebView\Application'),
        (Join-Path $env:LOCALAPPDATA 'Microsoft\EdgeWebView\Application')
    ) | Where-Object { $_ -and (Test-Path $_) }

    $runtimeExe = $null
    foreach ($runtimeRoot in $runtimeRoots) {
        $runtimeExe = Get-ChildItem -LiteralPath $runtimeRoot -Directory -ErrorAction SilentlyContinue |
            ForEach-Object { Join-Path $_.FullName 'msedgewebview2.exe' } |
            Where-Object { Test-Path $_ } |
            Select-Object -First 1
        if ($runtimeExe) { break }
    }

    if (-not $runtimeExe) {
        Write-Host 'Installing Microsoft Edge WebView2 Evergreen Runtime...' -ForegroundColor Yellow
        $bootstrapper = Join-Path $env:TEMP 'MicrosoftEdgeWebview2Setup.exe'
        Invoke-WebRequest 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' -OutFile $bootstrapper
        $runtimeProcess = Start-Process -FilePath $bootstrapper -ArgumentList '/silent','/install' -Wait -PassThru
        Write-InstallLog "WebView2 Bootstrapper exit code: $($runtimeProcess.ExitCode)"
        if ($runtimeProcess.ExitCode -ne 0) {
            throw "WebView2 Runtime installation failed. Exit code: $($runtimeProcess.ExitCode)"
        }
    }

    # Keep the existing user data and backup files untouched.
    $newData = Join-Path $dataDir 'ShavinCalendar.data.json'
    $oldData = Join-Path $root 'ShavinCalendar.data.json'
    $oldBackup = Join-Path $root 'ShavinCalendar.data.json.bak'
    if (-not (Test-Path $newData) -and (Test-Path $oldData)) {
        Copy-Item -LiteralPath $oldData -Destination $newData
        Write-InstallLog 'Copied legacy JSON because no current user data file existed.'
    }
    if (-not (Test-Path ($newData + '.bak')) -and (Test-Path $oldBackup)) {
        Copy-Item -LiteralPath $oldBackup -Destination ($newData + '.bak')
        Write-InstallLog 'Copied legacy backup because no current backup existed.'
    }

    if (Test-Path $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
    $publish = Join-Path $root 'publish'
    if (Test-Path $publish) { Remove-Item -LiteralPath $publish -Recurse -Force }

    Write-Host 'Building and publishing the Windows application...' -ForegroundColor Yellow
    & dotnet publish (Join-Path $root 'ShavinCalendar.csproj') -c Release -r win-x64 --self-contained true `
        -p:PublishSingleFile=false -p:WindowsPackageType=None -o $publish
    if ($LASTEXITCODE -ne 0) { throw 'dotnet publish failed. Review the build output.' }

    $publishedExe = Join-Path $publish 'ShavinCalendar.exe'
    if (-not (Test-Path $publishedExe)) { throw 'Published executable was not found.' }

    New-Item -ItemType Directory -Force -Path $stage | Out-Null
    Copy-Item -Path (Join-Path $publish '*') -Destination $stage -Recurse -Force

    # Stage first. The previous application folder is kept as a rollback copy.
    $rollback = $null
    if (Test-Path $install) {
        $rollback = Join-Path $programs ("ShavinCalendar.rollback-" + (Get-Date -Format 'yyyyMMdd-HHmmss'))
        Move-Item -LiteralPath $install -Destination $rollback
        Write-InstallLog "Previous application files preserved at: $rollback"
    }

    try {
        Move-Item -LiteralPath $stage -Destination $install
    } catch {
        if ($rollback -and (Test-Path $rollback) -and -not (Test-Path $install)) {
            Move-Item -LiteralPath $rollback -Destination $install
        }
        throw
    }

    $exe = Join-Path $install 'ShavinCalendar.exe'
    if (-not (Test-Path $exe)) { throw 'Installed executable was not found after deployment.' }

    # Current-user Startup only. No Desktop shortcut is created.
    $linkPath = Join-Path $startup 'Shavin Calendar.lnk'
    $shell = New-Object -ComObject WScript.Shell
    $link = $shell.CreateShortcut($linkPath)
    $link.TargetPath = $exe
    $link.WorkingDirectory = $install
    $link.Description = 'Shavin Calendar 3.1.0 — Floating desktop calendar'
    $link.WindowStyle = 7
    $link.Save()

    Write-InstallLog "Installed application to: $install"
    Write-InstallLog "Startup shortcut updated: $linkPath"
    Write-Host "Installed to: $install" -ForegroundColor Green
    Write-Host 'Startup entry created for the current Windows user.' -ForegroundColor Green

    $process = Start-Process -FilePath $exe -WorkingDirectory $install -PassThru
    Start-Sleep -Seconds 3
    if ($process.HasExited) {
        Write-InstallLog "Application process exited during initial startup. ExitCode=$($process.ExitCode)"
        Write-Warning "The process exited during startup. Check ShavinCalendar.log and Install.log."
    } else {
        Write-InstallLog "Application process is running. PID=$($process.Id). UI readiness must still be verified visually."
        Write-Host "Application process is running (PID $($process.Id)). Confirm that the Dock is visible." -ForegroundColor Green
    }
}
catch {
    Write-InstallLog "Installation failed: $($_.Exception.Message)"
    Write-Error $_
    exit 1
}
