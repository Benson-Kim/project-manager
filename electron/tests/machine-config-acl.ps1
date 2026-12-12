#Requires -Version 5.1
# Real-ACL checks for who can read machine.json. The access rules come from the shipped functions in
# provision.ps1 and are applied to real files in a scratch folder, in the order provision.ps1 uses.
# No local group is created, no service is touched and nothing is written under ProgramData.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 3

function Assert-True([bool] $Condition, [string] $Message) {
  if (-not $Condition) { throw $Message }
}

function Assert-Throws([scriptblock] $Action, [string] $Message) {
  $caught = $null
  try { & $Action } catch { $caught = $_.Exception }
  Assert-True ($null -ne $caught) $Message
  return $caught
}

$provisionPath = (Resolve-Path (Join-Path $PSScriptRoot '..\setup\provision.ps1')).Path
$tokens = $null; $errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($provisionPath, [ref] $tokens, [ref] $errors)
Assert-True ($errors.Count -eq 0) ("Parse errors in ${provisionPath}: " + (($errors | ForEach-Object Message) -join '; '))

class ProvisionError : System.Exception {
  [int] $Code
  ProvisionError([int] $code, [string] $message) : base($message) { $this.Code = $code }
}

foreach ($fnName in @('Assert-ApprovableSid', 'New-ConfigFileSecurity', 'Test-ConfigOpenToEveryone')) {
  $def = $ast.Find({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq $fnName }, $true)
  Assert-True ($null -ne $def) "Missing function $fnName in provision.ps1"
  Invoke-Expression $def.Extent.Text
}
$broad = $ast.Find({ param($node) $node -is [System.Management.Automation.Language.AssignmentStatementAst] -and $node.Left.Extent.Text -eq '$script:BroadSids' }, $true)
Assert-True ($null -ne $broad) 'Missing $script:BroadSids in provision.ps1'
Invoke-Expression $broad.Extent.Text

$sidType = [Security.Principal.SecurityIdentifier]
$script:Me = [Security.Principal.WindowsIdentity]::GetCurrent().User
$elevatedAdmin = (New-Object Security.Principal.WindowsPrincipal ([Security.Principal.WindowsIdentity]::GetCurrent())).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$groupSid = New-Object $sidType 'S-1-5-21-1111111111-2222222222-3333333333-1003'
$approvedSid = 'S-1-5-21-1111111111-2222222222-3333333333-1002'
$ApproveUserSid = ''
$probe = '{"probe":true}'

function Get-SidList($Rules) {
  return ((@($Rules) | ForEach-Object { $_.IdentityReference.Translate($sidType).Value } | Sort-Object) -join ',')
}

function New-RestrictedFile([string] $Dir, [bool] $CheckSharing) {
  $acl = New-ConfigFileSecurity $groupSid
  $acl.SetOwner($script:Me)
  $path = Join-Path $Dir ('machine.' + [guid]::NewGuid().ToString('N') + '.tmp')
  $bytes = (New-Object Text.UTF8Encoding $false).GetBytes($probe)
  $fs = $null
  try {
    $fs = New-Object IO.FileStream($path, [IO.FileMode]::CreateNew, [Security.AccessControl.FileSystemRights]'Write, ReadPermissions, ChangePermissions, TakeOwnership', [IO.FileShare]::None, 4096, [IO.FileOptions]::None)
    if ($CheckSharing) {
      $caught = Assert-Throws { [IO.File]::Open($path, 'Open', 'Read', 'ReadWrite').Dispose() } 'A second reader got in while the file was being created'
      $inner = if ($caught.InnerException) { $caught.InnerException } else { $caught }
      Assert-True ($inner -is [IO.IOException]) "The second reader was refused for the wrong reason: $($inner.GetType().Name)"
    }
    $fs.SetAccessControl($acl)
    $fs.Write($bytes, 0, $bytes.Length)
  } finally {
    if ($fs) { $fs.Dispose() }
  }
  return $path
}

function New-FileWithReaders([string] $Dir, [string[]] $Readers) {
  $path = Join-Path $Dir ('open.' + [guid]::NewGuid().ToString('N') + '.tmp')
  [IO.File]::WriteAllText($path, $probe)
  $acl = New-Object System.Security.AccessControl.FileSecurity
  $acl.SetAccessRuleProtection($true, $false)
  $acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule($script:Me, 'FullControl', 'Allow')))
  foreach ($reader in $Readers) {
    $acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule((New-Object $sidType $reader), 'ReadAndExecute', 'Allow')))
  }
  [IO.File]::SetAccessControl($path, $acl)
  return $path
}

function Remove-Scratch([string] $Dir) {
  foreach ($file in @(Get-ChildItem -LiteralPath $Dir -Force -ErrorAction SilentlyContinue)) {
    try {
      $regrant = New-Object System.Security.AccessControl.FileSecurity
      $regrant.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule($script:Me, 'FullControl', 'Allow')))
      [IO.File]::SetAccessControl($file.FullName, $regrant)
    } catch { }
  }
  Remove-Item -LiteralPath $Dir -Recurse -Force -ErrorAction SilentlyContinue
  if (Test-Path -LiteralPath $Dir) { Write-Warning "Could not remove the scratch folder $Dir" }
}

$scratch = Join-Path ([IO.Path]::GetTempPath()) ('modulus-acl-' + [guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $scratch
try {
  # 1. Which accounts may be approved ---------------------------------------
  Assert-ApprovableSid ''
  Assert-ApprovableSid 'S-1-5-21-1111111111-2222222222-3333333333-1000'
  Assert-ApprovableSid $approvedSid
  $refused = @($script:BroadSids) + @(
    'S-1-5-21-1-2-3',
    'S-1-5-21-1-2-3-4-5',
    'S-1-5-21-1-2-3-500',
    'S-1-5-21-1-2-3-501',
    'S-1-5-21-1-2-3-999',
    'S-1-5-21-1-2-3-99999999999999999999',
    'S-1-12-1-1-2-3-4',
    'S-1-5-18',
    'not-a-sid'
  )
  foreach ($sid in $refused) {
    $error50 = Assert-Throws { Assert-ApprovableSid $sid } "Account $sid must be refused"
    Assert-True (($error50 -is [ProvisionError]) -and ($error50.Code -eq 50)) "Account $sid was refused with the wrong error"
  }
  foreach ($sid in @('S-1-1-0', 'S-1-5-32-545', 'S-1-5-11', 'S-1-5-4')) {
    Assert-True ($sid -in $script:BroadSids) "$sid must be one of the broad groups"
  }

  # 2. The rules the file is given ------------------------------------------
  $ApproveUserSid = ''
  $acl = New-ConfigFileSecurity $groupSid
  Assert-True $acl.AreAccessRulesProtected 'The file must not inherit anything from ProgramData'
  Assert-True ($acl.GetOwner($sidType).Value -eq 'S-1-5-32-544') 'The file must be owned by Administrators'
  $expected = (@('S-1-5-18', 'S-1-5-32-544', $groupSid.Value) | Sort-Object) -join ','
  Assert-True ((Get-SidList $acl.GetAccessRules($true, $true, $sidType)) -eq $expected) 'Without an approved user only SYSTEM, Administrators and the group may have a rule'

  $ApproveUserSid = $approvedSid
  $acl = New-ConfigFileSecurity $groupSid
  $expected = (@('S-1-5-18', 'S-1-5-32-544', $groupSid.Value, $approvedSid) | Sort-Object) -join ','
  Assert-True ((Get-SidList $acl.GetAccessRules($true, $true, $sidType)) -eq $expected) 'The approved user must get a rule of their own next to the group'
  $changing = [Security.AccessControl.FileSystemRights]'WriteData, AppendData, WriteExtendedAttributes, WriteAttributes, Delete, DeleteSubdirectoriesAndFiles, ChangePermissions, TakeOwnership'
  foreach ($rule in $acl.GetAccessRules($true, $true, $sidType)) {
    $sid = $rule.IdentityReference.Value
    Assert-True ($rule.AccessControlType -eq 'Allow') "Rule for $sid must be an allow rule"
    if ($sid -in @($groupSid.Value, $approvedSid)) {
      Assert-True (($rule.FileSystemRights -band $changing) -eq 0) "$sid must only be able to read the file"
      Assert-True (($rule.FileSystemRights -band [Security.AccessControl.FileSystemRights]::ReadData) -ne 0) "$sid must be able to read the file"
    } else {
      Assert-True (($rule.FileSystemRights -band [Security.AccessControl.FileSystemRights]::FullControl) -eq [Security.AccessControl.FileSystemRights]::FullControl) "$sid must have full control"
    }
  }
  foreach ($sid in $script:BroadSids) {
    Assert-True (-not (Get-SidList $acl.GetAccessRules($true, $true, $sidType)).Contains($sid)) "$sid must not appear in the rules"
  }

  # 3. A file written the way provision.ps1 writes it ------------------------
  $ApproveUserSid = $approvedSid
  $written = New-RestrictedFile $scratch $true
  $applied = Get-Acl -LiteralPath $written
  Assert-True $applied.AreAccessRulesProtected 'The written file must not inherit rules'
  Assert-True (@($applied.Access | Where-Object { $_.IsInherited }).Count -eq 0) 'The written file must carry no inherited rule'
  Assert-True ((Get-SidList $applied.Access) -eq $expected) 'The written file must carry exactly the intended rules'
  Assert-True (-not (Test-ConfigOpenToEveryone $written)) 'A file with the intended rules must not count as open to everyone'
  if ($elevatedAdmin) {
    Write-Host 'Skipped: the read-denied check needs a shell that is not an elevated administrator.'
  } else {
    $denied = Assert-Throws { [IO.File]::ReadAllText($written) } 'A user without a rule must not be able to read the file'
    $inner = if ($denied.InnerException) { $denied.InnerException } else { $denied }
    Assert-True ($inner -is [UnauthorizedAccessException]) "The read was refused for the wrong reason: $($inner.GetType().Name)"
  }

  # 4. The approved user reads the file at once, without signing out ---------
  $ApproveUserSid = $script:Me.Value
  $readable = New-RestrictedFile $scratch $false
  Assert-True ([IO.File]::ReadAllText($readable) -eq $probe) 'The approved user must be able to read the file straight away'

  # 5. A file that was open to every local user is recognised ----------------
  foreach ($sid in $script:BroadSids) {
    $open = New-FileWithReaders $scratch @($sid)
    Assert-True (Test-ConfigOpenToEveryone $open) "A file readable by $sid must count as open to everyone"
  }
  $tight = New-FileWithReaders $scratch @($groupSid.Value, $approvedSid)
  Assert-True (-not (Test-ConfigOpenToEveryone $tight)) 'A file readable only by named accounts must not count as open'
  Assert-True (-not (Test-ConfigOpenToEveryone $tight @($groupSid.Value, $approvedSid, $script:Me.Value))) 'A file matching AllowedSids must pass strict ACL check'
  $rogue = New-FileWithReaders $scratch @($groupSid.Value, 'S-1-5-21-1111111111-2222222222-3333333333-1099')
  Assert-True (Test-ConfigOpenToEveryone $rogue @($groupSid.Value, $approvedSid, $script:Me.Value)) 'A file readable by an unexpected account outside AllowedSids must fail closed'
  $denyUsers = New-FileWithReaders $scratch @()
  $denyAcl = New-Object System.Security.AccessControl.FileSecurity
  $denyAcl.SetAccessRuleProtection($true, $false)
  $denyAcl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule($script:Me, 'FullControl', 'Allow')))
  $denyAcl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule((New-Object $sidType 'S-1-5-32-545'), 'ReadAndExecute', 'Deny')))
  [IO.File]::SetAccessControl($denyUsers, $denyAcl)
  Assert-True (-not (Test-ConfigOpenToEveryone $denyUsers)) 'A rule that denies Users must not count as access for Users'
  Assert-True (Test-ConfigOpenToEveryone (Join-Path $scratch 'missing.json')) 'A file whose rules cannot be read must count as open (fail closed)'
} finally {
  Remove-Scratch $scratch
}

Write-Host 'machine.json access checks passed.'
