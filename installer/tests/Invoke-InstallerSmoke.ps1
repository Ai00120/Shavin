<#
.SYNOPSIS
    Bounded Windows installer lifecycle smoke test (SHV-16).

.DESCRIPTION
    Exercises the real Setup.exe / Uninstall.exe file transaction — fresh
    install, upgrade, uninstaller repair, full repair, a refused upgrade and
    uninstall — inside a per-run disposable directory on a CI runner, and writes
    a compact JSON report (PASS / FAIL / NOT RUN per scenario).

    This is file-transaction evidence.  The application is never launched, so a
    green run says nothing about the WPF/WebView2 window, the interactive UI, the
    Authenticode signature or the manual Windows 10/11 matrix.

    Isolation rules, all enforced below:
      * the install directory is always <work-root>\install-<run-id>\ShavinCalendar;
        the harness refuses to run when that path is not inside the work root,
        when the work root overlaps the default install directory, or when the
        work root is the user data directory (or inside it);
      * %LOCALAPPDATA%\ShavinCalendar is hashed before and after and never
        created by the harness;
      * HKCU\Software\ShavinCalendar, the uninstall entry and the Run value this
        product owns are exported/read before the run and restored afterwards;
        other Run values are only compared, never written;
      * a Start Menu folder or desktop shortcut that already exists is moved
        aside and restored; the harness never deletes an unrelated file;
      * Uninstall.exe is only started after the recorded install location is
        proven to be inside the work root.

    Run it on a throwaway Windows runner or VM.  Never point -WorkRoot at a real
    installation, a user profile folder or a synced directory.

.EXAMPLE
    pwsh -NoProfile -File installer/tests/Invoke-InstallerSmoke.ps1 `
        -SetupPath artifacts/installer/ShavinCalendar-4.12.0-preview.1-Setup.exe
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$SetupPath,
    [string]$WorkRoot = (Join-Path ([System.IO.Path]::GetTempPath()) 'shavin-installer-smoke'),
    [string]$EvidenceDir = (Join-Path $PSScriptRoot '..\..\artifacts\installer-lifecycle'),
    [string]$MakensisVersion = '',
    [switch]$KeepWorkRoot
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$script:Results = [System.Collections.Generic.List[object]]::new()
$script:Checks = 0
$script:ScenarioOverride = $null
$script:CleanupProblems = [System.Collections.Generic.List[string]]::new()
$script:RunValuesAfter = $null
$script:DataAfter = 'absent'
$script:DefaultInstallAfter = 'absent'
$script:RunValuesRestored = $false
$script:RunId = ([guid]::NewGuid().ToString('N')).Substring(0, 8)
$script:ScenarioIds = @('fresh-install', 'upgrade', 'repair-state', 'full-repair', 'rollback', 'uninstall')

$script:DataDir = Join-Path $env:LOCALAPPDATA 'ShavinCalendar'
$script:DefaultInstallDir = Join-Path $env:LOCALAPPDATA 'Programs\ShavinCalendar'
$script:AppKeyReg = 'HKCU\Software\ShavinCalendar'
$script:AppKeyPs = 'Registry::HKEY_CURRENT_USER\Software\ShavinCalendar'
$script:UninstallKeyReg = 'HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\ShavinCalendar'
$script:UninstallKeyPs = 'Registry::HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Uninstall\ShavinCalendar'
$script:RunKeyReg = 'HKCU\Software\Microsoft\Windows\CurrentVersion\Run'
$script:RunKeyPs = 'Registry::HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Run'
$script:RunValue = 'ShavinCalendar'
$script:StartMenuDir = Join-Path ([Environment]::GetFolderPath('Programs')) 'Shavin Calendar'
$script:DesktopShortcut = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Shavin Calendar.lnk'

function Get-FullPath([string]$Path) {
    return [System.IO.Path]::GetFullPath($Path)
}

function Test-UnderPath([string]$Path, [string]$Root) {
    $full = Get-FullPath $Path
    $rootFull = (Get-FullPath $Root).TrimEnd('\', '/')
    $comparison = [System.StringComparison]::OrdinalIgnoreCase
    if ($full.Equals($rootFull, $comparison)) { return $true }
    return $full.StartsWith($rootFull + [System.IO.Path]::DirectorySeparatorChar, $comparison)
}

# Every delete in this harness goes through these two helpers, so a wrong path
# can never leave the disposable work root.
function Assert-SandboxPath([string]$Path, [string]$What) {
    if ([string]::IsNullOrWhiteSpace($Path)) { throw "refusing an empty path for $What" }
    if (-not (Test-UnderPath $Path $script:WorkRoot)) {
        throw "refusing to touch $What outside the disposable work root: $Path"
    }
    $full = Get-FullPath $Path
    foreach ($guarded in @($script:DataDir, $script:DefaultInstallDir)) {
        if ((Test-UnderPath $full $guarded) -or (Test-UnderPath $guarded $full)) {
            throw "refusing to touch $What because it overlaps $guarded"
        }
    }
}

function Remove-SandboxPath([string]$Path) {
    Assert-SandboxPath $Path 'a run directory'
    if (Test-Path -LiteralPath $Path) {
        Remove-Item -LiteralPath $Path -Recurse -Force -ErrorAction Stop
    }
}

# The shell folders are outside the work root by definition, so they get an
# exact-name check instead of the work-root check.
function Assert-ShellOwnedPath([string]$Path) {
    $owned = @($script:StartMenuDir, $script:DesktopShortcut)
    $match = $owned | Where-Object { (Get-FullPath $_) -eq (Get-FullPath $Path) }
    if (-not $match) { throw "refusing to remove a shell path this product does not own: $Path" }
}

function Write-Step([string]$Message) {
    Write-Host ''
    Write-Host "=== $Message" -ForegroundColor Cyan
}

function Add-Result([string]$Id, [string]$Status, [string]$Detail) {
    $script:Results.Add([pscustomobject]@{
            id     = $Id
            status = $Status
            detail = [string]$Detail
        })
    $colour = switch ($Status) { 'pass' { 'Green' } 'fail' { 'Red' } default { 'Yellow' } }
    Write-Host ("[{0}] {1}: {2}" -f $Status.ToUpperInvariant(), $Id, $Detail) -ForegroundColor $colour
}

function Assert-Check([bool]$Condition, [string]$Message) {
    $script:Checks += 1
    if (-not $Condition) { throw $Message }
}

function Invoke-Scenario([string]$Id, [scriptblock]$Body) {
    $script:Checks = 0
    $script:ScenarioOverride = $null
    try {
        & $Body
        if ($null -ne $script:ScenarioOverride) {
            Add-Result $Id $script:ScenarioOverride.status $script:ScenarioOverride.detail
        }
        else {
            Add-Result $Id 'pass' ("{0} check(s) passed" -f $script:Checks)
        }
    }
    catch {
        Add-Result $Id 'fail' ("failed after {0} check(s): {1}" -f $script:Checks, $_.Exception.Message)
    }
}

# SHA-256 over sorted "relative/path<TAB>filehash" lines.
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

# NSIS requires /D= last and unquoted, so the argument string is built by hand
# instead of letting Start-Process quote an element that contains a space.
function Invoke-Setup([string]$Path, [string[]]$Arguments) {
    $logName = "setup-{0}-{1}.log" -f (([System.IO.Path]::GetFileNameWithoutExtension($Path)) -replace '[^A-Za-z0-9-]', ''), ([guid]::NewGuid().ToString('N')).Substring(0, 6)
    $log = Join-Path $script:WorkRoot $logName
    $installArg = @($Arguments | Where-Object { $_ -like '/D=*' })
    $otherArgs = @($Arguments | Where-Object { $_ -notlike '/D=*' })
    if ($installArg.Count -gt 1) { throw 'only one /D= argument is allowed' }
    # Paths are whitespace-free by construction, so nothing here is quoted and
    # NSIS sees /D= last and unquoted as it requires.
    $argumentString = (@($otherArgs) + @("/LOG=$log") + @($installArg)) -join ' '
    $process = Start-Process -FilePath $Path -ArgumentList $argumentString -Wait -PassThru -NoNewWindow
    return [pscustomobject]@{ ExitCode = $process.ExitCode; Log = $log }
}

function Get-WebView2Version {
    $guid = '{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
    foreach ($root in @('HKLM:\SOFTWARE\Microsoft\EdgeUpdate\Clients', 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients', 'HKCU:\SOFTWARE\Microsoft\EdgeUpdate\Clients')) {
        $key = Join-Path $root $guid
        if (Test-Path $key) {
            $item = Get-ItemProperty -Path $key -ErrorAction SilentlyContinue
            if ($null -ne $item -and ($item.PSObject.Properties.Name -contains 'pv')) { return $item.pv }
        }
    }
    return $null
}

function Get-ProductVersion {
    $match = Get-Content -LiteralPath (Join-Path $PSScriptRoot '..\..\VERSION.txt') |
        Select-String -Pattern '^Version:\s*(\S+)' |
        Select-Object -First 1
    if (-not $match) { throw 'VERSION.txt does not declare a product version.' }
    return $match.Matches[0].Groups[1].Value
}

function Get-RegValue([string]$Key, [string]$Name) {
    if (-not (Test-Path -LiteralPath $Key)) { return $null }
    $item = Get-ItemProperty -Path $Key -ErrorAction SilentlyContinue
    if ($null -eq $item) { return $null }
    if ($item.PSObject.Properties.Name -contains $Name) { return $item.$Name }
    return $null
}

function Get-RunValues {
    $values = [ordered]@{}
    if (Test-Path -LiteralPath $script:RunKeyPs) {
        $item = Get-Item -LiteralPath $script:RunKeyPs
        foreach ($name in $item.GetValueNames()) { $values[$name] = [string]$item.GetValue($name) }
    }
    return $values
}

function Save-RegKey([string]$RegPath, [string]$File, [string]$PsPath) {
    if (-not (Test-Path -LiteralPath $PsPath)) { return $false }
    & reg.exe export $RegPath $File /y | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "reg export failed for $RegPath" }
    return $true
}

function Restore-RegKey([string]$File, [bool]$Existed, [string]$PsPath) {
    if (Test-Path -LiteralPath $PsPath) {
        Remove-Item -LiteralPath $PsPath -Recurse -Force -ErrorAction SilentlyContinue
    }
    if ($Existed -and (Test-Path -LiteralPath $File)) {
        & reg.exe import $File | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "reg import failed for $File" }
    }
}

function Get-SanitizedText([string]$Text) {
    if ([string]::IsNullOrEmpty($Text)) { return $Text }
    $result = $Text
    $pairs = @(
        @($script:WorkRoot, '<work-root>'),
        @((Get-FullPath $script:WorkRoot), '<work-root>'),
        @($env:RUNNER_TEMP, '<runner-temp>'),
        @($env:USERPROFILE, '<user-profile>'),
        @($env:LOCALAPPDATA, '<local-appdata>')
    )
    foreach ($pair in $pairs) {
        if ($pair[0]) {
            $result = [regex]::Replace($result, [regex]::Escape($pair[0]), $pair[1], 'IgnoreCase')
        }
    }
    return $result
}

function Copy-SanitizedLog([string]$Source, [string]$Name) {
    if (-not (Test-Path -LiteralPath $Source)) { return $null }
    $raw = Get-Content -LiteralPath $Source -Raw -ErrorAction SilentlyContinue
    if ($null -eq $raw) { $raw = '' }
    $target = Join-Path $script:LogDir $Name
    Set-Content -LiteralPath $target -Value (Get-SanitizedText $raw) -Encoding UTF8
    return "logs/$Name"
}

# The uninstaller resolves $INSTDIR from the registry.  Prove that value is our
# disposable folder before starting it; a missing or foreign value aborts.
function Assert-SandboxedRegistration {
    $location = Get-RegValue $script:UninstallKeyPs 'InstallLocation'
    $installDir = Get-RegValue $script:AppKeyPs 'InstallDir'
    foreach ($value in @($location, $installDir)) {
        if ([string]::IsNullOrWhiteSpace($value)) { continue }
        if (-not (Test-UnderPath $value $script:WorkRoot)) {
            throw "refusing to run Uninstall.exe: the recorded install directory is outside the work root ($value)"
        }
    }
}

function Invoke-Uninstaller([string[]]$Arguments) {
    $uninstaller = Join-Path $script:InstallDir 'Uninstall.exe'
    Assert-Check (Test-Path -LiteralPath $uninstaller) 'Uninstall.exe is missing from the test install'
    Assert-SandboxedRegistration
    return Invoke-Setup $uninstaller (@($Arguments) + @("/D=$script:InstallDir"))
}

# ---------------------------------------------------------------------------
# Preconditions and isolation guards
# ---------------------------------------------------------------------------
$WorkRoot = Get-FullPath $WorkRoot
$EvidenceDir = Get-FullPath $EvidenceDir
if (-not (Test-Path -LiteralPath $SetupPath)) { throw "Setup not found: $SetupPath" }
$SetupPath = (Resolve-Path -LiteralPath $SetupPath).Path
$script:WorkRoot = $WorkRoot
$script:InstallDir = Join-Path $WorkRoot ("install-{0}\ShavinCalendar" -f $script:RunId)
$script:StageDir = "$script:InstallDir.__stage"
$script:BackupDir = "$script:InstallDir.__previous"
$script:LogDir = Join-Path $EvidenceDir 'logs'
$script:ProductVersion = Get-ProductVersion

if ($script:InstallDir -match '\s') { throw 'the smoke harness needs a whitespace-free work root (NSIS /D= is passed unquoted).' }
if (Test-UnderPath $WorkRoot $script:DefaultInstallDir) { throw "the work root must not sit inside $script:DefaultInstallDir" }
if (Test-UnderPath $script:DefaultInstallDir $WorkRoot) { throw "the work root must not contain $script:DefaultInstallDir" }
if ((Test-UnderPath $WorkRoot $script:DataDir) -or (Test-UnderPath $script:DataDir $WorkRoot)) {
    throw "the work root must not overlap the user data directory $script:DataDir"
}
if ((Test-UnderPath $script:InstallDir $script:DataDir) -or (Test-UnderPath $script:DataDir $script:InstallDir)) {
    throw 'the test install directory must not overlap the user data directory'
}
if ((Get-FullPath $script:InstallDir) -eq (Get-FullPath $script:DefaultInstallDir)) {
    throw 'the test install directory must not be the default application directory'
}

New-Item -ItemType Directory -Force -Path $WorkRoot | Out-Null
New-Item -ItemType Directory -Force -Path $script:LogDir | Out-Null

$savedDir = Join-Path $WorkRoot 'saved'
New-Item -ItemType Directory -Force -Path $savedDir | Out-Null
$appKeyBackup = Join-Path $savedDir 'app-key.reg'
$uninstallKeyBackup = Join-Path $savedDir 'uninstall-key.reg'
$startMenuBackup = Join-Path $savedDir 'start-menu'
$desktopBackup = Join-Path $savedDir 'desktop-shortcut.lnk'

$script:DataBefore = Get-TreeHash $script:DataDir
$script:DefaultInstallBefore = Get-TreeHash $script:DefaultInstallDir
$runValuesBefore = Get-RunValues
$appKeyExisted = $false
$uninstallKeyExisted = $false
$startMenuExisted = $false
$desktopExisted = $false

$webView2 = Get-WebView2Version
$os = Get-CimInstance Win32_OperatingSystem
$makensis = $MakensisVersion
if (-not $makensis) {
    $tool = Get-Command makensis -ErrorAction SilentlyContinue
    if ($tool) { $makensis = (& makensis -VERSION 2>$null) }
}
$setupHash = (Get-FileHash -LiteralPath $SetupPath -Algorithm SHA256).Hash

Write-Step 'Environment'
Write-Host ("OS: {0} {1} ({2})" -f $os.Caption, $os.Version, $os.OSArchitecture)
Write-Host ("WebView2 Runtime: {0}" -f $(if ($webView2) { $webView2 } else { 'MISSING' }))
Write-Host ("Setup: {0} ({1} bytes)" -f (Split-Path $SetupPath -Leaf), (Get-Item -LiteralPath $SetupPath).Length)
Write-Host ("Work root: {0}" -f $WorkRoot)
Write-Host ("Install dir: {0}" -f $script:InstallDir)

$scenariosRun = $false
try {
    # Preserve what the runners may already own, then install into the sandbox.
    $appKeyExisted = Save-RegKey $script:AppKeyReg $appKeyBackup $script:AppKeyPs
    $uninstallKeyExisted = Save-RegKey $script:UninstallKeyReg $uninstallKeyBackup $script:UninstallKeyPs
    if (Test-Path -LiteralPath $script:StartMenuDir) {
        Move-Item -LiteralPath $script:StartMenuDir -Destination $startMenuBackup
        $startMenuExisted = $true
    }
    if (Test-Path -LiteralPath $script:DesktopShortcut) {
        Copy-Item -LiteralPath $script:DesktopShortcut -Destination $desktopBackup -Force
        $desktopExisted = $true
    }

    if (-not $webView2) {
        foreach ($id in $script:ScenarioIds) {
            Add-Result $id 'not-run' 'WebView2 Runtime is not registered on this runner; a silent Setup would abort with exit code 2 before installing.'
        }
    }
    else {
        $scenariosRun = $true

        Write-Step '1. Fresh install (silent, disposable directory)'
        Invoke-Scenario 'fresh-install' {
            $result = Invoke-Setup $SetupPath @('/S', "/D=$script:InstallDir")
            Copy-SanitizedLog $result.Log 'fresh-install.log' | Out-Null
            Assert-Check ($result.ExitCode -eq 0) ("Setup exited with {0}" -f $result.ExitCode)
            Assert-Check (Test-Path -LiteralPath (Join-Path $script:InstallDir 'ShavinCalendar.exe')) 'ShavinCalendar.exe is missing after a fresh install'
            Assert-Check (Test-Path -LiteralPath (Join-Path $script:InstallDir 'Uninstall.exe')) 'Uninstall.exe is missing after a fresh install'
            Assert-Check (Test-Path -LiteralPath (Join-Path $script:InstallDir 'docs\README_FA.md')) 'the installed user documentation is missing'
            Assert-Check (Test-Path -LiteralPath (Join-Path $script:InstallDir 'docs\VERSION.txt')) 'the installed VERSION.txt is missing'
            $installLog = Join-Path $script:InstallDir 'install.log'
            Assert-Check (Test-Path -LiteralPath $installLog) 'install.log is missing'
            Assert-Check (((Get-Content -LiteralPath $installLog -Raw) -match 'Result: success') -eq $true) 'install.log does not report success'
            Assert-Check ((Get-RegValue $script:AppKeyPs 'Version') -eq $script:ProductVersion) 'the registered Version does not match VERSION.txt'
            Assert-Check ((Get-RegValue $script:UninstallKeyPs 'DisplayVersion') -eq $script:ProductVersion) 'the uninstall entry DisplayVersion does not match VERSION.txt'
            Assert-Check ((Get-RegValue $script:UninstallKeyPs 'InstallLocation') -eq $script:InstallDir) 'the uninstall entry InstallLocation is not the test directory'
            Assert-Check (Test-Path -LiteralPath (Join-Path $script:StartMenuDir 'Shavin Calendar.lnk')) 'the Start Menu shortcut is missing'
            Assert-Check (-not (Test-Path -LiteralPath $script:DesktopShortcut)) 'a desktop shortcut was created'
            Assert-Check (-not (Test-Path -LiteralPath $script:StageDir)) 'the staging directory was left behind'
            Assert-Check (-not (Test-Path -LiteralPath $script:BackupDir)) 'the previous-version directory was left behind'
            $runValue = Get-RunValues
            Assert-Check ($runValue.Contains($script:RunValue)) 'the Start with Windows entry was not written'
            Assert-Check ($runValue[$script:RunValue] -like "*$($script:InstallDir)*") 'the Start with Windows entry does not point at the test directory'
            Assert-Check ((Get-TreeHash $script:DataDir) -eq $script:DataBefore) 'the user data directory changed during the install'
        }

        Write-Step '2. Upgrade over the installed build'
        Invoke-Scenario 'upgrade' {
            $exe = Join-Path $script:InstallDir 'ShavinCalendar.exe'
            Assert-Check (Test-Path -LiteralPath $exe) 'there is no installed build to upgrade'
            $before = (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash
            $result = Invoke-Setup $SetupPath @('/S', "/D=$script:InstallDir")
            Copy-SanitizedLog $result.Log 'upgrade.log' | Out-Null
            Assert-Check ($result.ExitCode -eq 0) ("Setup exited with {0}" -f $result.ExitCode)
            Assert-Check ((Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash -eq $before) 'the published payload changed during the upgrade'
            Assert-Check ((Get-RegValue $script:AppKeyPs 'Version') -eq $script:ProductVersion) 'the registered Version changed during the upgrade'
            Assert-Check (-not (Test-Path -LiteralPath $script:StageDir)) 'the staging directory was left behind'
            Assert-Check (-not (Test-Path -LiteralPath $script:BackupDir)) 'the previous-version directory was left behind'
            Assert-Check ((Get-TreeHash $script:DataDir) -eq $script:DataBefore) 'the user data directory changed during the upgrade'
        }

        Write-Step '3. Uninstaller repair rebuilds the install state'
        Invoke-Scenario 'repair-state' {
            if (-not (Test-Path -LiteralPath $script:AppKeyPs)) { New-Item -Path $script:AppKeyPs -Force | Out-Null }
            Set-ItemProperty -Path $script:AppKeyPs -Name 'DockPosition' -Value 'px1|10|10'
            Remove-Item -LiteralPath (Join-Path $script:StartMenuDir 'Shavin Calendar.lnk') -Force -ErrorAction SilentlyContinue
            if (Test-Path -LiteralPath $script:UninstallKeyPs) { Remove-Item -LiteralPath $script:UninstallKeyPs -Recurse -Force }
            $result = Invoke-Uninstaller @('/S', '/repair')
            Copy-SanitizedLog $result.Log 'repair-state.log' | Out-Null
            Assert-Check ($result.ExitCode -eq 0) ("Uninstall.exe /repair exited with {0}" -f $result.ExitCode)
            Assert-Check (Test-Path -LiteralPath (Join-Path $script:StartMenuDir 'Shavin Calendar.lnk')) 'the Start Menu shortcut was not rebuilt'
            Assert-Check (Test-Path -LiteralPath $script:UninstallKeyPs) 'the uninstall entry was not rebuilt'
            Assert-Check (Test-Path -LiteralPath (Join-Path $script:InstallDir 'ShavinCalendar.exe')) 'repair removed the installed files'
            Assert-Check ((Get-RegValue $script:AppKeyPs 'DockPosition') -eq 'px1|10|10') 'repair removed a user setting'
            Assert-Check (((Get-Content -LiteralPath (Join-Path $script:InstallDir 'install.log') -Raw) -match 'Repair: install state rebuilt') -eq $true) 'install.log does not record the repair'
            Assert-Check ((Get-TreeHash $script:DataDir) -eq $script:DataBefore) 'the user data directory changed during repair'
        }

        Write-Step '4. Setup /repair restores a missing file'
        Invoke-Scenario 'full-repair' {
            $missing = Join-Path $script:InstallDir 'docs\README_FA.md'
            if (Test-Path -LiteralPath $missing) { Remove-Item -LiteralPath $missing -Force }
            $result = Invoke-Setup $SetupPath @('/S', '/repair', "/D=$script:InstallDir")
            Copy-SanitizedLog $result.Log 'full-repair.log' | Out-Null
            Assert-Check ($result.ExitCode -eq 0) ("Setup /repair exited with {0}" -f $result.ExitCode)
            Assert-Check (Test-Path -LiteralPath $missing) 'Setup /repair did not restore the missing document'
            Assert-Check (Test-Path -LiteralPath (Join-Path $script:InstallDir 'ShavinCalendar.exe')) 'Setup /repair removed the installed files'
            Assert-Check (((Get-Content -LiteralPath (Join-Path $script:InstallDir 'install.log') -Raw) -match 'Mode: repair') -eq $true) 'install.log does not record the repair mode'
            Assert-Check ((Get-TreeHash $script:DataDir) -eq $script:DataBefore) 'the user data directory changed during the full repair'
        }

        Write-Step '5. A refused upgrade keeps the installed version'
        $rollbackDetail = $null
        Invoke-Scenario 'rollback' {
            $exe = Join-Path $script:InstallDir 'ShavinCalendar.exe'
            Assert-Check (Test-Path -LiteralPath $exe) 'there is no installed build to protect'
            $before = Get-TreeHash $script:InstallDir
            $handle = [System.IO.File]::Open($exe, 'Open', 'Read', 'None')
            try {
                $result = Invoke-Setup $SetupPath @('/S', "/D=$script:InstallDir")
            }
            finally {
                $handle.Dispose()
            }
            Copy-SanitizedLog $result.Log 'rollback.log' | Out-Null
            if ($result.ExitCode -eq 0) {
                # Some runners allow the directory rename while a file is open.
                # Do not invent a failure: report the scenario as not testable.
                $script:ScenarioOverride = @{
                    status = 'not-run'
                    detail = 'the runner allowed the directory rename while ShavinCalendar.exe was open, so a refused upgrade could not be simulated (the same build was re-installed)'
                }
                return
            }
            Assert-Check ($result.ExitCode -ne 0) 'a refused upgrade must return a non-zero exit code'
            Assert-Check ((Get-TreeHash $script:InstallDir) -eq $before) 'the installed version is not byte-identical after a refused upgrade'
            Assert-Check (-not (Test-Path -LiteralPath $script:StageDir)) 'the staging directory was left behind after a refused upgrade'
            if (Test-Path -LiteralPath $result.Log) {
                Assert-Check (((Get-Content -LiteralPath $result.Log -Raw) -match 'could not be moved aside') -eq $true) 'the setup log does not name the failing step'
            }
            Assert-Check ((Get-TreeHash $script:DataDir) -eq $script:DataBefore) 'the user data directory changed during the refused upgrade'
        }

        Write-Step '6. Uninstall keeps user data and application settings'
        Invoke-Scenario 'uninstall' {
            $result = Invoke-Uninstaller @('/S')
            Copy-SanitizedLog $result.Log 'uninstall.log' | Out-Null
            Assert-Check ($result.ExitCode -eq 0) ("Uninstall.exe exited with {0}" -f $result.ExitCode)
            Assert-Check (-not (Test-Path -LiteralPath $script:InstallDir)) 'the install directory was not removed'
            Assert-Check (-not (Test-Path -LiteralPath $script:UninstallKeyPs)) 'the uninstall entry was not removed'
            Assert-Check (-not (Test-Path -LiteralPath $script:StartMenuDir)) 'the Start Menu folder was not removed'
            Assert-Check (-not (Test-Path -LiteralPath $script:DesktopShortcut)) 'a desktop shortcut exists after the uninstall'
            Assert-Check ((Get-RegValue $script:AppKeyPs 'DockPosition') -eq 'px1|10|10') 'the uninstall removed an application setting'
            Assert-Check ($null -eq (Get-RegValue $script:AppKeyPs 'InstallDir')) 'the uninstall left the InstallDir value behind'
            Assert-Check ($null -eq (Get-RegValue $script:AppKeyPs 'Version')) 'the uninstall left the Version value behind'
            Assert-Check ((Get-TreeHash $script:DataDir) -eq $script:DataBefore) 'the uninstall touched the user data directory'
        }
    }
}
finally {
    Write-Step 'Cleanup (restore the runner state this run may have touched)'
    $cleanupProblems = [System.Collections.Generic.List[string]]::new()

    if (Test-Path -LiteralPath (Join-Path $script:InstallDir 'Uninstall.exe')) {
        try {
            $location = Get-RegValue $script:UninstallKeyPs 'InstallLocation'
            if ($location -and (Test-UnderPath $location $script:WorkRoot)) {
                Invoke-Setup (Join-Path $script:InstallDir 'Uninstall.exe') @('/S', "/D=$script:InstallDir") | Out-Null
            }
        }
        catch { $cleanupProblems.Add("fallback uninstall: $($_.Exception.Message)") }
    }

    try {
        # The Start Menu folder is a shell folder, not a run directory: it is only
        # removed when it is exactly the one this product owns, then restored.
        if (Test-Path -LiteralPath $script:StartMenuDir) {
            Assert-ShellOwnedPath $script:StartMenuDir
            Remove-Item -LiteralPath $script:StartMenuDir -Recurse -Force -ErrorAction Stop
        }
        if ($startMenuExisted -and (Test-Path -LiteralPath $startMenuBackup)) {
            Move-Item -LiteralPath $startMenuBackup -Destination $script:StartMenuDir
        }
        if ($desktopExisted -and (Test-Path -LiteralPath $desktopBackup) -and -not (Test-Path -LiteralPath $script:DesktopShortcut)) {
            Copy-Item -LiteralPath $desktopBackup -Destination $script:DesktopShortcut -Force
        }
    }
    catch { $cleanupProblems.Add("shell folders: $($_.Exception.Message)") }

    try {
        Restore-RegKey $appKeyBackup $appKeyExisted $script:AppKeyPs
        Restore-RegKey $uninstallKeyBackup $uninstallKeyExisted $script:UninstallKeyPs
    }
    catch { $cleanupProblems.Add("registry keys: $($_.Exception.Message)") }

    try {
        if (Test-Path -LiteralPath $script:RunKeyPs) {
            Remove-ItemProperty -Path $script:RunKeyPs -Name $script:RunValue -ErrorAction SilentlyContinue
        }
    }
    catch { $cleanupProblems.Add("startup entry: $($_.Exception.Message)") }

    try {
        $script:RunValuesAfter = Get-RunValues
        $script:RunValuesRestored = (($script:RunValuesAfter | ConvertTo-Json -Compress) -eq ($runValuesBefore | ConvertTo-Json -Compress))
        if (-not $script:RunValuesRestored) { $cleanupProblems.Add('the unrelated Startup values were not restored') }
    }
    catch { $cleanupProblems.Add("startup comparison: $($_.Exception.Message)") }

    try {
        $script:DataAfter = Get-TreeHash $script:DataDir
        if ($script:DataAfter -ne $script:DataBefore) { $cleanupProblems.Add('the user data directory hash changed') }
    }
    catch { $cleanupProblems.Add("data directory comparison: $($_.Exception.Message)") }

    try {
        $script:DefaultInstallAfter = Get-TreeHash $script:DefaultInstallDir
        if ($script:DefaultInstallAfter -ne $script:DefaultInstallBefore) { $cleanupProblems.Add('the default install directory hash changed') }
    }
    catch { $cleanupProblems.Add("default install directory comparison: $($_.Exception.Message)") }

    if (-not $KeepWorkRoot) {
        try {
            foreach ($dir in @($script:InstallDir, $script:StageDir, $script:BackupDir)) {
                if (Test-Path -LiteralPath $dir) { Remove-SandboxPath $dir }
            }
        }
        catch { $cleanupProblems.Add("run directory removal: $($_.Exception.Message)") }
    }
    if ($script:Results.Count -ne $script:ScenarioIds.Count) {
        $cleanupProblems.Add(("the harness recorded {0} of {1} scenarios" -f $script:Results.Count, $script:ScenarioIds.Count))
    }
    Write-Host ("Data directory: {0}" -f $script:DataAfter)
    foreach ($problem in $cleanupProblems) { Write-Host ("CLEANUP: {0}" -f $problem) -ForegroundColor Red }
    $script:CleanupProblems = $cleanupProblems
}

# ---------------------------------------------------------------------------
# Report
# ---------------------------------------------------------------------------
$tally = [ordered]@{ pass = 0; fail = 0; 'not-run' = 0 }
foreach ($scenario in $script:Results) { $tally[$scenario.status] += 1 }

$cleanupUnsafe = $script:CleanupProblems.Count -gt 0
$resultState = if ($tally.fail -gt 0 -or $cleanupUnsafe) { 'fail' }
elseif ($tally['not-run'] -gt 0) { if ($tally.pass -gt 0) { 'partial' } else { 'not-run' } }
elseif ($tally.pass -eq $script:ScenarioIds.Count) { 'pass' }
else { 'not-run' }

$report = [ordered]@{
    format           = 'shavin-installer-lifecycle'
    version          = 1
    generatedAtUtc   = (Get-Date).ToUniversalTime().ToString('o')
    productVersion   = $script:ProductVersion
    os               = "$($os.Caption) $($os.Version)"
    architecture     = $os.OSArchitecture
    runner           = [ordered]@{
        image    = $(if ($env:ImageOS) { $env:ImageOS } else { 'unknown' })
        workflow = $(if ($env:GITHUB_WORKFLOW) { $env:GITHUB_WORKFLOW } else { 'local' })
        runId    = $(if ($env:GITHUB_RUN_ID) { $env:GITHUB_RUN_ID } else { 'local' })
        commit   = $(if ($env:GITHUB_SHA) { $env:GITHUB_SHA } else { 'unknown' })
    }
    webView2         = $(if ($webView2) { $webView2 } else { '' })
    setup            = [ordered]@{
        tool    = 'makensis'
        version = $(if ($makensis) { [string]$makensis } else { '' })
        name    = (Split-Path $SetupPath -Leaf)
        sha256  = $setupHash
        bytes   = (Get-Item -LiteralPath $SetupPath).Length
    }
    workRoot         = '<work-root>'
    installDir       = (Get-SanitizedText $script:InstallDir)
    isolation        = [ordered]@{
        sandboxed          = $true
        realInstallTouched = ($script:DefaultInstallAfter -ne $script:DefaultInstallBefore)
        userDataTouched    = ($script:DataAfter -ne $script:DataBefore)
        startupRestored    = [bool]$script:RunValuesRestored
    }
    scenarios        = @($script:Results)
    tally            = $tally
    result           = $resultState
    cleanupProblems  = @($script:CleanupProblems)
    notRun           = 'WPF/WebView2 runtime, interactive UI review, Authenticode signing and the manual Windows 10/11 matrix are NOT RUN by this harness.'
}

$reportPath = Join-Path $EvidenceDir 'report.json'
$report | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $reportPath -Encoding UTF8
$textPath = Join-Path $EvidenceDir 'report.txt'
$lines = @(
    'Installer lifecycle smoke (SHV-16)',
    "commit: $($report.runner.commit)",
    "os: $($report.os)",
    "setup: $($report.setup.name) ($($report.setup.bytes) bytes)",
    "webView2: $($report.webView2)",
    "result: $resultState",
    ''
)
foreach ($scenario in $script:Results) {
    $lines += "[{0}] {1}: {2}" -f $scenario.status.ToUpperInvariant(), $scenario.id, $scenario.detail
}
$lines | ForEach-Object { Get-SanitizedText $_ } | Set-Content -LiteralPath $textPath -Encoding UTF8

Write-Step 'Summary'
$script:Results | Format-Table -AutoSize | Out-String | Write-Host
Write-Host ("Report written to {0}" -f $reportPath)
Write-Host ("Result: {0}" -f $resultState)
if ($resultState -eq 'fail') { exit 1 }
exit 0
