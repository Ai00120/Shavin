<#
.SYNOPSIS
    Windows scenario harness for native window drag and maximize transitions
    (SHV-15).

.DESCRIPTION
    Reproduces the reported sequence - a `Native window drag was refused.
    Code=0000` event together with a rapid Normal/Maximized change - and judges
    the result from the app's own bounded log instead of from a screenshot of
    the frame.

    Two kinds of scenario:

      * Automated: a Win32 command or synthesized pointer input, then a check of
        the log lines the run produced.
      * Assisted: the harness prints the exact gesture, waits for the operator,
        then checks the same log window. These are the gestures that cannot be
        driven reliably from outside the process (a real caption drag, a Snap
        gesture, Win+Up/Win+Down, Alt+Space, a display or DPI change).

    Every log window is checked by node scripts/window-log-check.mjs, the same
    rule set the CI fixtures use, so a run on Windows and a run on Linux are
    judged identically. The log carries state names, result codes and numeric
    geometry only; the harness never reads the calendar document.

    Run this on Windows 10 1809+/Windows 11 x64 in an interactive session (input
    synthesis needs a real desktop). It is NOT part of CI, and a green CI run is
    not evidence for this harness.

.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File scripts\windows\Invoke-WindowScenarios.ps1 `
        -AppPath artifacts\publish\ShavinCalendar.exe

.EXAMPLE
    # Only the automated half, no operator prompts:
    powershell -NoProfile -ExecutionPolicy Bypass -File scripts\windows\Invoke-WindowScenarios.ps1 `
        -AppPath artifacts\publish\ShavinCalendar.exe -SkipAssisted
#>
[CmdletBinding()]
param(
    [string]$AppPath,
    [string]$WorkRoot = (Join-Path $env:TEMP 'ShavinWindowScenarios'),
    [string]$EvidencePath = (Join-Path $env:TEMP 'shavin-window-evidence.json'),
    [string[]]$DpiScales = @('100', '150'),
    # A window that cannot be found in this time is a failed startup, not a
    # scenario result.
    [int]$StartupTimeoutSeconds = 25,
    [switch]$SkipAssisted,
    [switch]$SkipNativeCommands
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$script:Results = New-Object System.Collections.Generic.List[object]
$script:DataDir = Join-Path $env:LOCALAPPDATA 'ShavinCalendar'
# AppPaths.LogPath: %LOCALAPPDATA%\ShavinCalendar\ShavinCalendar.log
$script:LogPath = Join-Path $script:DataDir 'ShavinCalendar.log'
$script:Checker = Join-Path $PSScriptRoot '..\..\scripts\window-log-check.mjs'
$script:Process = $null
$script:Handle = [IntPtr]::Zero

if (-not $AppPath) {
    $AppPath = Join-Path $PSScriptRoot '..\..\artifacts\publish\ShavinCalendar.exe'
}

Add-Type -Namespace ShavinWindow -Name Native -MemberDefinition @'
[StructLayout(LayoutKind.Sequential)]
public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
[DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
[DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);

public static void LeftDown() { mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero); }
public static void LeftUp() { mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero); }
'@

$script:WM_SYSCOMMAND = 0x0112
$script:SC_MINIMIZE = 0xF020
$script:SC_MAXIMIZE = 0xF030
$script:SC_RESTORE = 0xF120

function Write-Step([string]$Message) {
    Write-Host ''
    Write-Host "=== $Message" -ForegroundColor Cyan
}

function Add-Result([string]$Name, [bool]$Passed, [string]$Details) {
    $script:Results.Add([pscustomobject]@{ scenario = $Name; status = $(if ($Passed) { 'PASS' } else { 'FAIL' }); details = $Details })
    $label = if ($Passed) { 'PASS' } else { 'FAIL' }
    $colour = if ($Passed) { 'Green' } else { 'Red' }
    Write-Host ("[{0}] {1}: {2}" -f $label, $Name, $Details) -ForegroundColor $colour
}

function Get-LogLength {
    if (-not (Test-Path -LiteralPath $script:LogPath)) { return 0 }
    return (Get-Item -LiteralPath $script:LogPath).Length
}

# The window of the log one scenario produced. The check runs on the delta, so a
# previous scenario cannot satisfy or fail the next one.
function Get-LogDelta([long]$FromLength) {
    if (-not (Test-Path -LiteralPath $script:LogPath)) { return '' }
    $stream = [System.IO.File]::Open($script:LogPath, 'Open', 'Read', 'ReadWrite')
    try {
        if ($FromLength -gt $stream.Length) { $FromLength = 0 }
        $stream.Seek($FromLength, 'Begin') | Out-Null
        $reader = New-Object System.IO.StreamReader($stream)
        try { return $reader.ReadToEnd() } finally { $reader.Dispose() }
    }
    finally { $stream.Dispose() }
}

function Invoke-LogCheck([string]$Name, [string]$Text, [string[]]$RequiredPatterns) {
    $temp = Join-Path $WorkRoot ("window-{0}.log" -f $Name)
    Set-Content -LiteralPath $temp -Value $Text -Encoding UTF8
    $json = Join-Path $WorkRoot ("window-{0}.json" -f $Name)
    & node $script:Checker $temp --json $json --quiet
    $checkOk = ($LASTEXITCODE -eq 0)
    $report = if (Test-Path -LiteralPath $json) { Get-Content -LiteralPath $json -Raw | ConvertFrom-Json } else { $null }
    $problems = if ($report) { ($report.problems | ConvertTo-Json -Compress -Depth 5) } else { 'no report' }
    $missing = @()
    foreach ($pattern in @($RequiredPatterns)) {
        if ($pattern -and ($Text -notmatch $pattern)) { $missing += $pattern }
    }
    $passed = $checkOk -and ($missing.Count -eq 0)
    $details = if ($passed) { 'no oscillation and no presentation change caused by a refused drag' }
        else { "checkerProblems=$problems missing=$($missing -join ' | ')" }
    Add-Result $Name $passed $details
}

function Get-WindowHandle {
    foreach ($process in Get-Process -Name 'ShavinCalendar' -ErrorAction SilentlyContinue) {
        if ($process.MainWindowHandle -ne [IntPtr]::Zero) { return $process.MainWindowHandle }
    }
    return [IntPtr]::Zero
}

# The dock and the popup are tray surfaces, so the window is found by process
# rather than by "visible top-level window with a title".
function Wait-ForWindow {
    $deadline = (Get-Date).AddSeconds($StartupTimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        $handle = Get-WindowHandle
        if ($handle -ne [IntPtr]::Zero) {
            Start-Sleep -Milliseconds 1500
            return $handle
        }
        Start-Sleep -Milliseconds 250
    }
    return [IntPtr]::Zero
}

function Get-WindowCenter {
    $rect = New-Object ShavinWindow.Native+RECT
    if (-not [ShavinWindow.Native]::GetWindowRect($script:Handle, [ref]$rect)) { return $null }
    return [pscustomobject]@{
        X      = [int](($rect.Left + $rect.Right) / 2)
        Y      = [int](($rect.Top + $rect.Bottom) / 2)
        Width  = $rect.Right - $rect.Left
        Height = $rect.Bottom - $rect.Top
    }
}

function Send-SysCommand([int]$Command) {
    [ShavinWindow.Native]::PostMessage($script:Handle, $script:WM_SYSCOMMAND, [IntPtr]$Command, [IntPtr]::Zero) | Out-Null
    Start-Sleep -Milliseconds 700
}

function Invoke-AssistedScenario([string]$Name, [string]$Instruction, [string[]]$RequiredPatterns) {
    if ($SkipAssisted) {
        Add-Result $Name $false 'NOT RUN (-SkipAssisted)'
        return
    }
    Write-Step "$Name"
    Write-Host $Instruction -ForegroundColor Yellow
    $before = Get-LogLength
    [void](Read-Host 'Perform the gesture, then press Enter (or type n to skip)')
    Start-Sleep -Milliseconds 800
    Invoke-LogCheck $Name (Get-LogDelta $before) $RequiredPatterns
}

# ---------------------------------------------------------------------------
# Preconditions
# ---------------------------------------------------------------------------
if (-not (Test-Path -LiteralPath $AppPath)) { throw "App not found: $AppPath" }
$AppPath = (Resolve-Path -LiteralPath $AppPath).Path
if (-not (Test-Path -LiteralPath $script:Checker)) { throw "Log checker not found: $script:Checker" }
if (-not (Test-Path -LiteralPath $WorkRoot)) { New-Item -ItemType Directory -Path $WorkRoot -Force | Out-Null }

Write-Step 'Environment'
$os = Get-CimInstance Win32_OperatingSystem
$session = (Get-Process -Id $PID).SessionId
Write-Host ("OS: {0} {1} ({2})" -f $os.Caption, $os.Version, $os.OSArchitecture)
Write-Host ("Session: {0}" -f $session)
Write-Host ("App: {0}" -f $AppPath)
Write-Host ("Log: {0}" -f $script:LogPath)
Write-Host ("DPI scales claimed: {0}" -f ($DpiScales -join ', '))
Add-Result 'interactive-session' ($session -ne 0) 'input synthesis needs an interactive desktop session, not session 0'

$origin = Get-Location
try {
    Set-Location -LiteralPath (Split-Path -Parent $AppPath)
    $script:Process = Start-Process -FilePath $AppPath -PassThru
    $script:Handle = Wait-ForWindow
    Add-Result 'app-window-found' ($script:Handle -ne [IntPtr]::Zero) ("handle 0x{0:X}" -f $script:Handle)
    if ($script:Handle -eq [IntPtr]::Zero) { throw 'The application window was not found; no scenario can run.' }

    # -----------------------------------------------------------------------
    Write-Step '1. Native maximize and restore (WM_SYSCOMMAND)'
    if ($SkipNativeCommands) {
        Add-Result 'native-maximize-restore' $false 'NOT RUN (-SkipNativeCommands)'
    }
    else {
        $before = Get-LogLength
        Send-SysCommand $script:SC_MAXIMIZE
        Send-SysCommand $script:SC_RESTORE
        Start-Sleep -Milliseconds 600
        Invoke-LogCheck 'native-maximize-restore' (Get-LogDelta $before) @('Window state changed\. Source=([a-z]+);')
    }

    # -----------------------------------------------------------------------
    Write-Step '2. Minimize and restore'
    if ($SkipNativeCommands) {
        Add-Result 'minimize-restore' $false 'NOT RUN (-SkipNativeCommands)'
    }
    else {
        $before = Get-LogLength
        Send-SysCommand $script:SC_MINIMIZE
        [ShavinWindow.Native]::SetForegroundWindow($script:Handle) | Out-Null
        Send-SysCommand $script:SC_RESTORE
        Start-Sleep -Milliseconds 600
        Invoke-LogCheck 'minimize-restore' (Get-LogDelta $before) @('Minimized=True')
    }

    # -----------------------------------------------------------------------
    Write-Step '3. Island press: a fast gesture must never move the window'
    $center = Get-WindowCenter
    if (-not $center) {
        Add-Result 'island-fast-gesture' $false 'the window rect could not be read'
    }
    else {
        $before = Get-LogLength
        [ShavinWindow.Native]::SetCursorPos($center.X, $center.Y) | Out-Null
        Start-Sleep -Milliseconds 120
        [ShavinWindow.Native]::LeftDown()
        [ShavinWindow.Native]::SetCursorPos($center.X + 20, $center.Y + 12) | Out-Null
        # Release immediately: this is the gesture that used to be refused after
        # the presentation had already been changed.
        [ShavinWindow.Native]::LeftUp()
        Start-Sleep -Milliseconds 900
        Invoke-LogCheck 'island-fast-gesture' (Get-LogDelta $before) @()
    }

    # -----------------------------------------------------------------------
    Write-Step '4. Island drag: a real move is completed and persisted'
    $center = Get-WindowCenter
    if (-not $center) {
        Add-Result 'island-drag-completes' $false 'the window rect could not be read'
    }
    else {
        $before = Get-LogLength
        [ShavinWindow.Native]::SetCursorPos($center.X, $center.Y) | Out-Null
        Start-Sleep -Milliseconds 150
        [ShavinWindow.Native]::LeftDown()
        for ($step = 10; $step -le 120; $step += 10) {
            [ShavinWindow.Native]::SetCursorPos($center.X + $step, $center.Y - [int]($step / 2)) | Out-Null
            Start-Sleep -Milliseconds 40
        }
        [ShavinWindow.Native]::LeftUp()
        Start-Sleep -Milliseconds 1200
        Invoke-LogCheck 'island-drag-completes' (Get-LogDelta $before) @('Native window drag completed\. Moved=(True|False);')
    }

    # -----------------------------------------------------------------------
    # Assisted scenarios: the gestures the report is about and that cannot be
    # driven from outside the process without a fragile coordinate guess.
    Invoke-AssistedScenario 'full-caption-drag' @'
Open the full surface, drag the window by its header, and release.
Expected: one completed drag, no refusal for the same gesture, no repeat warning.
'@ @('Native window drag completed\. Moved=True;|Window state changed\.')
    Invoke-AssistedScenario 'maximized-title-press-release' @'
Maximize the full window, then press the header and release without moving the pointer.
Expected: no refusal followed by a Normal/Maximized round trip.
'@ @()
    Invoke-AssistedScenario 'win-up-down' @'
Press Win+Up (maximize), then Win+Down (restore), then repeat twice with ~200 ms between.
Expected: one Window state changed line per transition and one `Window state is repeating` warning,
because four alternating transitions inside two seconds are the reported oscillation signature.
'@ @('Window state is repeating\.')
    Invoke-AssistedScenario 'alt-space' @'
Press Alt+Space on the full surface, choose Maximize from the system menu, then Restore.
Expected: the same two transitions, attributed to Source=native.
'@ @()
    Invoke-AssistedScenario 'display-or-dpi-change' @'
Change the display scale (Settings > Display > Scale) or unplug/replug a monitor while the full window is open.
Expected: one re-placement, no repeat warning, and the dock/popup keep their saved boxes.
'@ @()
    Invoke-AssistedScenario 'multi-monitor-mixed-dpi' @'
Move the full window between two monitors with different scales, maximize on each, then drag the island across the boundary.
Expected: no refusal burst and no oscillation; the reported box matches the monitor that owns it.
'@ @()
}
catch {
    Add-Result 'harness-error' $false $_.Exception.Message
}
finally {
    if ($script:Process -and -not $script:Process.HasExited) {
        # --quit releases the single-instance handle and the tray icon.
        try {
            Start-Process -FilePath $AppPath -ArgumentList '--quit' -Wait -PassThru | Out-Null
        }
        catch { Write-Host "Could not ask the app to quit: $($_.Exception.Message)" -ForegroundColor Yellow }
        Start-Sleep -Seconds 3
        if (-not $script:Process.HasExited) { $script:Process.Kill() }
    }
    Set-Location -LiteralPath $origin
}

Write-Step 'Summary'
$failures = @($script:Results | Where-Object { $_.status -eq 'FAIL' })
$evidence = [ordered]@{
    scenario     = 'runtime'
    result       = $(if ($failures.Count -eq 0) { 'pass' } else { 'fail' })
    testedAt     = (Get-Date).ToUniversalTime().ToString('o')
    commit       = $(try { (git -C (Join-Path $PSScriptRoot '..\..') rev-parse --short HEAD).Trim() } catch { 'unknown' })
    os           = $os.Caption
    build        = $os.Version
    architecture = $os.OSArchitecture
    dpiScales    = $DpiScales
    webView2     = $(try { (Get-Item 'C:\Program Files (x86)\Microsoft\EdgeWebView\Application\*\msedgewebview2.exe' -ErrorAction SilentlyContinue | Sort-Object Name | Select-Object -Last 1).VersionInfo.ProductVersion } catch { $null })
    app          = $AppPath
    log          = $script:LogPath
    results      = $script:Results
}
$evidence | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $EvidencePath -Encoding UTF8
Write-Host ("Results: {0} total, {1} failed" -f $script:Results.Count, $failures.Count)
Write-Host ("Evidence: {0}" -f $EvidencePath)
Write-Host 'This file is a record of THIS run. Copy it into docs/evidence/windows/ only after a real Windows run, and name the build/commit it describes.'

if ($failures.Count -gt 0) { exit 1 }
