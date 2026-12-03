#Requires -Version 5.1
<#
.SYNOPSIS
  Removes a Project Manager copy installed "for all users" (C:\Program Files).

.DESCRIPTION
  Versions before 1.0.0 were installed for all users, which made every update
  ask for administrator approval. From 1.0.0 the app is installed per user;
  the installer (build-resources/installer.nsh) calls this script once to
  remove the old copy so only the new one remains.

  Keeps all data: the database, its backups, machine.json and the user's
  settings are not touched (the uninstaller runs with /KEEP_APP_DATA).
  Runs elevated via the installer's verified staging bootstrap, or asks for
  administrator approval itself only when invoked from an administrator-owned
  folder.

  Exit codes: 0 removed or nothing to remove | 10 not elevated / untrusted |
              11 administrator approval declined |
              other = the uninstaller's exit code, or 1 for an unexpected error
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)] [string] $InstallDir,
  [switch] $RequireElevated
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 3

$SysDir = [Environment]::GetFolderPath('System')
$WinDir = [Environment]::GetFolderPath('Windows')
$env:PSModulePath = Join-Path $SysDir 'WindowsPowerShell\v1.0\Modules'
$env:PATH = "$SysDir;$WinDir"
$PowerShellExe = Join-Path $SysDir 'WindowsPowerShell\v1.0\powershell.exe'

function Assert-NoReparsePoint([string] $Path) {
  if (-not $Path) { return }
  $cur = ([IO.Path]::GetFullPath($Path)).TrimEnd('\')
  $driveRoot = ([IO.Path]::GetPathRoot($cur)).TrimEnd('\')
  while ($cur -and $cur -ne $driveRoot) {
    $attrs = $null
    try {
      $attrs = [IO.File]::GetAttributes($cur)
    } catch [IO.FileNotFoundException], [IO.DirectoryNotFoundException] {
      $attrs = $null
    }
    if ($null -ne $attrs -and (($attrs -band [IO.FileAttributes]::ReparsePoint) -ne 0)) {
      throw "Refusing NTFS reparse point at '$cur'."
    }
    $parent = Split-Path -Parent $cur
    if (-not $parent -or $parent -eq $cur) { break }
    $cur = $parent.TrimEnd('\')
  }
}

function Test-TrustedAdminOwner([string] $Path) {
  if (-not $Path) { return $false }
  if (-not ([IO.Directory]::Exists($Path) -or [IO.File]::Exists($Path))) { return $false }
  try {
    $ownerSid = (Get-Acl -LiteralPath $Path).GetOwner([Security.Principal.SecurityIdentifier]).Value
    return $ownerSid -in @('S-1-5-18', 'S-1-5-32-544')
  } catch {
    return $false
  }
}

function Test-AllowedInstallDir([string] $Candidate) {
  if (-not $Candidate) { return $null }
  try {
    $full = ([IO.Path]::GetFullPath($Candidate)).TrimEnd('\')
  } catch {
    return $null
  }
  $roots = @(
    [Environment]::GetFolderPath('ProgramFiles'),
    [Environment]::GetFolderPath('ProgramFilesX86')
  ) | Where-Object { $_ } | Select-Object -Unique
  foreach ($root in $roots) {
    $allowed = ([IO.Path]::GetFullPath((Join-Path $root 'Project Manager'))).TrimEnd('\')
    if ($full.Equals($allowed, [StringComparison]::OrdinalIgnoreCase)) {
      return $full
    }
  }
  return $null
}

function New-AdminOnlyTempDir([string] $Prefix) {
  $baseDir = Join-Path $WinDir 'Temp'
  Assert-NoReparsePoint $baseDir
  $dir = Join-Path $baseDir ($Prefix + '-' + [guid]::NewGuid().ToString('N'))
  if ([IO.Directory]::Exists($dir) -or [IO.File]::Exists($dir)) {
    throw "Temporary directory already exists: '$dir'."
  }
  $acl = New-Object System.Security.AccessControl.DirectorySecurity
  $acl.SetAccessRuleProtection($true, $false)
  $acl.SetOwner((New-Object System.Security.Principal.SecurityIdentifier 'S-1-5-32-544'))
  foreach ($sid in @('S-1-5-18', 'S-1-5-32-544')) {
    $id = New-Object System.Security.Principal.SecurityIdentifier $sid
    $acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule(
      $id, 'FullControl', 'ContainerInherit, ObjectInherit', 'None', 'Allow')))
  }
  [void][IO.Directory]::CreateDirectory($dir, $acl)
  Assert-NoReparsePoint $dir
  return $dir
}

$canonicalDir = Test-AllowedInstallDir $InstallDir
if (-not $canonicalDir) {
  exit 1
}
if (-not (Test-Path -LiteralPath $canonicalDir -PathType Container)) {
  exit 0
}
try {
  Assert-NoReparsePoint $canonicalDir
  if (-not (Test-TrustedAdminOwner $canonicalDir)) { exit 1 }
} catch {
  exit 1
}

$uninstaller = Join-Path $canonicalDir 'Uninstall Project Manager.exe'
if (-not (Test-Path -LiteralPath $uninstaller -PathType Leaf)) { exit 0 }
try {
  Assert-NoReparsePoint $uninstaller
  if (-not (Test-TrustedAdminOwner $uninstaller)) { exit 1 }
  $sig = Get-AuthenticodeSignature -LiteralPath $uninstaller
  if ($sig.Status -ne 'Valid' -or $null -eq $sig.SignerCertificate) { exit 1 }
} catch {
  exit 1
}

$principal = New-Object Security.Principal.WindowsPrincipal ([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  if ($RequireElevated) {
    exit 10
  }
  $scriptDir = Split-Path -Parent $PSCommandPath
  try {
    Assert-NoReparsePoint $PSCommandPath
    if (-not (Test-TrustedAdminOwner $scriptDir) -or -not (Test-TrustedAdminOwner $PSCommandPath)) {
      exit 10
    }
  } catch {
    exit 10
  }
  $q = { param([string] $v) "'" + ($v -replace "'", "''") + "'" }
  $elevatedCmd = @(
    "`$ErrorActionPreference = 'Stop'",
    "`$sys = [Environment]::GetFolderPath('System')",
    "`$win = [Environment]::GetFolderPath('Windows')",
    "`$env:PSModulePath = Join-Path `$sys 'WindowsPowerShell\v1.0\Modules'",
    "`$env:PATH = `"`$sys;`$win`"",
    "`$ps = Join-Path `$sys 'WindowsPowerShell\v1.0\powershell.exe'",
    "& `$ps @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', $(& $q $PSCommandPath), '-RequireElevated', '-InstallDir', $(& $q $canonicalDir))",
    'exit $LASTEXITCODE'
  ) -join "`n"
  $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($elevatedCmd))
  try {
    $p = Start-Process -FilePath $PowerShellExe `
      -ArgumentList "-NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand $encoded" `
      -Verb RunAs -Wait -PassThru -WindowStyle Hidden
  } catch {
    exit 11 # administrator approval declined
  }
  exit $p.ExitCode
}

$tempDir = $null
try {
  $tempDir = New-AdminOnlyTempDir 'MRem'
  $copy = Join-Path $tempDir 'uninstaller.exe'
  $in = [IO.File]::Open($uninstaller, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
  $out = [IO.File]::Open($copy, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
  try {
    $in.CopyTo($out)
  } finally {
    $out.Dispose()
    $in.Dispose()
  }
  Assert-NoReparsePoint $copy
  $copySig = Get-AuthenticodeSignature -LiteralPath $copy
  if ($copySig.Status -ne 'Valid' -or $null -eq $copySig.SignerCertificate) { exit 1 }

  $p = Start-Process -FilePath $copy -ArgumentList "/S /KEEP_APP_DATA /allusers _?=$canonicalDir" -Wait -PassThru -WorkingDirectory $tempDir
  if ($p.ExitCode -ne 0) { exit $p.ExitCode }

  if (Test-Path -LiteralPath $canonicalDir) {
    Assert-NoReparsePoint $canonicalDir
    $reparseChildren = @(Get-ChildItem -LiteralPath $canonicalDir -Recurse -Force -Attributes ReparsePoint -ErrorAction SilentlyContinue)
    if ($reparseChildren.Count -gt 0) { exit 1 }
    Remove-Item -LiteralPath $canonicalDir -Recurse -Force -ErrorAction SilentlyContinue
  }
  exit 0
} catch {
  exit 1
} finally {
  if ($tempDir -and (Test-Path -LiteralPath $tempDir)) {
    Remove-Item -LiteralPath $tempDir -Recurse -Force -ErrorAction SilentlyContinue
  }
}
