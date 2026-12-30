<#
.SYNOPSIS
    Authenticode signing and verification for the release packaging job (SHV-17).

.DESCRIPTION
    Signs the published binaries and the compiled Setup.exe with a PFX that comes
    only from two repository/environment secrets, verifies every file with
    `signtool verify /pa /all`, and writes a machine-readable verification record
    to artifacts/signing/signature-verification.json.

    The record is the only thing the release manifest and `release-gate.mjs` read,
    so nothing in this repository has to trust a hand-written "signed: true".

    Rules enforced here:
      * the PFX is decoded to $env:RUNNER_TEMP under a random name, imported into
        the per-user store and deleted again before the first signature, so the
        passphrase never reaches a command line, a file that outlives the import
        or the log; the imported certificate is removed in the finally block and
        signing selects it by thumbprint;
      * nothing is signed when either secret is absent, so a preview build stays
        honestly unsigned;
      * -RequireSigning makes a missing, incomplete, expired or failing
        certificate a hard failure instead of an unsigned build;
      * every artifact is re-hashed after signing, so the recorded SHA-256 is the
        digest of the exact bytes the release ships.

    This script proves a signature was produced and verified on the runner. It is
    not runtime, interactive or manual-user-machine evidence, and it runs only in
    the protected `release-windows` packaging workflow.

.EXAMPLE
    pwsh -NoProfile -File scripts/windows/Invoke-AuthenticodeSigning.ps1
    pwsh -NoProfile -File scripts/windows/Invoke-AuthenticodeSigning.ps1 -RequireSigning
#>
[CmdletBinding()]
param(
    [string]$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path,
    [string]$PublishDir = 'artifacts/publish/win-x64',
    [string]$InstallerDir = 'artifacts/installer',
    [string]$EvidencePath = 'artifacts/signing/signature-verification.json',
    [string]$TimestampAuthority = 'http://timestamp.digicert.com',
    [switch]$RequireSigning
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$script:EvidenceFormat = 'shavin-signature-verification'
$script:EvidenceVersion = 1
$script:DigestAlgorithm = 'SHA256'
# Same policy list as REQUIRED_SIGNED_ARTIFACTS in Web/js/core/signing.js.
$script:Targets = @(
    @{ Role = 'app'; Location = $PublishDir; Name = 'ShavinCalendar.exe' },
    @{ Role = 'app-assembly'; Location = $PublishDir; Name = 'ShavinCalendar.dll' },
    @{ Role = 'core-assembly'; Location = $PublishDir; Name = 'ShavinCalendar.Core.dll' },
    @{ Role = 'setup'; Location = $InstallerDir; Name = $null }
)

function Get-SigntoolPath {
    $candidates = @()
    foreach ($kitsRoot in @(${env:ProgramFiles(x86)}, $env:ProgramFiles)) {
        if (-not $kitsRoot) { continue }
        $bin = Join-Path $kitsRoot 'Windows Kits\10\bin'
        if (Test-Path $bin) {
            $candidates += Get-ChildItem -Path $bin -Directory |
                Sort-Object Name -Descending |
                ForEach-Object { Join-Path $_.FullName 'x64\signtool.exe' } |
                Where-Object { Test-Path $_ }
        }
    }
    $candidates += Get-ChildItem -Path (Join-Path $env:SystemDrive 'Program Files*\Windows Kits\10\bin') `
        -Filter signtool.exe -Recurse -ErrorAction SilentlyContinue |
        Where-Object { $_.FullName -match '\\x64\\' } | Select-Object -ExpandProperty FullName
    if (-not $candidates -or $candidates.Count -eq 0) { return $null }
    return @($candidates)[0]
}

function Resolve-TargetFiles {
    $resolved = @()
    foreach ($target in $script:Targets) {
        $directory = Join-Path $Root $target.Location
        if (-not (Test-Path $directory)) { continue }
        if ($target.Name) {
            $file = Join-Path $directory $target.Name
            if (Test-Path $file) {
                $resolved += [pscustomobject]@{ Role = $target.Role; File = (Resolve-Path $file).Path }
            }
            continue
        }
        $setups = @(Get-ChildItem -Path $directory -Filter '*-Setup.exe' -File -ErrorAction SilentlyContinue)
        if ($setups.Count -eq 1) {
            $resolved += [pscustomobject]@{ Role = $target.Role; File = $setups[0].FullName }
        }
    }
    return $resolved
}

function Get-FileSha256([string]$Path) {
    return (Get-FileHash -Path $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Get-CertificateThumbprintSha256($Certificate) {
    if (-not $Certificate) { return $null }
    $hash = $Certificate.GetCertHash([System.Security.Cryptography.HashAlgorithmName]::SHA256)
    return ([System.BitConverter]::ToString($hash) -replace '-', '').ToLowerInvariant()
}

function Get-RelativePath([string]$Path) {
    $rootFull = (Resolve-Path $Root).Path.TrimEnd('\', '/')
    $relative = $Path.Substring($rootFull.Length).TrimStart('\', '/')
    return ($relative -replace '\\', '/')
}

function Write-Evidence($Evidence) {
    $absolute = Join-Path $Root $EvidencePath
    New-Item -ItemType Directory -Force -Path (Split-Path $absolute -Parent) | Out-Null
    $json = $Evidence | ConvertTo-Json -Depth 10
    [System.IO.File]::WriteAllText($absolute, $json + [Environment]::NewLine, (New-Object System.Text.UTF8Encoding($false)))
    Write-Output "Verification record: $EvidencePath"
}

function New-EvidenceObject([bool]$Configured, [string]$Reason) {
    return [ordered]@{
        format = $script:EvidenceFormat
        version = $script:EvidenceVersion
        generatedAt = (Get-Date).ToUniversalTime().ToString('o')
        commit = $env:GITHUB_SHA
        certificateConfigured = $Configured
        reason = $Reason
        digestAlgorithm = $script:DigestAlgorithm
        timestampAuthority = $TimestampAuthority
        signTool = $script:SignToolVersion
        artifacts = @()
    }
}

$script:SignToolVersion = $null
$pfxPath = $null
$importedThumbprint = $null

try {
    $resolved = @(Resolve-TargetFiles)
    if ($resolved.Count -eq 0) {
        throw 'No signing target was found. Build the publish tree and the installer first.'
    }

    $pfxBase64 = $env:AUTHENTICODE_PFX_BASE64
    $pfxPassword = $env:AUTHENTICODE_PFX_PASSWORD
    $configured = [bool]($pfxBase64 -and $pfxPassword)
    $partial = [bool](($pfxBase64 -and -not $pfxPassword) -or ($pfxPassword -and -not $pfxBase64))

    $signtool = Get-SigntoolPath
    if ($signtool) {
        $script:SignToolVersion = [string](& $signtool /? 2>&1 | Select-Object -First 1)
    }

    if (-not $configured) {
        $reason = if ($partial) { 'secrets-incomplete' } else { 'secrets-missing' }
        $evidence = New-EvidenceObject $false $reason
        foreach ($item in $resolved) {
            $evidence.artifacts += [ordered]@{
                format = $script:EvidenceFormat
                version = $script:EvidenceVersion
                role = $item.Role
                name = (Split-Path $item.File -Leaf)
                path = (Get-RelativePath $item.File)
                sha256 = (Get-FileSha256 $item.File)
                status = 'unsigned'
                digestAlgorithm = $script:DigestAlgorithm
            }
        }
        Write-Evidence $evidence
        if ($RequireSigning) {
            Write-Error "Signing is required for this release but the PFX secret is $reason. Refusing to produce an unsigned stable build."
            exit 1
        }
        Write-Output "Signing skipped ($reason): this build stays an unsigned developer preview."
        exit 0
    }

    if (-not $signtool) {
        throw 'signtool.exe was not found in the Windows SDK. The runner image must provide it.'
    }

    $pfxPath = Join-Path $env:RUNNER_TEMP ("shavin-signing-" + [guid]::NewGuid().ToString('N') + '.pfx')
    [System.IO.File]::WriteAllBytes($pfxPath, [System.Convert]::FromBase64String($pfxBase64))

    # Import once and delete the file straight away: signing then selects the
    # certificate by thumbprint, so the passphrase is never an argument of a
    # child process and the decoded PFX lives for milliseconds.
    $secure = ConvertTo-SecureString -String $pfxPassword -AsPlainText -Force
    $certificate = Import-PfxCertificate -FilePath $pfxPath -CertStoreLocation 'Cert:\CurrentUser\My' -Password $secure
    $importedThumbprint = $certificate.Thumbprint
    Remove-Item -Path $pfxPath -Force -ErrorAction SilentlyContinue
    $pfxPath = $null
    $expired = $certificate.NotAfter.ToUniversalTime() -lt (Get-Date).ToUniversalTime()
    if ($expired) {
        Write-Output "The configured certificate expired on $($certificate.NotAfter.ToUniversalTime().ToString('o'))."
    }

    $evidence = New-EvidenceObject $true 'secrets-present'
    $failures = @()
    foreach ($item in $resolved) {
        $record = [ordered]@{
            format = $script:EvidenceFormat
            version = $script:EvidenceVersion
            role = $item.Role
            name = (Split-Path $item.File -Leaf)
            path = (Get-RelativePath $item.File)
            status = 'error'
            digestAlgorithm = $script:DigestAlgorithm
        }

        & $signtool sign /fd $script:DigestAlgorithm /sha1 $importedThumbprint `
            /tr $TimestampAuthority /td $script:DigestAlgorithm $item.File 2>&1 | Out-Null
        $signCode = $LASTEXITCODE

        if ($signCode -ne 0) {
            $record.status = if ($expired) { 'expired' } else { 'error' }
            $record.error = 'signtool-sign-failed'
            Write-Output "signtool sign failed for $($record.name) (exit $signCode)."
            $failures += $record.name
        } else {
            $verifyOutput = & $signtool verify /pa /all $item.File 2>&1
            $verifyCode = $LASTEXITCODE
            $signature = Get-AuthenticodeSignature -FilePath $item.File
            $timestamped = $null -ne $signature.TimeStamperCertificate
            if ($verifyCode -eq 0 -and $signature.Status -eq 'Valid' -and $timestamped -and -not $expired) {
                $record.status = 'valid'
            } elseif ($expired) {
                $record.status = 'expired'
            } elseif ($signature.Status -eq 'NotSigned') {
                $record.status = 'unsigned'
            } else {
                $record.status = 'invalid'
            }
            if ($signature.SignerCertificate) {
                $record.signer = [ordered]@{
                    subject = $signature.SignerCertificate.Subject
                    issuer = $signature.SignerCertificate.Issuer
                    thumbprintSha256 = Get-CertificateThumbprintSha256 $signature.SignerCertificate
                    notBefore = $signature.SignerCertificate.NotBefore.ToUniversalTime().ToString('o')
                    notAfter = $signature.SignerCertificate.NotAfter.ToUniversalTime().ToString('o')
                }
            }
            $record.timestamp = if ($timestamped) {
                [ordered]@{
                    status = 'valid'
                    authority = $TimestampAuthority
                    time = $signature.TimeStamperCertificate.NotBefore.ToUniversalTime().ToString('o')
                }
            } else {
                [ordered]@{ status = 'missing'; authority = $TimestampAuthority; time = $null }
            }
            $record.verifyOutput = ($verifyOutput | Out-String).Trim() -replace '\r?\n', ' | '
            if ($record.status -ne 'valid') { $failures += $record.name }
        }

        $record.sha256 = Get-FileSha256 $item.File
        $evidence.artifacts += $record
    }

    $evidence.signedCount = @($evidence.artifacts | Where-Object { $_.status -eq 'valid' }).Count
    $evidence.failedCount = $failures.Count
    Write-Evidence $evidence

    if ($failures.Count -gt 0) {
        Write-Error "Authenticode verification did not succeed for: $($failures -join ', ')."
        exit 1
    }
    Write-Output "Signed and verified $($evidence.signedCount) artifact(s)."
    exit 0
}
catch {
    Write-Error "Signing step failed: $($_.Exception.Message)"
    exit 1
}
finally {
    if ($pfxPath -and (Test-Path $pfxPath)) {
        Remove-Item -Path $pfxPath -Force -ErrorAction SilentlyContinue
    }
    if ($importedThumbprint) {
        Remove-Item -Path "Cert:\CurrentUser\My\$importedThumbprint" -Force -ErrorAction SilentlyContinue
    }
}
