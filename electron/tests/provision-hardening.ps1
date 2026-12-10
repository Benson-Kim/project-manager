#Requires -Version 5.1
# Security regression checks for provision.ps1 and remove-all-users-install.ps1.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 3

function Assert-True([bool] $Condition, [string] $Message) {
  if (-not $Condition) { throw $Message }
}

$provisionPath = (Resolve-Path (Join-Path $PSScriptRoot '..\setup\provision.ps1')).Path
$removePath = (Resolve-Path (Join-Path $PSScriptRoot '..\setup\remove-all-users-install.ps1')).Path

# 1. AST parse checks -------------------------------------------------------
foreach ($path in @($provisionPath, $removePath)) {
  $tokens = $null; $errors = $null
  $null = [System.Management.Automation.Language.Parser]::ParseFile($path, [ref] $tokens, [ref] $errors)
  Assert-True ($errors.Count -eq 0) ("Parse errors in ${path}: " + (($errors | ForEach-Object Message) -join '; '))
}

$provisionText = Get-Content -LiteralPath $provisionPath -Raw -Encoding UTF8
$removeText = Get-Content -LiteralPath $removePath -Raw -Encoding UTF8

Assert-True ($provisionText.Contains("GetFolderPath('System')")) 'provision.ps1 must resolve System32 via Environment.GetFolderPath'
Assert-True ($provisionText.Contains("GetFolderPath('CommonApplicationData')")) 'provision.ps1 must resolve ProgramData via Environment.GetFolderPath'
Assert-True ($provisionText.Contains("WindowsPowerShell\v1.0\Modules")) 'provision.ps1 must lock PSModulePath'
Assert-True ($provisionText.Contains('$ExpectedSqlSha256')) 'provision.ps1 must support ExpectedSqlSha256'
Assert-True ($provisionText.Contains('$ExpectedCertSha256')) 'provision.ps1 must support ExpectedCertSha256'
Assert-True ($provisionText.Contains('$RequireElevated')) 'provision.ps1 must support RequireElevated'
Assert-True (-not $provisionText.Contains('PMSqlSetup')) 'provision.ps1 must never use fixed C:\Windows\Temp\PMSqlSetup'
Assert-True (-not $provisionText.Contains('/SECURITYMODE=SQL')) 'provision.ps1 must not pass /SECURITYMODE=SQL on SETUP.EXE CLI'
Assert-True (-not $provisionText.Contains('/SAPWD')) 'provision.ps1 must not pass /SAPWD on SETUP.EXE CLI'
Assert-True (-not $provisionText.Contains('$installingUser')) 'provision.ps1 must not add $installingUser to SQL sysadmin'
Assert-True ($provisionText.Contains("Ole Automation Procedures', 0")) 'provision.ps1 must disable Ole Automation Procedures'
Assert-True ($provisionText.Contains("clr enabled', 0")) 'provision.ps1 must disable clr enabled'
Assert-True ($provisionText.Contains("show advanced options', 0")) 'provision.ps1 must reset show advanced options to 0'
Assert-True ($provisionText.Contains('Modulus-SQL-BlockInbound-$InstanceName-$Port')) 'provision.ps1 must scope firewall rule by instance and port'

Assert-True ($removeText.Contains("GetFolderPath('System')")) 'remove-all-users-install.ps1 must resolve System32 via Environment.GetFolderPath'
Assert-True ($removeText.Contains("GetFolderPath('ProgramFiles')")) 'remove-all-users-install.ps1 must validate against ProgramFiles'
Assert-True ($removeText.Contains('$RequireElevated')) 'remove-all-users-install.ps1 must support RequireElevated'
Assert-True (-not $removeText.Contains('GetTempPath()')) 'remove-all-users-install.ps1 must never copy uninstaller to user %TEMP%'
Assert-True (-not $removeText.Contains('pm-old-uninstaller')) 'remove-all-users-install.ps1 must not use predictable temp exe name'

# 2. Load helper definitions from provision.ps1 -----------------------------
$tokens = $null; $errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($provisionPath, [ref] $tokens, [ref] $errors)

class ProvisionError : System.Exception {
  [int] $Code
  ProvisionError([int] $code, [string] $message) : base($message) { $this.Code = $code }
}

foreach ($fnName in @(
  'Use-DataRoot',
  'Write-Log',
  'Assert-AllowedDataRoot',
  'Assert-NoReparsePoint',
  'Assert-NoReparsePointTree',
  'Test-TrustedAdminOwner',
  'New-AdminOnlyTempDir',
  'Get-Sha256Hex',
  'Set-AccessControl',
  'Initialize-BackupStatusFile',
  'Import-PublisherCertificate'
)) {
  $def = $ast.Find({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq $fnName }, $true)
  Assert-True ($null -ne $def) "Missing function $fnName in provision.ps1"
  Invoke-Expression $def.Extent.Text
}

$script:SysDir = [Environment]::GetFolderPath('System')
$script:WinDir = [Environment]::GetFolderPath('Windows')
$script:RealProgramData = [Environment]::GetFolderPath('CommonApplicationData')
$script:LogReady = $false
$script:LogBuffer = New-Object System.Collections.Generic.List[string]
$script:Beta = $false
$script:ExpectedCertSha256 = ''

$currentSid = ([Security.Principal.WindowsIdentity]::GetCurrent()).User.Value
$tempRoot = Join-Path ([IO.Path]::GetTempPath()) ('pm-hardening-' + [guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($tempRoot)

$createdCerts = New-Object System.Collections.Generic.List[string]
try {
  # 3. Assert-AllowedDataRoot ----------------------------------------------
  $script:Beta = $false
  Assert-AllowedDataRoot (Join-Path $RealProgramData 'Modulus')
  Assert-AllowedDataRoot (Join-Path $RealProgramData 'Project Manager')
  foreach ($bad in @(
    (Join-Path $RealProgramData 'Modulus Beta'),
    (Join-Path $RealProgramData 'Modulus\..\evil'),
    'C:\Temp\Modulus'
  )) {
    $threw = $false
    try { Assert-AllowedDataRoot $bad } catch [ProvisionError] { $threw = $_.Exception.Code -eq 50 }
    Assert-True $threw "Assert-AllowedDataRoot should reject '$bad' in non-Beta mode"
  }
  $script:Beta = $true
  Assert-AllowedDataRoot (Join-Path $RealProgramData 'Modulus Beta')
  $threw = $false
  try { Assert-AllowedDataRoot (Join-Path $RealProgramData 'Modulus') } catch [ProvisionError] { $threw = $_.Exception.Code -eq 50 }
  Assert-True $threw 'Assert-AllowedDataRoot should reject non-Beta root in Beta mode'
  $script:Beta = $false

  # 4. Assert-NoReparsePoint against an NTFS junction ----------------------
  $targetDir = Join-Path $tempRoot 'junction-target'
  $junctionDir = Join-Path $tempRoot 'junction-link'
  [void][IO.Directory]::CreateDirectory($targetDir)
  $cmdExe = Join-Path $SysDir 'cmd.exe'
  & $cmdExe /c mklink /J "`"$junctionDir`"" "`"$targetDir`"" | Out-Null
  Assert-True ($LASTEXITCODE -eq 0) 'mklink /J failed in test setup'

  $caughtJunction = $false
  try { Assert-NoReparsePoint $junctionDir $tempRoot } catch [ProvisionError] { $caughtJunction = $_.Exception.Code -eq 50 }
  Assert-True $caughtJunction 'Assert-NoReparsePoint must reject an NTFS junction'

  $caughtChild = $false
  try { Assert-NoReparsePoint (Join-Path $junctionDir 'machine.json') $tempRoot } catch [ProvisionError] { $caughtChild = $_.Exception.Code -eq 50 }
  Assert-True $caughtChild 'Assert-NoReparsePoint must reject paths traversing an NTFS junction'

  $nestedHost = Join-Path $tempRoot 'nested-host'
  [void][IO.Directory]::CreateDirectory($nestedHost)
  $nestedJunction = Join-Path $nestedHost 'child-junction'
  & $cmdExe /c mklink /J "`"$nestedJunction`"" "`"$targetDir`"" | Out-Null
  Assert-True ($LASTEXITCODE -eq 0) 'mklink /J failed for nested test'
  $caughtTree = $false
  try { Assert-NoReparsePointTree $nestedHost $tempRoot } catch [ProvisionError] { $caughtTree = $_.Exception.Code -eq 50 }
  Assert-True $caughtTree 'Assert-NoReparsePointTree must reject a nested NTFS junction inside a folder tree'

  # 5. New-AdminOnlyTempDir protected ACL ----------------------------------
  $adminTemp = New-AdminOnlyTempDir 'MTest' $tempRoot @('S-1-5-18', 'S-1-5-32-544', $currentSid) ''
  $adminAcl = Get-Acl -LiteralPath $adminTemp
  Assert-True $adminAcl.AreAccessRulesProtected 'New-AdminOnlyTempDir must protect DACL'
  $sids = @($adminAcl.Access | ForEach-Object { $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value })
  Assert-True ('S-1-5-32-545' -notin $sids) 'New-AdminOnlyTempDir must exclude BUILTIN\Users'
  Assert-True ('S-1-1-0' -notin $sids) 'New-AdminOnlyTempDir must exclude Everyone'

  # 6. Set-AccessControl F-01 & Chain 5 access group + split dir/file rights + OWNER RIGHTS + Staging
  $dataRoot = Join-Path $tempRoot 'DataRoot'
  Use-DataRoot $dataRoot
  $accessGroupSid = New-Object Security.Principal.SecurityIdentifier 'S-1-5-21-1111111111-2222222222-3333333333-1003'
  Set-AccessControl '' $tempRoot @('S-1-5-18', 'S-1-5-32-544', $currentSid) @($accessGroupSid)
  Initialize-BackupStatusFile '' $tempRoot @('S-1-5-18', 'S-1-5-32-544', $currentSid) @($accessGroupSid)

  foreach ($dir in @($script:DataRoot, $script:LogDir, $script:BackupDir, $script:BackupStagingDir, $script:UploadsDir)) {
    $aclCheck = Get-Acl -LiteralPath $dir
    $broadUsers = @($aclCheck.Access | Where-Object {
      $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -eq 'S-1-5-32-545'
    })
    Assert-True ($broadUsers.Count -eq 0) "BUILTIN\Users must NOT appear on $dir"
  }

  $forbiddenFolderRights = @(
    [Security.AccessControl.FileSystemRights]::Delete,
    [Security.AccessControl.FileSystemRights]::DeleteSubdirectoriesAndFiles,
    [Security.AccessControl.FileSystemRights]::WriteAttributes,
    [Security.AccessControl.FileSystemRights]::WriteExtendedAttributes,
    [Security.AccessControl.FileSystemRights]::ChangePermissions,
    [Security.AccessControl.FileSystemRights]::TakeOwnership
  )

  # Uploads keeps split folder-create + child-file Modify rights plus restrictive OWNER RIGHTS (S-1-3-4).
  $uploadsAcl = Get-Acl -LiteralPath $script:UploadsDir
  Assert-True $uploadsAcl.AreAccessRulesProtected "ACL must be protected on $($script:UploadsDir)"
  $groupRules = @($uploadsAcl.Access | Where-Object {
    $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -eq $accessGroupSid.Value
  })
  Assert-True ($groupRules.Count -eq 2) "Expected 2 split access-group ACEs on $($script:UploadsDir), got $($groupRules.Count)"

  $dirsOnly = $groupRules | Where-Object {
    $_.InheritanceFlags -eq [Security.AccessControl.InheritanceFlags]::ContainerInherit -and
    $_.PropagationFlags -eq [Security.AccessControl.PropagationFlags]::None
  } | Select-Object -First 1
  $childFilesOnly = $groupRules | Where-Object {
    $_.InheritanceFlags -eq [Security.AccessControl.InheritanceFlags]::ObjectInherit -and
    $_.PropagationFlags -eq [Security.AccessControl.PropagationFlags]::InheritOnly
  } | Select-Object -First 1
  Assert-True ($null -ne $dirsOnly) "Missing folder+subfolder create-only access-group ACE on $($script:UploadsDir)"
  Assert-True ($null -ne $childFilesOnly) "Missing inherit-only child-file access-group ACE on $($script:UploadsDir)"
  foreach ($right in $forbiddenFolderRights) {
    Assert-True (($dirsOnly.FileSystemRights -band $right) -eq 0) "Folder/subfolder ACE on Uploads must NOT grant $right"
  }
  Assert-True (($dirsOnly.FileSystemRights -band [Security.AccessControl.FileSystemRights]::WriteData) -ne 0) 'Folder/subfolder ACE on Uploads must allow WriteData'
  Assert-True (($dirsOnly.FileSystemRights -band [Security.AccessControl.FileSystemRights]::AppendData) -ne 0) 'Folder/subfolder ACE on Uploads must allow AppendData'
  Assert-True (($childFilesOnly.FileSystemRights -band [Security.AccessControl.FileSystemRights]::Modify) -eq [Security.AccessControl.FileSystemRights]::Modify) 'Child file ACE on Uploads must grant Modify'

  foreach ($dir in @($script:UploadsDir, $script:BackupDir, $script:BackupStagingDir)) {
    $dirAcl = Get-Acl -LiteralPath $dir
    $ownerRightsRule = @($dirAcl.Access | Where-Object {
      $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -eq 'S-1-3-4'
    }) | Select-Object -First 1
    Assert-True ($null -ne $ownerRightsRule) "Missing explicit OWNER RIGHTS (S-1-3-4) cap on $dir"
    Assert-True ($ownerRightsRule.InheritanceFlags -eq [Security.AccessControl.InheritanceFlags]::ContainerInherit) "OWNER RIGHTS (S-1-3-4) on $dir must use ContainerInherit"
    foreach ($right in $forbiddenFolderRights + @([Security.AccessControl.FileSystemRights]::WriteData, [Security.AccessControl.FileSystemRights]::AppendData)) {
      Assert-True (($ownerRightsRule.FileSystemRights -band $right) -eq 0) "OWNER RIGHTS (S-1-3-4) on $dir must NOT grant $right"
    }
  }

  # Backups grants AccessSids ReadAndExecute only (no Modify/Write), and Backups\Staging excludes AccessSids completely.
  $backupAcl = Get-Acl -LiteralPath $script:BackupDir
  Assert-True $backupAcl.AreAccessRulesProtected "ACL must be protected on $($script:BackupDir)"
  $backupGroupRules = @($backupAcl.Access | Where-Object {
    $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -eq $accessGroupSid.Value
  })
  Assert-True ($backupGroupRules.Count -eq 1) "Expected 1 ReadAndExecute access-group ACE on Backups, got $($backupGroupRules.Count)"
  $backupWriteRights = $forbiddenFolderRights + @([Security.AccessControl.FileSystemRights]::WriteData, [Security.AccessControl.FileSystemRights]::AppendData)
  foreach ($right in $backupWriteRights) {
    Assert-True (($backupGroupRules[0].FileSystemRights -band $right) -eq 0) "Backups ACE for AccessSids must NOT grant $right"
  }
  Assert-True (($backupGroupRules[0].FileSystemRights -band [Security.AccessControl.FileSystemRights]::ReadAndExecute) -eq [Security.AccessControl.FileSystemRights]::ReadAndExecute) 'Backups ACE for AccessSids must allow ReadAndExecute for tray backup copy'

  $stagingAcl = Get-Acl -LiteralPath $script:BackupStagingDir
  Assert-True $stagingAcl.AreAccessRulesProtected 'ACL must be protected on Backups\Staging'
  $stagingGroupRules = @($stagingAcl.Access | Where-Object {
    $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -eq $accessGroupSid.Value
  })
  Assert-True ($stagingGroupRules.Count -eq 0) 'AccessSids must NOT appear on Backups\Staging'

  # Machine-wide backup-status.json allows AccessSids read/write updates without Delete/ChangePermissions/BroadSids.
  $statusAcl = Get-Acl -LiteralPath $script:BackupStatusFile
  Assert-True $statusAcl.AreAccessRulesProtected 'backup-status.json ACL must be protected'
  $statusGroupRule = @($statusAcl.Access | Where-Object {
    $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -eq $accessGroupSid.Value
  }) | Select-Object -First 1
  Assert-True ($null -ne $statusGroupRule) 'backup-status.json must grant AccessSids status update access'
  Assert-True (($statusGroupRule.FileSystemRights -band [Security.AccessControl.FileSystemRights]::ReadAndExecute) -eq [Security.AccessControl.FileSystemRights]::ReadAndExecute) 'backup-status.json must grant AccessSids ReadAndExecute'
  Assert-True (($statusGroupRule.FileSystemRights -band [Security.AccessControl.FileSystemRights]::Write) -eq [Security.AccessControl.FileSystemRights]::Write) 'backup-status.json must grant AccessSids Write (including WriteAttributes and WriteExtendedAttributes)'
  Assert-True (($statusGroupRule.FileSystemRights -band [Security.AccessControl.FileSystemRights]::Delete) -eq 0) 'backup-status.json must not grant AccessSids Delete'
  Assert-True (($statusGroupRule.FileSystemRights -band [Security.AccessControl.FileSystemRights]::ChangePermissions) -eq 0) 'backup-status.json must not grant AccessSids ChangePermissions'
  Assert-True (($statusGroupRule.FileSystemRights -band [Security.AccessControl.FileSystemRights]::TakeOwnership) -eq 0) 'backup-status.json must not grant AccessSids TakeOwnership'

  # 7. Import-PublisherCertificate rejections ------------------------------
  $cerDir = Join-Path $tempRoot 'cert-check'
  [void][IO.Directory]::CreateDirectory($cerDir)
  $script:ScriptRoot = $cerDir
  $cerFile = Join-Path $cerDir 'publisher.cer'

  $script:ExpectedCertSha256 = ''
  Import-PublisherCertificate # Must skip cleanly when no ExpectedCertSha256 is given.

  # Fake CA cert (BasicConstraints CA=true) and wrong EKU cert (ServerAuth)
  $caCert = New-SelfSignedCertificate -Subject 'CN=Modulus Test CA' -KeyUsage CertSign, CRLSign -TextExtension @('2.5.29.19={text}CA=true') -CertStoreLocation Cert:\CurrentUser\My
  $createdCerts.Add($caCert.Thumbprint)
  Export-Certificate -Cert $caCert -FilePath $cerFile | Out-Null
  $caHash = Get-Sha256Hex $cerFile

  $script:ExpectedCertSha256 = '0' * 64
  $threwMismatch = $false
  try { Import-PublisherCertificate } catch [ProvisionError] { $threwMismatch = $_.Exception.Code -eq 20 }
  Assert-True $threwMismatch 'Import-PublisherCertificate must reject hash mismatch when script dir is checked'
  # Note: if current user is not Admin, Test-TrustedAdminOwner returns false first (still ProvisionError 20).
  # Also verify directly when Test-TrustedAdminOwner is stubbed to true for non-elevated test runs:
  function Test-TrustedAdminOwner([string] $Path) { return $true }

  $script:ExpectedCertSha256 = '0' * 64
  $threwHash = $false
  try { Import-PublisherCertificate } catch [ProvisionError] { $threwHash = ($_.Exception.Message -match 'SHA-256 mismatch') }
  Assert-True $threwHash 'Import-PublisherCertificate must reject publisher.cer SHA-256 mismatch'

  $script:ExpectedCertSha256 = $caHash
  $threwCa = $false
  try { Import-PublisherCertificate } catch [ProvisionError] { $threwCa = ($_.Exception.Message -match 'CA=true') }
  Assert-True $threwCa 'Import-PublisherCertificate must reject CA certificates'

  $srvCert = New-SelfSignedCertificate -DnsName 'localhost' -CertStoreLocation Cert:\CurrentUser\My
  $createdCerts.Add($srvCert.Thumbprint)
  Export-Certificate -Cert $srvCert -FilePath $cerFile | Out-Null
  $script:ExpectedCertSha256 = Get-Sha256Hex $cerFile
  $threwEku = $false
  try { Import-PublisherCertificate } catch [ProvisionError] { $threwEku = ($_.Exception.Message -match '1\.3\.6\.1\.5\.5\.7\.3\.3') }
  Assert-True $threwEku 'Import-PublisherCertificate must reject non-Code-Signing EKUs'

  # 8. remove-all-users-install.ps1 rejects untrusted InstallDir -----------
  $psExe = Join-Path $SysDir 'WindowsPowerShell\v1.0\powershell.exe'
  foreach ($badInstall in @(
    'C:\Users\someone\AppData\Local\Programs\Project Manager',
    'C:\Program Files\Project Manager\..\evil',
    'D:\Other\Project Manager'
  )) {
    & $psExe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $removePath -InstallDir $badInstall | Out-Null
    Assert-True ($LASTEXITCODE -eq 1) "remove-all-users-install.ps1 must reject '$badInstall' with exit 1 (got $LASTEXITCODE)"
  }
  # 9. provision.ps1 splits pm_app (DB owner, no dbcreator) and pm_web (app_executor)
  $provisionText = Get-Content -LiteralPath $provisionPath -Raw -Encoding UTF8
  Assert-True ($provisionText.Contains('$WebLogin = if ($Beta) { ''pm_beta_web'' } else { ''pm_web'' }')) 'provision.ps1 must separate pm_web / pm_beta_web'
  Assert-True ($provisionText.Contains('ALTER SERVER ROLE [dbcreator] DROP MEMBER [$AppLogin]')) 'provision.ps1 must drop server-wide dbcreator from AppLogin'
  Assert-True ($provisionText.Contains('GRANT CREATE ANY DATABASE TO [$AppLogin]')) 'provision.ps1 must grant AppLogin CREATE ANY DATABASE: RESTORE VERIFYONLY and FILELISTONLY need it'
  Assert-True ($provisionText.Contains('SET READ_COMMITTED_SNAPSHOT ON')) 'provision.ps1 must enable READ_COMMITTED_SNAPSHOT'
  Assert-True ($provisionText.Contains('GRANT EXECUTE ON SCHEMA::[dbo] TO [app_executor]')) 'provision.ps1 must grant EXECUTE on dbo schema to app_executor'
  Assert-True ($provisionText.Contains('$script:BackupStagingDir')) 'provision.ps1 must provision protected Backups\Staging'
  Assert-True ($provisionText.Contains("SecurityIdentifier 'S-1-3-4'")) 'provision.ps1 must enforce OWNER RIGHTS (S-1-3-4) folder caps'
} finally {
  foreach ($tp in $createdCerts) {
    Get-ChildItem Cert:\CurrentUser\My | Where-Object Thumbprint -eq $tp | Remove-Item -ErrorAction SilentlyContinue
  }
  $junctionDir = Join-Path $tempRoot 'junction-link'
  if (Test-Path -LiteralPath $junctionDir) {
    $cmdExe = Join-Path $SysDir 'cmd.exe'
    & $cmdExe /c rmdir "`"$junctionDir`"" | Out-Null
  }
  if (Test-Path -LiteralPath $tempRoot) {
    Remove-Item -LiteralPath $tempRoot -Recurse -Force -ErrorAction SilentlyContinue
  }
}

# Repair must stay repeatable, and must not change a password it cannot then record ------
Assert-True (-not $provisionText.Contains('$group.IsMember(')) 'provision.ps1 must not gate group membership on IsMember(): it answers false for a member added by SID, so every later repair fails'
Assert-True ($provisionText.Contains('function Approve-WindowsUser')) 'provision.ps1 must approve a Windows user through the idempotent Approve-WindowsUser'
Assert-True ($provisionText.Contains('function Test-GroupHasSid')) 'provision.ps1 must read group membership by SID'

$groupStep = $provisionText.IndexOf('$groupSid = Initialize-AccessGroup')
$aclStep = $provisionText.IndexOf('$fileAcl = New-ConfigFileSecurity')
$rotateStep = $provisionText.IndexOf('Invoke-Sql $adminCs $loginSql')
Assert-True ($groupStep -gt 0 -and $aclStep -gt 0 -and $rotateStep -gt 0) 'provision.ps1 must still set up the access group, the config ACL and the SQL logins'
Assert-True ($groupStep -lt $rotateStep) 'provision.ps1 must create the access group before rotating the SQL passwords: a rotation it cannot record locks the PC out of its data'
Assert-True ($aclStep -lt $rotateStep) 'provision.ps1 must build the machine.json ACL before rotating the SQL passwords'

$global:LASTEXITCODE = 0
Write-Host 'Provisioning hardening checks passed: env locking, reparse-point refusal, split ACLs, cert pinning, uninstaller path validation, repeatable repair, and password rotation ordering.'
