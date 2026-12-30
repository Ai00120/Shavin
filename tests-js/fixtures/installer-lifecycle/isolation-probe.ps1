<#
.SYNOPSIS
    Executable probe for the isolation guards of Invoke-InstallerSmoke.ps1.

.DESCRIPTION
    The smoke harness must never write or delete outside its disposable work
    root.  This probe loads the guard functions out of the harness by AST (the
    harness itself only runs on Windows) and checks them with portable paths, so
    the same assertions run on a Linux and a Windows runner.

    Prints one JSON object: every probe name maps to "allowed" or "refused: ...".
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$HarnessPath
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$parseErrors = $null
$tokens = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($HarnessPath, [ref]$tokens, [ref]$parseErrors)
if ($parseErrors.Count -gt 0) {
    throw "Invoke-InstallerSmoke.ps1 does not parse: $($parseErrors[0].Message)"
}

$wanted = @('Get-FullPath', 'Test-UnderPath', 'Assert-SandboxPath', 'Assert-ShellOwnedPath', 'Get-SanitizedText')
$loaded = @{}
foreach ($function in $ast.FindAll({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] }, $true)) {
    if ($wanted -contains $function.Name) {
        . ([scriptblock]::Create($function.Extent.Text))
        $loaded[$function.Name] = $true
    }
}
foreach ($name in $wanted) {
    if (-not $loaded.ContainsKey($name)) { throw "the harness no longer defines the guard $name" }
}

$base = [System.IO.Path]::GetFullPath((Join-Path ([System.IO.Path]::GetTempPath()) ('shavin-isolation-probe-' + [guid]::NewGuid().ToString('N').Substring(0, 6))))
$script:WorkRoot = Join-Path $base 'work'
$script:DataDir = Join-Path $base 'local\ShavinCalendar'
$script:DefaultInstallDir = Join-Path $base 'local\Programs\ShavinCalendar'
$script:StartMenuDir = Join-Path $base 'shell\Shavin Calendar'
$script:DesktopShortcut = Join-Path $base 'shell\Shavin Calendar.lnk'

$script:Probes = [ordered]@{}
function Probe([string]$Name, [scriptblock]$Block) {
    try {
        & $Block
        $script:Probes[$Name] = 'allowed'
    }
    catch {
        $script:Probes[$Name] = "refused: $($_.Exception.Message)"
    }
}

Probe 'inside-work-root' { Assert-SandboxPath (Join-Path $script:WorkRoot 'install-ab12cd34\ShavinCalendar') 'the test install' }
Probe 'sibling-of-work-root' { Assert-SandboxPath (Join-Path $base 'other\ShavinCalendar') 'the test install' }
Probe 'user-data-directory' { Assert-SandboxPath $script:DataDir 'the test install' }
Probe 'inside-user-data-directory' { Assert-SandboxPath (Join-Path $script:DataDir 'Backups') 'the test install' }
Probe 'default-install-directory' { Assert-SandboxPath $script:DefaultInstallDir 'the test install' }
Probe 'drive-of-work-root' { Assert-SandboxPath ([System.IO.Path]::GetPathRoot($script:WorkRoot)) 'the test install' }
Probe 'shell-owned-start-menu' { Assert-ShellOwnedPath $script:StartMenuDir }
Probe 'shell-foreign-folder' { Assert-ShellOwnedPath (Join-Path $base 'shell\Other') }
Probe 'shell-owned-desktop-shortcut' { Assert-ShellOwnedPath $script:DesktopShortcut }

$sanitized = Get-SanitizedText (Join-Path $script:WorkRoot 'install-ab12cd34\ShavinCalendar')
$script:Probes['sanitized-path'] = if ($sanitized -like '*<work-root>*' -and -not $sanitized.Contains($script:WorkRoot)) { 'allowed' } else { "refused: $sanitized" }

$script:Probes | ConvertTo-Json -Compress
