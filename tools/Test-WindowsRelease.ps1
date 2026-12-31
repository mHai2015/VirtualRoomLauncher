#Requires -Version 5.1
<#
.SYNOPSIS
Check the exact Windows executable produced by the trusted release workflow.
Run once for each native game entry and once for the extracted Launcher EXE.
Use a SHA-256 certificate fingerprint pinned independently by the publisher.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Executable,
    [Parameter(Mandatory)][ValidatePattern('^[a-fA-F0-9]{64}$')][string]$ExpectedSha256,
    [Parameter(Mandatory)][ValidatePattern('^[a-fA-F0-9]{64}$')][string]$SignerSha256
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($env:OS -ne 'Windows_NT') {
    throw 'Windows Authenticode validation requires a Windows release machine.'
}
$item = Get-Item -LiteralPath $Executable
if ($item.PSIsContainer -or $item.Extension -ne '.exe' -or
    ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint)) {
    throw 'Expected a regular Windows executable.'
}
$hash = (Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash
if ($hash -ne $ExpectedSha256) { throw 'Executable does not match the approved SHA-256.' }
$signature = Get-AuthenticodeSignature -LiteralPath $item.FullName
if ($signature.Status -ne 'Valid' -or $signature.SignatureType -ne 'Authenticode' -or
    -not $signature.SignerCertificate -or -not $signature.TimeStamperCertificate) {
    throw 'A valid embedded Authenticode signature and timestamp are required.'
}
$algorithm = [System.Security.Cryptography.SHA256]::Create()
try {
    $fingerprint = [BitConverter]::ToString($algorithm.ComputeHash($signature.SignerCertificate.RawData)).Replace('-', '')
} finally {
    $algorithm.Dispose()
}
if ($fingerprint -ne $SignerSha256) { throw 'Unexpected release signer.' }
if ((Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash -ne $hash) {
    throw 'Executable changed during verification.'
}
[pscustomobject]@{
    Executable = $item.FullName
    Sha256 = $hash
    Publisher = $signature.SignerCertificate.Subject
    SignerSha256 = $fingerprint
    TimeStamper = $signature.TimeStamperCertificate.Subject
}
