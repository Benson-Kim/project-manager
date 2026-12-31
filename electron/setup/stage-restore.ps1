# Copies the backup a person picked into the restore staging folder, which only administrators
# can write (provision.ps1). Run elevated through the verified bootstrap (elevated-setup.ts).
# The path comes base64 encoded so that no character in it can end up as code.
param(
  [switch] $RequireElevated,
  [string] $DataFolder = '',
  [string] $Name = '',
  [string] $Sha256 = '',
  [string] $SourceBase64 = '',
  [string] $RequesterSid = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2.0

# electron/restore-elevated.ts turns these into messages.
$ExitNotElevated = 10
$ExitRemote = 31
$ExitLinked = 32
$ExitChanged = 33
$ExitStaging = 34
$ExitNotABackup = 35
$ExitCopyFailed = 36

$TrustedSids = @('S-1-5-18', 'S-1-5-32-544')
# Write data, append, write attributes and EA, delete, delete child, change permissions,
# take ownership, generic write and generic all.
$WriteMask = 0x2 -bor 0x4 -bor 0x10 -bor 0x100 -bor 0x40 -bor 0x10000 -bor 0x40000 -bor 0x80000 -bor 0x10000000 -bor 0x40000000

function Stop-Staging([int] $Code) {
  $refusal = New-Object System.Exception "Staging refused ($Code)."
  $refusal.Data['code'] = $Code
  throw $refusal
}

function Assert-ProtectedFolder([string] $Folder, [string] $StopAt, [string[]] $Trusted = $TrustedSids) {
  $current = $Folder
  while ($current -and $current -ne $StopAt) {
    if (-not [IO.Directory]::Exists($current)) { Stop-Staging $ExitStaging }
    if (([IO.File]::GetAttributes($current) -band [IO.FileAttributes]::ReparsePoint) -ne 0) { Stop-Staging $ExitStaging }
    $current = [IO.Path]::GetDirectoryName($current)
  }
  $sidType = [Security.Principal.SecurityIdentifier]
  $acl = [IO.Directory]::GetAccessControl($Folder)
  if ($Trusted -notcontains $acl.GetOwner($sidType).Value) { Stop-Staging $ExitStaging }
  foreach ($rule in $acl.GetAccessRules($true, $true, $sidType)) {
    if ($rule.AccessControlType -ne 'Allow' -or $Trusted -contains $rule.IdentityReference.Value) { continue }
    if (([int] $rule.FileSystemRights -band $WriteMask) -ne 0) { Stop-Staging $ExitStaging }
  }
}

# A volume mounted into a folder is also reported as a junction, and is a disk of this PC.
function Test-VolumeMount([string] $Target) {
  return $Target -match '^(\\\\\?\\|\\\?\?\\)?Volume\{[0-9a-fA-F-]{36}\}\\?$'
}

function Assert-PickedFile([string] $Path) {
  if ($Path -match '^[\\/]{2}') { Stop-Staging $ExitRemote }
  if ($Path -notmatch '^[A-Za-z]:\\[^:*?"<>|]*\.bak$' -or $Path -match '\\\.{1,2}(\\|$)') { Stop-Staging $ExitNotABackup }
  # Asked before the file is touched: reading a network drive would send this sign-in to it.
  $drive = (New-Object IO.DriveInfo $Path.Substring(0, 3)).DriveType.ToString()
  if (@('Fixed', 'Removable', 'CDRom', 'Ram') -notcontains $drive) { Stop-Staging $ExitRemote }
  $chain = New-Object System.Collections.Generic.List[string]
  for ($current = $Path; $current; $current = [IO.Path]::GetDirectoryName($current)) { $chain.Insert(0, $current) }
  # From the drive down, stopping at the first link: nothing is ever read through one.
  foreach ($part in $chain) {
    $item = Get-Item -LiteralPath $part -Force -ErrorAction SilentlyContinue
    if (-not $item) { Stop-Staging $ExitNotABackup }
    # By link type, not the reparse attribute: cloud-synced folders carry that too.
    if (@('SymbolicLink', 'Junction') -notcontains $item.LinkType) { continue }
    if ($item.LinkType -eq 'Junction' -and (Test-VolumeMount "$(@($item.Target)[0])")) { continue }
    Stop-Staging $ExitLinked
  }
  if (-not [IO.File]::Exists($Path)) { Stop-Staging $ExitNotABackup }
}

# The checksum was taken by the person's own process: only the bytes they could read and picked
# are kept, whatever the path leads to by now.
function Copy-Picked([string] $Source, [string] $Destination, [string] $Checksum) {
  $in = $null; $out = $null; $sha = $null; $kept = $false
  try {
    $in = [IO.File]::Open($Source, 'Open', 'Read', 'Read')
    $out = [IO.File]::Open($Destination, 'CreateNew', 'Write', 'None')
    $sha = [Security.Cryptography.SHA256]::Create()
    $buffer = New-Object byte[] 65536
    while (($read = $in.Read($buffer, 0, $buffer.Length)) -gt 0) {
      [void] $sha.TransformBlock($buffer, 0, $read, $null, 0)
      $out.Write($buffer, 0, $read)
    }
    [void] $sha.TransformFinalBlock($buffer, 0, 0)
    if ((([BitConverter]::ToString($sha.Hash)) -replace '-', '') -ine $Checksum) { Stop-Staging $ExitChanged }
    $kept = $true
  } finally {
    if ($sha) { $sha.Dispose() }
    if ($in) { $in.Dispose() }
    if ($out) {
      # Closing writes what is buffered and throws on a full disk: the part copy still goes.
      try { $out.Dispose() }
      catch { $kept = $false; throw }
      finally { if (-not $kept) { [IO.File]::Delete($Destination) } }
    }
  }
}

function Remove-OldCopies([string] $Staging) {
  $cutoff = [DateTime]::UtcNow.AddHours(-1)
  Get-ChildItem -LiteralPath $Staging -Filter 'restore-source_*.bak.tmp' -Force |
    Where-Object { -not $_.PSIsContainer -and $_.LastWriteTimeUtc -lt $cutoff } |
    Remove-Item -Force -ErrorAction SilentlyContinue
}

# Lets the person's own process delete this one copy afterwards. It cannot read or change it.
function Grant-Removal([string] $File, [string] $Sid) {
  if ($Sid -notmatch '^S-1-(5-21(-\d+){4}|12-1(-\d+){4})$') { return }
  $acl = [IO.File]::GetAccessControl($File)
  $account = New-Object Security.Principal.SecurityIdentifier $Sid
  $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($account, 'Delete, ReadAttributes', 'Allow')))
  [IO.File]::SetAccessControl($File, $acl)
}

if ($MyInvocation.InvocationName -eq '.') { return }

$code = 0
try {
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal $identity
  if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { Stop-Staging $ExitNotElevated }
  if (@('Modulus', 'Modulus Beta', 'Project Manager') -notcontains $DataFolder -or
    $Name -notmatch '^restore-source_[0-9a-f]{24}\.bak\.tmp$' -or
    $Sha256 -notmatch '^[0-9a-f]{64}$') { Stop-Staging $ExitCopyFailed }
  $source = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($SourceBase64))
  $programData = [Environment]::GetFolderPath('CommonApplicationData')
  $staging = Join-Path $programData "$DataFolder\Backups\Staging"
  Assert-ProtectedFolder $staging $programData
  Assert-PickedFile $source
  Remove-OldCopies $staging
  $destination = Join-Path $staging $Name
  Copy-Picked $source $destination $Sha256
  # A copy that cannot be removed later is swept by the next restore.
  try { Grant-Removal $destination $RequesterSid } catch { }
} catch {
  $code = $_.Exception.Data['code']
  if (-not $code) { $code = $ExitCopyFailed }
}
exit $code
