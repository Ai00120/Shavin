<#
.SYNOPSIS
    Windows scenario harness for the Shavin Calendar installer (P8-07 / REL-01).

.DESCRIPTION
    Runs the install / upgrade / failed-upgrade rollback / interrupted-run
    recovery / repair / uninstall / reinstall cycle against a real Setup.exe and
    records the evidence (exit codes, tree hashes, registry state, desktop
    shortcut absence) as JSON.

    The user data directory (%LOCALAPPDATA%\ShavinCalendar) is replaced by a
    synthetic fixture for the duration of the run.  An existing real directory is
    moved aside first and restored at the end; its hash is printed before and
    after, so the swap is visible.

    Run this on a clean Windows 10 1809+/Windows 11 x64 VM in an interactive
    session as a STANDARD user (no elevation).  It is not part of CI; its output
    is the only accepted Windows evidence for docs/INSTALLER_LIFECYCLE_FA.md.

.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File installer\tests\Invoke-InstallerScenarios.ps1 `
        -PreviousSetupPath C:\builds\3.1.0\ShavinCalendar-3.1.0-Setup.exe

    The default -SetupPath is artifacts\installer\ShavinCalendar-<VERSION.txt version>-Setup.exe.
#>
[CmdletBinding()]
param(
    [string]$SetupPath,
    [string]$PreviousSetupPath,
    [string]$WorkRoot = (Join-Path $env:TEMP 'ShavinInstallerScenarios'),
    [string]$EvidencePath = (Join-Path $env:TEMP 'shavin-installer-evidence.json'),
    # A non-English, non-ASCII install path is part of AC-4.
    [string]$InstallDir = (Join-Path $env:LOCALAPPDATA 'برنامه‌ها\تقویم شاوین'),
    [switch]$SkipLaunchCheck
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$script:Results = New-Object System.Collections.Generic.List[object]
$script:DataDir = Join-Path $env:LOCALAPPDATA 'ShavinCalendar'
$script:UninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\ShavinCalendar'
$script:AppKey = 'HKCU:\Software\ShavinCalendar'
$script:DesktopShortcut = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Shavin Calendar.lnk'
$script:StartMenuDir = Join-Path ([Environment]::GetFolderPath('Programs')) 'Shavin Calendar'
$script:AppExe = Join-Path $InstallDir 'ShavinCalendar.exe'

# VERSION.txt is the authoritative product version (SHV-12); the default
# artifact name is derived from it instead of a hand-maintained literal.
$versionMatch = Get-Content (Join-Path $PSScriptRoot '..\..\VERSION.txt') |
    Select-String -Pattern '^Version:\s*(\S+)' |
    Select-Object -First 1
if (-not $versionMatch) { throw 'VERSION.txt does not declare a product version.' }
$script:ProductVersion = $versionMatch.Matches[0].Groups[1].Value
if (-not $SetupPath) {
    $SetupPath = Join-Path $PSScriptRoot "..\..\artifacts\installer\ShavinCalendar-$script:ProductVersion-Setup.exe"
}

function Write-Step([string]$Message) {
    Write-Host ''
    Write-Host "=== $Message" -ForegroundColor Cyan
}

function Add-Result([string]$Name, [bool]$Passed, [string]$Details) {
    $script:Results.Add([pscustomobject]@{
            scenario = $Name
            status   = $(if ($Passed) { 'PASS' } else { 'FAIL' })
            details  = $Details
        })
    $label = if ($Passed) { 'PASS' } else { 'FAIL' }
    $colour = if ($Passed) { 'Green' } else { 'Red' }
    Write-Host ("[{0}] {1}: {2}" -f $label, $Name, $Details) -ForegroundColor $colour
}

# SHA-256 over sorted "relative/path<TAB>filehash" lines: stable and complete.
function Get-TreeHash([string]$Root) {
    if (-not (Test-Path -LiteralPath $Root)) { return 'absent' }
    $lines = Get-ChildItem -LiteralPath $Root -Recurse -File -Force |
        Sort-Object -Property FullName |
        ForEach-Object {
            $relative = $_.FullName.Substring($Root.Length).TrimStart('\', '/')
            $hash = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash
            "$relative`t$hash"
        }
    $text = ($lines -join "`n")
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($text)
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try { return ([System.BitConverter]::ToString($sha.ComputeHash($bytes))).Replace('-', '') }
    finally { $sha.Dispose() }
}

# NSIS requires /D= to be the last parameter, so it is appended after /LOG=.
function Invoke-Setup([string]$Path, [string[]]$Arguments) {
    $log = Join-Path $WorkRoot ("setup-{0}.log" -f ([guid]::NewGuid().ToString('N').Substring(0, 8)))
    $installArg = @($Arguments | Where-Object { $_ -like '/D=*' })
    $otherArgs = @($Arguments | Where-Object { $_ -notlike '/D=*' })
    # NSIS takes everything after an unquoted /D= as the directory, so it must
    # stay last and unquoted; /LOG= is a normal quoted parameter.
    $all = @($otherArgs) + @("`"/LOG=$log`"") + @($installArg)
    $process = Start-Process -FilePath $Path -ArgumentList $all -Wait -PassThru -NoNewWindow
    return [pscustomobject]@{ ExitCode = $process.ExitCode; Log = $log }
}

function Test-Elevated {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($identity)
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Get-WebView2Version {
    $guid = '{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
    foreach ($root in @('HKLM:\SOFTWARE\Microsoft\EdgeUpdate\Clients', 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients', 'HKCU:\SOFTWARE\Microsoft\EdgeUpdate\Clients')) {
        $key = Join-Path $root $guid
        if (Test-Path $key) {
            $value = (Get-ItemProperty -Path $key -ErrorAction SilentlyContinue).pv
            if ($value) { return $value }
        }
    }
    return $null
}

function New-DataFixture {
    if (Test-Path -LiteralPath $script:DataDir) { throw "The data directory already exists: $script:DataDir" }
    New-Item -ItemType Directory -Path $script:DataDir -Force | Out-Null
    New-Item -ItemType Directory -Path (Join-Path $script:DataDir 'Backups') -Force | Out-Null
    New-Item -ItemType Directory -Path (Join-Path $script:DataDir 'attachments') -Force | Out-Null
    $document = [ordered]@{
        schemaVersion = 4
        events        = @([ordered]@{ id = 'evt_p807'; title = 'installer fixture'; start = '2026-12-18T09:00:00'; durationMinutes = 30 })
        tasks         = @([ordered]@{ id = 'task_p807'; title = 'keep my data'; status = 'todo' })
        notes         = @{}
        meta          = [ordered]@{ schemaMigrations = @() }
    }
    $document | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $script:DataDir 'ShavinCalendar.data.json') -Encoding UTF8
    Set-Content -LiteralPath (Join-Path $script:DataDir 'Backups\fixture.bak') -Value 'backup fixture' -Encoding UTF8
    [System.IO.File]::WriteAllBytes((Join-Path $script:DataDir 'attachments\att_fixture.bin'), [byte[]](0..255))
}

# ---------------------------------------------------------------------------
# Preconditions
# ---------------------------------------------------------------------------
if (-not (Test-Path -LiteralPath $SetupPath)) { throw "Setup not found: $SetupPath" }
$SetupPath = (Resolve-Path -LiteralPath $SetupPath).Path
if ($PreviousSetupPath) { $PreviousSetupPath = (Resolve-Path -LiteralPath $PreviousSetupPath).Path }
if (-not (Test-Path -LiteralPath $WorkRoot)) { New-Item -ItemType Directory -Path $WorkRoot -Force | Out-Null }
$StagingDir = "$InstallDir.__stage"
$BackupDir = "$InstallDir.__previous"

Write-Step 'Environment'
$os = Get-CimInstance Win32_OperatingSystem
Write-Host ("OS: {0} {1} ({2})" -f $os.Caption, $os.Version, $os.OSArchitecture)
Write-Host ("Elevated: {0}" -f (Test-Elevated))
$webView2 = Get-WebView2Version
Write-Host ("WebView2 Runtime: {0}" -f $(if ($webView2) { $webView2 } else { 'MISSING' }))
Write-Host ("Setup: {0}" -f $SetupPath)
Write-Host ("InstallDir: {0}" -f $InstallDir)

Add-Result 'standard-user' (-not (Test-Elevated)) 'the installer must work for a standard user without elevation'

# Preserve a real data directory, then install the fixture.
$realDataBackup = $null
if (Test-Path -LiteralPath $script:DataDir) {
    $realDataBackup = "$script:DataDir.__harness-backup"
    if (Test-Path -LiteralPath $realDataBackup) { Remove-Item -LiteralPath $realDataBackup -Recurse -Force }
    Write-Host ("Moving the existing data directory to {0} (hash {1})" -f $realDataBackup, (Get-TreeHash $script:DataDir))
    Move-Item -LiteralPath $script:DataDir -Destination $realDataBackup
}

try {
    # -----------------------------------------------------------------------
    Write-Step '1. Fresh install (silent, non-English path)'
    if (Test-Path -LiteralPath $InstallDir) { Remove-Item -LiteralPath $InstallDir -Recurse -Force }
    New-DataFixture
    $dataBefore = Get-TreeHash $script:DataDir

    $result = Invoke-Setup $SetupPath @('/S', "/D=$InstallDir")
    Add-Result 'fresh-install-exit-code' ($result.ExitCode -eq 0) ("exit {0} (log {1})" -f $result.ExitCode, $result.Log)
    Add-Result 'fresh-install-files' (Test-Path -LiteralPath $script:AppExe) "installed $script:AppExe"
    Add-Result 'fresh-install-uninstaller' (Test-Path -LiteralPath (Join-Path $InstallDir 'Uninstall.exe')) 'Uninstall.exe written into the staged tree'
    Add-Result 'fresh-install-registry' (Test-Path $script:UninstallKey) 'uninstall entry registered under HKCU'
    Add-Result 'fresh-install-start-menu' (Test-Path -LiteralPath (Join-Path $script:StartMenuDir 'Shavin Calendar.lnk')) 'Start Menu shortcut created'
    Add-Result 'fresh-install-no-desktop-shortcut' (-not (Test-Path -LiteralPath $script:DesktopShortcut)) 'no desktop shortcut exists'
    Add-Result 'fresh-install-no-leftovers' ((-not (Test-Path -LiteralPath $StagingDir)) -and (-not (Test-Path -LiteralPath $BackupDir))) 'staging and backup directories removed after commit'
    Add-Result 'fresh-install-data-unchanged' ((Get-TreeHash $script:DataDir) -eq $dataBefore) 'user data hash is identical'
    Add-Result 'fresh-install-install-log' (Test-Path -LiteralPath (Join-Path $InstallDir 'install.log')) 'install.log written inside the installed tree'

    # -----------------------------------------------------------------------
    Write-Step '2. Launch the installed build and quit it'
    if (-not $SkipLaunchCheck) {
        $app = Start-Process -FilePath $script:AppExe -PassThru
        Start-Sleep -Seconds 8
        Add-Result 'installed-app-starts' (-not $app.HasExited) 'the installed build stays running for 8 s'
        $quit = Start-Process -FilePath $script:AppExe -ArgumentList '--quit' -Wait -PassThru
        Start-Sleep -Seconds 3
        Add-Result 'installed-app-quits' ($quit.ExitCode -eq 0) '--quit exits the running instance'
        if (-not $app.HasExited) { $app.Kill() }
        Add-Result 'launch-data-unchanged' ((Get-TreeHash $script:DataDir) -eq $dataBefore) 'user data hash is identical after a run'
    }

    # -----------------------------------------------------------------------
    Write-Step '3. Upgrade (install over the same version)'
    $firstExeHash = (Get-FileHash -LiteralPath $script:AppExe -Algorithm SHA256).Hash
    $result = Invoke-Setup $SetupPath @('/S', "/D=$InstallDir")
    Add-Result 'upgrade-exit-code' ($result.ExitCode -eq 0) ("exit {0}" -f $result.ExitCode)
    Add-Result 'upgrade-files' ((Get-FileHash -LiteralPath $script:AppExe -Algorithm SHA256).Hash -eq $firstExeHash) 'the published exe matches the built payload'
    Add-Result 'upgrade-data-unchanged' ((Get-TreeHash $script:DataDir) -eq $dataBefore) 'user data hash is identical'
    Add-Result 'upgrade-no-leftovers' ((-not (Test-Path -LiteralPath $StagingDir)) -and (-not (Test-Path -LiteralPath $BackupDir))) 'staging and backup directories removed after commit'

    if ($PreviousSetupPath) {
        Write-Step '3b. Upgrade from the previous release'
        Remove-Item -LiteralPath $InstallDir -Recurse -Force
        $result = Invoke-Setup $PreviousSetupPath @('/S', "/D=$InstallDir")
        Add-Result 'previous-release-install' ($result.ExitCode -eq 0) ("exit {0}" -f $result.ExitCode)
        $previousVersion = (Get-ItemProperty -Path $script:AppKey -ErrorAction SilentlyContinue).Version
        $result = Invoke-Setup $SetupPath @('/S', "/D=$InstallDir")
        $currentVersion = (Get-ItemProperty -Path $script:AppKey -ErrorAction SilentlyContinue).Version
        Add-Result 'upgrade-from-previous-exit-code' ($result.ExitCode -eq 0) ("exit {0}" -f $result.ExitCode)
        Add-Result 'upgrade-from-previous-version' ("$currentVersion" -ne "$previousVersion") ("{0} -> {1}" -f $previousVersion, $currentVersion)
        Add-Result 'upgrade-from-previous-data-unchanged' ((Get-TreeHash $script:DataDir) -eq $dataBefore) 'user data hash is identical'
    }

    # -----------------------------------------------------------------------
    Write-Step '4. Failed upgrade rolls back (AC-1)'
    # A locked file inside the install directory makes the "move aside" rename
    # fail exactly like a running program would.
    $lockedHash = Get-TreeHash $InstallDir
    $handle = [System.IO.File]::Open($script:AppExe, 'Open', 'Read', 'None')
    try {
        $result = Invoke-Setup $SetupPath @('/S', "/D=$InstallDir")
    }
    finally {
        $handle.Dispose()
    }
    Add-Result 'failed-upgrade-exit-code' ($result.ExitCode -ne 0) ("exit {0} (expected a non-zero abort code)" -f $result.ExitCode)
    Add-Result 'failed-upgrade-previous-version-intact' ((Get-TreeHash $InstallDir) -eq $lockedHash) 'the installed version is byte-identical after the failed upgrade'
    Add-Result 'failed-upgrade-data-unchanged' ((Get-TreeHash $script:DataDir) -eq $dataBefore) 'user data hash is identical'
    Add-Result 'failed-upgrade-no-staging-leftover' (-not (Test-Path -LiteralPath $StagingDir)) 'the staging directory was removed'
    if (Test-Path -LiteralPath $result.Log) {
        $logText = Get-Content -LiteralPath $result.Log -Raw
        Add-Result 'failed-upgrade-log' ($logText -match 'could not be moved aside') 'the log names the failing step'
    }

    # -----------------------------------------------------------------------
    Write-Step '5. An interrupted swap is recovered on the next run'
    # Reproduce a run killed between the two renames: the previous version is
    # parked in ".__previous" and the install directory is gone.
    $parked = Join-Path $WorkRoot 'parked-version'
    if (Test-Path -LiteralPath $parked) { Remove-Item -LiteralPath $parked -Recurse -Force }
    Copy-Item -LiteralPath $InstallDir -Destination $parked -Recurse
    Remove-Item -LiteralPath $InstallDir -Recurse -Force
    Move-Item -LiteralPath $parked -Destination $BackupDir
    $result = Invoke-Setup $SetupPath @('/S', "/D=$InstallDir")
    $recoveryLog = if (Test-Path -LiteralPath $result.Log) { Get-Content -LiteralPath $result.Log -Raw } else { '' }
    Add-Result 'interrupted-run-exit-code' ($result.ExitCode -eq 0) ("exit {0}" -f $result.ExitCode)
    Add-Result 'interrupted-run-recovered' ($recoveryLog -match 'Recovered the previous version') 'the installer restored the parked previous version before installing'
    Add-Result 'interrupted-run-files' (Test-Path -LiteralPath $script:AppExe) 'the install directory is complete again'
    Add-Result 'interrupted-run-no-leftovers' ((-not (Test-Path -LiteralPath $StagingDir)) -and (-not (Test-Path -LiteralPath $BackupDir))) 'no staging or backup directory remains'

    # -----------------------------------------------------------------------
    Write-Step '6. Repair rebuilds the install state (AC-2)'
    if (-not (Test-Path $script:AppKey)) { New-Item -Path $script:AppKey -Force | Out-Null }
    Set-ItemProperty -Path $script:AppKey -Name 'DockPosition' -Value 'px1|10|10'
    Remove-Item -LiteralPath (Join-Path $script:StartMenuDir 'Shavin Calendar.lnk') -Force -ErrorAction SilentlyContinue
    Remove-Item -Path $script:UninstallKey -Recurse -Force -ErrorAction SilentlyContinue
    $result = Invoke-Setup (Join-Path $InstallDir 'Uninstall.exe') @('/S', '/repair')
    Add-Result 'repair-exit-code' ($result.ExitCode -eq 0) ("exit {0}" -f $result.ExitCode)
    Add-Result 'repair-restores-start-menu' (Test-Path -LiteralPath (Join-Path $script:StartMenuDir 'Shavin Calendar.lnk')) 'Start Menu shortcut rebuilt'
    Add-Result 'repair-restores-registry' (Test-Path $script:UninstallKey) 'uninstall entry rebuilt'
    Add-Result 'repair-keeps-files' (Test-Path -LiteralPath $script:AppExe) 'the installed files are still there'
    Add-Result 'repair-keeps-data' ((Get-TreeHash $script:DataDir) -eq $dataBefore) 'user data hash is identical'

    Write-Step '6b. Setup /repair restores a missing file'
    $missing = Join-Path $InstallDir 'docs\README_FA.md'
    if (Test-Path -LiteralPath $missing) { Remove-Item -LiteralPath $missing -Force }
    $result = Invoke-Setup $SetupPath @('/S', '/repair', "/D=$InstallDir")
    Add-Result 'full-repair-exit-code' ($result.ExitCode -eq 0) ("exit {0}" -f $result.ExitCode)
    Add-Result 'full-repair-restores-file' (Test-Path -LiteralPath $missing) 'Setup /repair replaced the missing file'
    Add-Result 'full-repair-keeps-data' ((Get-TreeHash $script:DataDir) -eq $dataBefore) 'user data hash is identical'

    # -----------------------------------------------------------------------
    Write-Step '7. Uninstall keeps user data by default (AC-3)'
    $result = Invoke-Setup (Join-Path $InstallDir 'Uninstall.exe') @('/S')
    Add-Result 'uninstall-exit-code' ($result.ExitCode -eq 0) ("exit {0}" -f $result.ExitCode)
    Add-Result 'uninstall-removes-files' (-not (Test-Path -LiteralPath $InstallDir)) 'the install directory is gone'
    Add-Result 'uninstall-removes-registry' (-not (Test-Path $script:UninstallKey)) 'the uninstall entry is gone'
    Add-Result 'uninstall-removes-start-menu' (-not (Test-Path -LiteralPath $script:StartMenuDir)) 'the Start Menu folder is gone'
    Add-Result 'uninstall-keeps-data' ((Get-TreeHash $script:DataDir) -eq $dataBefore) 'user data hash is identical (default is data-preserving)'
    Add-Result 'uninstall-no-desktop-shortcut' (-not (Test-Path -LiteralPath $script:DesktopShortcut)) 'still no desktop shortcut'
    Add-Result 'uninstall-keeps-app-settings' ("$((Get-ItemProperty -Path $script:AppKey -ErrorAction SilentlyContinue).DockPosition)" -eq 'px1|10|10') 'the dock position (user state) survived the uninstall'

    # -----------------------------------------------------------------------
    Write-Step '8. Reinstall finds the preserved data (AC-3)'
    $result = Invoke-Setup $SetupPath @('/S', "/D=$InstallDir")
    Add-Result 'reinstall-exit-code' ($result.ExitCode -eq 0) ("exit {0}" -f $result.ExitCode)
    Add-Result 'reinstall-data-preserved' ((Get-TreeHash $script:DataDir) -eq $dataBefore) 'the data from before the uninstall is still there'
    Add-Result 'reinstall-no-desktop-shortcut' (-not (Test-Path -LiteralPath $script:DesktopShortcut)) 'no desktop shortcut after reinstall'

    # -----------------------------------------------------------------------
    Write-Step '9. The installer refuses the data folder as an install directory (AC-3 guard)'
    $result = Invoke-Setup $SetupPath @('/S', "/D=$script:DataDir")
    Add-Result 'data-dir-install-refused' ($result.ExitCode -ne 0) ("exit {0} (the installer must refuse to install into the data folder)" -f $result.ExitCode)
    Add-Result 'data-dir-still-intact' ((Get-TreeHash $script:DataDir) -eq $dataBefore) 'the data directory is untouched by the refused install'
}
finally {
    Write-Step 'Cleanup'
    if (Test-Path -LiteralPath (Join-Path $InstallDir 'Uninstall.exe')) {
        Start-Process -FilePath (Join-Path $InstallDir 'Uninstall.exe') -ArgumentList '/S' -Wait -NoNewWindow | Out-Null
    }
    if (Test-Path -LiteralPath $script:DataDir) { Remove-Item -LiteralPath $script:DataDir -Recurse -Force }
    if ($realDataBackup -and (Test-Path -LiteralPath $realDataBackup)) {
        Move-Item -LiteralPath $realDataBackup -Destination $script:DataDir
        Write-Host ("Restored the original data directory (hash {0})" -f (Get-TreeHash $script:DataDir))
    }
}

$failures = @($script:Results | Where-Object { $_.status -eq 'FAIL' }).Count
$summary = [pscustomobject]@{
    generatedAtUtc = (Get-Date).ToUniversalTime().ToString('o')
    os             = "$($os.Caption) $($os.Version) $($os.OSArchitecture)"
    elevated       = (Test-Elevated)
    webView2       = $webView2
    setup          = $SetupPath
    previousSetup  = $PreviousSetupPath
    installDir     = $InstallDir
    dataDir        = $script:DataDir
    failed         = $failures
    results        = $script:Results
}
$summary | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $EvidencePath -Encoding UTF8

Write-Step 'Summary'
$script:Results | Format-Table -AutoSize | Out-String | Write-Host
Write-Host ("Evidence written to {0}" -f $EvidencePath)
if ($failures -gt 0) {
    Write-Host ("{0} scenario(s) FAILED" -f $failures) -ForegroundColor Red
    exit 1
}
Write-Host 'All installer scenarios passed.' -ForegroundColor Green
exit 0
