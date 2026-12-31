#Requires -Version 5.1
<#
.SYNOPSIS
  Modulus - database engine provisioning. Runs elevated (asks for
  administrator approval itself when started by an administrator from a
  trusted location, or via the signed installer / elevated-setup bootstrap).

.DESCRIPTION
  Called by the NSIS installer (build-resources/installer.nsh, customInstall)
  and by the app's "Repair" action. Idempotent: every step checks the real
  state and only changes what is missing, so it is safe to re-run at any time
  (fresh install, upgrade, or repair after a half-finished install).

    1. Install SQL Server Express instance PROJECTMGR (only if absent)
    2. TCP on 127.0.0.1:<Port> only (loopback) + firewall block rule
    3. Mixed-mode auth, service Automatic + running
    4. Dedicated login 'pm_app' (password kept in machine.json); 'sa' disabled
    5. Backups folder writable by the SQL Server service; Uploads folder
       (attachments) writable by every local user without folder-object delete/reparse rights
    6. %ProgramData%\Modulus\machine.json (atomic write; a trusted folder from
       before the rename, %ProgramData%\Project Manager, is moved there first).
       It is readable only by SYSTEM, Administrators and the local group
       'Modulus Users' ('Modulus Beta Users' for the beta); -ApproveUserSid adds
       one Windows user to that group. The restrictive ACL is applied before any
       secret byte is written. A machine.json that was readable by every local
       user is treated as exposed: its SQL passwords and sign-in secret are
       replaced.

  Secrets are never written to the log.

  Exit codes: 0 ok | 10 not elevated / untrusted elevation context |
              11 administrator approval declined |
              20 installer missing/untrusted |
              30 SQL setup failed | 40 service/network config failed |
              50 login/config failed | 1 unexpected error
#>
[CmdletBinding()]
param(
  [string] $SqlInstaller = '',
  [ValidatePattern('^[A-Za-z][A-Za-z0-9_]{0,15}$')] [string] $InstanceName = 'PROJECTMGR',
  [ValidateRange(1, 65535)] [int] $Port = 14330,
  [string] $DataRoot = '',
  [ValidatePattern('^$|^[0-9a-fA-F]{64}$')] [string] $ExpectedSqlSha256 = '',
  [ValidatePattern('^$|^[0-9a-fA-F]{64}$')] [string] $ExpectedCertSha256 = '',
  [switch] $RequireElevated,
  [switch] $ServiceOnly,
  [switch] $ApprovalOnly,
  [switch] $Beta,
  [ValidatePattern('^$|^S-1-5-21(-\d+){4}$')] [string] $ApproveUserSid = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 3

$SysDir = [Environment]::GetFolderPath('System')
$WinDir = [Environment]::GetFolderPath('Windows')
$RealProgramData = [Environment]::GetFolderPath('CommonApplicationData')
$env:PSModulePath = Join-Path $SysDir 'WindowsPowerShell\v1.0\Modules'
$env:PATH = "$SysDir;$WinDir"
$script:ScExe = Join-Path $SysDir 'sc.exe'
$script:IcaclsExe = Join-Path $SysDir 'icacls.exe'
$script:PowerShellExe = Join-Path $SysDir 'WindowsPowerShell\v1.0\powershell.exe'
$script:ScriptRoot = $PSScriptRoot

$Database = 'ProjectManager'
$AppLogin = 'pm_app'
if ($Beta) {
  $Database = 'ModulusBeta'
  $AppLogin = 'pm_beta'
}
$WebLogin = if ($Beta) { 'pm_beta_web' } else { 'pm_web' }
$AccessGroup = if ($Beta) { 'Modulus Beta Users' } else { 'Modulus Users' }
$script:BroadSids = @('S-1-1-0', 'S-1-5-32-545', 'S-1-5-32-546', 'S-1-5-11', 'S-1-5-4', 'S-1-2-0')
if (-not $DataRoot) {
  $DataRoot = Join-Path $RealProgramData $(if ($Beta) { 'Modulus Beta' } else { 'Modulus' })
}

$ServiceName = "MSSQL`$$InstanceName"
$ServiceSid = "NT SERVICE\MSSQL`$$InstanceName"
$DefaultDataRoot = Join-Path $RealProgramData 'Modulus'
$LegacyDataRoot = Join-Path $RealProgramData 'Project Manager'

function Use-DataRoot([string] $Root) {
  $script:DataRoot = $Root
  $script:LogDir = Join-Path $Root 'logs'
  $script:BackupDir = Join-Path $Root 'Backups'
  $script:BackupStagingDir = Join-Path $script:BackupDir 'Staging'
  $script:UploadsDir = Join-Path $Root 'Uploads'
  $script:ConfigPath = Join-Path $Root 'machine.json'
  $script:BackupStatusFile = Join-Path $Root 'backup-status.json'
  $script:LogFile = Join-Path $script:LogDir 'provision.log'
}
Use-DataRoot $DataRoot
$SqlRegRoot = 'HKLM:\SOFTWARE\Microsoft\Microsoft SQL Server'
$FirewallRuleName = "Modulus-SQL-BlockInbound-$InstanceName-$Port"

$script:LogReady = $false
$script:LogBuffer = New-Object System.Collections.Generic.List[string]
$script:TrustExistingConfig = $true

class ProvisionError : System.Exception {
  [int] $Code
  ProvisionError([int] $code, [string] $message) : base($message) { $this.Code = $code }
}

function Write-Log([string] $Message) {
  $line = '{0:yyyy-MM-dd HH:mm:ss} {1}' -f (Get-Date), $Message
  if ($script:LogReady) {
    try {
      Assert-NoReparsePoint $script:LogFile $RealProgramData
      Add-Content -LiteralPath $script:LogFile -Value $line -Encoding UTF8
    } catch { }
  } else {
    $script:LogBuffer.Add($line)
  }
  Write-Host $line
}

function Assert-AllowedDataRoot([string] $Root) {
  if (-not $Root) {
    throw [ProvisionError]::new(50, 'DataRoot cannot be empty.')
  }
  $full = ([IO.Path]::GetFullPath($Root)).TrimEnd('\')
  $allowed = if ($Beta) {
    @(([IO.Path]::GetFullPath((Join-Path $RealProgramData 'Modulus Beta'))).TrimEnd('\'))
  } else {
    @(
      ([IO.Path]::GetFullPath((Join-Path $RealProgramData 'Modulus'))).TrimEnd('\'),
      ([IO.Path]::GetFullPath((Join-Path $RealProgramData 'Project Manager'))).TrimEnd('\')
    )
  }
  $matched = $false
  foreach ($candidate in $allowed) {
    if ($full.Equals($candidate, [StringComparison]::OrdinalIgnoreCase)) {
      $matched = $true
      break
    }
  }
  if (-not $matched) {
    throw [ProvisionError]::new(50, "Refusing untrusted DataRoot '$Root'.")
  }
}

function Assert-NoReparsePoint([string] $Path, [string] $StopAt = '') {
  if (-not $Path) { return }
  $cur = ([IO.Path]::GetFullPath($Path)).TrimEnd('\')
  $stopNorm = if ($StopAt) { ([IO.Path]::GetFullPath($StopAt)).TrimEnd('\') } else { '' }
  $driveRoot = ([IO.Path]::GetPathRoot($cur)).TrimEnd('\')
  while ($cur -and $cur -ne $driveRoot) {
    if ($stopNorm -and $cur.Equals($stopNorm, [StringComparison]::OrdinalIgnoreCase)) { break }
    $attrs = $null
    try {
      $attrs = [IO.File]::GetAttributes($cur)
    } catch [IO.FileNotFoundException], [IO.DirectoryNotFoundException] {
      $attrs = $null
    }
    if ($null -ne $attrs -and (($attrs -band [IO.FileAttributes]::ReparsePoint) -ne 0)) {
      throw [ProvisionError]::new(50, "Refusing NTFS reparse point at '$cur'.")
    }
    $parent = Split-Path -Parent $cur
    if (-not $parent -or $parent -eq $cur) { break }
    $cur = $parent.TrimEnd('\')
  }
}

# Throws if Path, any parent up to StopAt, or any descendant inside an existing
# directory is a reparse point (junction/symlink) without following junctions.
function Assert-NoReparsePointTree([string] $RootDir, [string] $StopAt = '') {
  Assert-NoReparsePoint $RootDir $StopAt
  if (-not (Test-Path -LiteralPath $RootDir)) { return }
  $rootItem = Get-Item -LiteralPath $RootDir -Force
  if (($rootItem.Attributes -band [IO.FileAttributes]::Directory) -eq 0) { return }
  $queue = New-Object System.Collections.Generic.Queue[string]
  $queue.Enqueue($rootItem.FullName)
  while ($queue.Count -gt 0) {
    $current = $queue.Dequeue()
    foreach ($entry in [IO.Directory]::EnumerateFileSystemEntries($current)) {
      $attrs = [IO.File]::GetAttributes($entry)
      if (($attrs -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
        throw [ProvisionError]::new(50, "Modulus refuses to traverse a junction or link inside data folders: $entry")
      }
      if (($attrs -band [IO.FileAttributes]::Directory) -ne 0) {
        $queue.Enqueue($entry)
      }
    }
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

function New-AdminOnlyTempDir(
  [string] $Prefix,
  [string] $BaseDir = '',
  [string[]] $AllowedSids = @('S-1-5-18', 'S-1-5-32-544'),
  [string] $OwnerSid = 'S-1-5-32-544'
) {
  if (-not $BaseDir) { $BaseDir = Join-Path $WinDir 'Temp' }
  Assert-NoReparsePoint $BaseDir
  $dir = Join-Path $BaseDir ($Prefix + '-' + [guid]::NewGuid().ToString('N'))
  if ([IO.Directory]::Exists($dir) -or [IO.File]::Exists($dir)) {
    throw [ProvisionError]::new(30, "Temporary directory already exists: '$dir'.")
  }
  $acl = New-Object System.Security.AccessControl.DirectorySecurity
  $acl.SetAccessRuleProtection($true, $false)
  if ($OwnerSid) {
    $acl.SetOwner((New-Object System.Security.Principal.SecurityIdentifier $OwnerSid))
  }
  foreach ($sid in $AllowedSids) {
    $id = New-Object System.Security.Principal.SecurityIdentifier $sid
    $acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule(
      $id, 'FullControl', 'ContainerInherit, ObjectInherit', 'None', 'Allow')))
  }
  [void][IO.Directory]::CreateDirectory($dir, $acl)
  Assert-NoReparsePoint $dir $BaseDir
  return $dir
}

function Get-Sha256Hex([string] $Path) {
  $fs = [IO.File]::Open($Path, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
  $sha = [Security.Cryptography.SHA256]::Create()
  try {
    $hash = $sha.ComputeHash($fs)
    return ([BitConverter]::ToString($hash) -replace '-', '').ToLowerInvariant()
  } finally {
    $sha.Dispose()
    $fs.Dispose()
  }
}

function Assert-MicrosoftAuthenticode([string] $Path) {
  Assert-NoReparsePoint $Path
  $sig = Get-AuthenticodeSignature -LiteralPath $Path
  if ($sig.Status -ne 'Valid' -or $null -eq $sig.SignerCertificate) {
    throw [ProvisionError]::new(22, "SQL Server binary signature is not valid ($($sig.Status)).")
  }
  if ($sig.SignerCertificate.Subject -notmatch '(^|,\s*)O=("Microsoft Corporation"|Microsoft Corporation)(,|$)') {
    throw [ProvisionError]::new(22, "SQL Server binary is not signed by Microsoft Corporation ($($sig.SignerCertificate.Subject)).")
  }
  $eku = $sig.SignerCertificate.Extensions |
    Where-Object { $_ -is [Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension] } |
    Select-Object -First 1
  $hasCodeSigning = $false
  if ($null -ne $eku) {
    foreach ($oid in $eku.EnhancedKeyUsages) {
      if ($oid.Value -eq '1.3.6.1.5.5.7.3.3') { $hasCodeSigning = $true }
    }
  }
  if (-not $hasCodeSigning) {
    throw [ProvisionError]::new(22, 'SQL Server binary certificate lacks the Code Signing EKU.')
  }
  $chain = New-Object System.Security.Cryptography.X509Certificates.X509Chain
  try {
    $chain.ChainPolicy.RevocationMode = [Security.Cryptography.X509Certificates.X509RevocationMode]::NoCheck
    # Microsoft's signing certificates outlive their validity: the SQL Server media we pin was
    # signed in 2022 by a certificate that expired in 2023. The signature counts because it was
    # timestamped while the certificate was valid, which Get-AuthenticodeSignature has checked
    # ('Valid' above). So with a timestamp, today's date does not fail the chain; without one it does.
    if ($null -ne $sig.TimeStamperCertificate) {
      $chain.ChainPolicy.VerificationFlags = [Security.Cryptography.X509Certificates.X509VerificationFlags]::IgnoreNotTimeValid
    }
    if (-not $chain.Build($sig.SignerCertificate)) {
      throw [ProvisionError]::new(22, "SQL Server signature chain failed to build for '$Path'.")
    }
    $rootCert = $chain.ChainElements[$chain.ChainElements.Count - 1].Certificate
    $isMsRoot = ($rootCert.Subject -match '(^|,\s*)O=("Microsoft Corporation"|Microsoft Corporation)(,|$)') -or
                ($rootCert.Subject -match '(^|,\s*)CN=("?Microsoft Root Certificate Authority[^"]*"?)(,|$)')
    if (-not $isMsRoot) {
      throw [ProvisionError]::new(22, "SQL Server signature root is not Microsoft ($($rootCert.Subject)).")
    }
  } finally {
    $chain.Reset()
    if ($chain -is [IDisposable]) { $chain.Dispose() }
  }
}

function Enable-FileLogging {
  Assert-NoReparsePoint $script:DataRoot $RealProgramData
  Assert-NoReparsePoint $script:LogDir $RealProgramData
  if (-not (Test-TrustedAdminOwner $script:DataRoot) -or -not (Test-TrustedAdminOwner $script:LogDir)) {
    throw [ProvisionError]::new(50, 'Refusing to write log into non-administrator-owned folder.')
  }
  Assert-NoReparsePoint $script:LogFile $RealProgramData
  $script:LogReady = $true
  if ($script:LogBuffer.Count -gt 0) {
    try {
      Add-Content -LiteralPath $script:LogFile -Value $script:LogBuffer -Encoding UTF8
    } catch { }
    $script:LogBuffer.Clear()
  }
}

function New-Secret([int] $Length) {
  # Alphanumeric only: no quoting hazards on any command line or in T-SQL,
  # and upper+lower+digit satisfies SQL Server's complexity policy.
  $upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; $lower = 'abcdefghijkmnpqrstuvwxyz'; $digits = '23456789'
  $all = $upper + $lower + $digits
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  try {
    $nextInt = {
      param([int] $bound)
      $b = New-Object byte[] 4
      $limit = [uint32]::MaxValue - ([uint32]::MaxValue % [uint32]$bound)
      do {
        $rng.GetBytes($b)
        $n = [BitConverter]::ToUInt32($b, 0)
      } while ($n -ge $limit)
      [int]($n % [uint32]$bound)
    }
    $chars = New-Object char[] $Length
    $chars[0] = $upper[(& $nextInt $upper.Length)]
    $chars[1] = $lower[(& $nextInt $lower.Length)]
    $chars[2] = $digits[(& $nextInt $digits.Length)]
    for ($i = 3; $i -lt $Length; $i++) {
      $chars[$i] = $all[(& $nextInt $all.Length)]
    }
    for ($i = $Length - 1; $i -gt 0; $i--) {
      $j = & $nextInt ($i + 1)
      $tmp = $chars[$i]
      $chars[$i] = $chars[$j]
      $chars[$j] = $tmp
    }
    return (-join $chars)
  } finally {
    $rng.Dispose()
  }
}

function Get-InstanceRegistryId {
  $names = Get-ItemProperty -Path "$SqlRegRoot\Instance Names\SQL" -ErrorAction SilentlyContinue
  if ($null -eq $names) { return $null }
  $prop = $names.PSObject.Properties[$InstanceName]
  if ($null -eq $prop) { return $null }
  return [string] $prop.Value
}

function Set-RegValueIfDifferent([string] $Path, [string] $Name, $Value) {
  $current = (Get-ItemProperty -LiteralPath $Path -Name $Name -ErrorAction SilentlyContinue)
  $currentValue = if ($null -ne $current) { $current.$Name } else { $null }
  if ("$currentValue" -ne "$Value") {
    Set-ItemProperty -LiteralPath $Path -Name $Name -Value $Value
    return $true
  }
  return $false
}

function Test-TcpPort([int] $TimeoutSeconds) {
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    $client = New-Object System.Net.Sockets.TcpClient
    try {
      $iar = $client.BeginConnect('127.0.0.1', $Port, $null, $null)
      if ($iar.AsyncWaitHandle.WaitOne(2000) -and $client.Connected) { return $true }
    } catch { } finally { $client.Close() }
    Start-Sleep -Seconds 2
  }
  return $false
}

function Invoke-Sql([string] $ConnectionString, [string] $Sql) {
  $conn = New-Object System.Data.SqlClient.SqlConnection $ConnectionString
  try {
    $conn.Open()
    $cmd = $conn.CreateCommand()
    $cmd.CommandTimeout = 120
    $cmd.CommandText = $Sql
    return $cmd.ExecuteScalar()
  } finally { $conn.Dispose() }
}

function Write-Utf8NoBom([string] $Path, [string] $Text) {
  [IO.File]::WriteAllText($Path, $Text, (New-Object Text.UTF8Encoding $false))
}

# --------------------------------------------------------------------------
function Install-SqlExpress {
  if (-not $SqlInstaller -or -not (Test-Path -LiteralPath $SqlInstaller -PathType Leaf)) {
    throw [ProvisionError]::new(20, "This PC has no Modulus database engine yet. Run the full Modulus installer (Modulus-Setup-Full) once to set it up. Missing: '$SqlInstaller'")
  }
  Assert-NoReparsePoint $SqlInstaller

  $stageDir = $null
  $extract = $null
  try {
    $stageDir = New-AdminOnlyTempDir 'MSql'
    $stagedInstaller = Join-Path $stageDir 'SQLEXPR_x64_ENU.exe'
    $in = [IO.File]::Open($SqlInstaller, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
    $out = [IO.File]::Open($stagedInstaller, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
    try {
      $in.CopyTo($out)
    } finally {
      $out.Dispose()
      $in.Dispose()
    }

    if ($ExpectedSqlSha256) {
      $actualSha = Get-Sha256Hex $stagedInstaller
      if ($actualSha -ine $ExpectedSqlSha256) {
        throw [ProvisionError]::new(22, "SQL Server installer SHA-256 mismatch (expected $ExpectedSqlSha256, got $actualSha).")
      }
    }
    Assert-MicrosoftAuthenticode $stagedInstaller

    # Extract to an Admin-only GUID path without spaces.
    $extract = New-AdminOnlyTempDir 'MSqlX'
    Write-Log "Extracting SQL Server Express to $extract ..."
    $p = Start-Process -FilePath $stagedInstaller -ArgumentList @('/Q', "/x:$extract") -Wait -PassThru
    $setup = Join-Path $extract 'SETUP.EXE'
    if ($p.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $setup -PathType Leaf)) {
      throw [ProvisionError]::new(30, "Extracting the SQL Server installer failed (exit $($p.ExitCode)).")
    }
    Assert-MicrosoftAuthenticode $setup

    # Account names are localized on non-English Windows - resolve from well-known SIDs.
    $adminsGroup = (New-Object Security.Principal.SecurityIdentifier 'S-1-5-32-544').Translate([Security.Principal.NTAccount]).Value

    $arguments = @(
      '/Q', '/ACTION=Install', '/IACCEPTSQLSERVERLICENSETERMS', '/SUPPRESSPRIVACYSTATEMENTNOTICE',
      '/FEATURES=SQLENGINE', "/INSTANCENAME=$InstanceName",
      "/SQLSVCACCOUNT=`"$ServiceSid`"", '/SQLSVCSTARTUPTYPE=Automatic',
      "/SQLSYSADMINACCOUNTS=`"$adminsGroup`"",
      '/TCPENABLED=1', '/NPENABLED=0', '/BROWSERSVCSTARTUPTYPE=Disabled',
      '/UPDATEENABLED=False', '/SKIPRULES=RebootRequiredCheck'
    ) -join ' '

    Write-Log "Running SQL Server setup (instance $InstanceName). This takes several minutes..."
    Write-Log "Setup arguments: $arguments"
    $p = Start-Process -FilePath $setup -ArgumentList $arguments -Wait -PassThru -WindowStyle Hidden
    $exit = $p.ExitCode
  } finally {
    if ($extract -and (Test-Path -LiteralPath $extract)) {
      Remove-Item -LiteralPath $extract -Recurse -Force -ErrorAction SilentlyContinue
    }
    if ($stageDir -and (Test-Path -LiteralPath $stageDir)) {
      Remove-Item -LiteralPath $stageDir -Recurse -Force -ErrorAction SilentlyContinue
    }
  }

  if ($exit -ne 0 -and $exit -ne 3010) {
    $progFiles = [Environment]::GetFolderPath('ProgramFiles')
    $summary = Get-ChildItem -Path "$progFiles\Microsoft SQL Server\*\Setup Bootstrap\Log\Summary.txt" -ErrorAction SilentlyContinue |
      Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($summary) {
      Write-Log "SQL Server setup summary ($($summary.FullName)):"
      Get-Content -LiteralPath $summary.FullName -TotalCount 40 | ForEach-Object { Write-Log "  $_" }
    }
    throw [ProvisionError]::new(30, "SQL Server setup failed with exit code $exit.")
  }
  if ($exit -eq 3010) { Write-Log 'SQL Server setup finished; Windows reports a restart is recommended.' }
  Write-Log 'SQL Server Express installed.'
}

# --------------------------------------------------------------------------
function Set-NetworkConfiguration([string] $InstanceId) {
  $tcp = "$SqlRegRoot\$InstanceId\MSSQLServer\SuperSocketNetLib\Tcp"
  $np = "$SqlRegRoot\$InstanceId\MSSQLServer\SuperSocketNetLib\Np"
  $changed = $false
  $changed = (Set-RegValueIfDifferent $tcp 'Enabled' 1) -or $changed
  if (Test-Path -LiteralPath $np) { $changed = (Set-RegValueIfDifferent $np 'Enabled' 0) -or $changed }

  $ipKeys = @(Get-ChildItem -LiteralPath $tcp | Where-Object { $_.PSChildName -like 'IP*' -and $_.PSChildName -ne 'IPAll' })
  $loopback = $ipKeys | Where-Object { (Get-ItemProperty -LiteralPath $_.PSPath).PSObject.Properties['IpAddress'] -and (Get-ItemProperty -LiteralPath $_.PSPath).IpAddress -eq '127.0.0.1' } | Select-Object -First 1

  if ($loopback) {
    # Listen on 127.0.0.1 only: the database is unreachable from the network.
    $changed = (Set-RegValueIfDifferent $tcp 'ListenOnAllIPs' 0) -or $changed
    foreach ($k in $ipKeys) {
      if ($k.PSChildName -eq $loopback.PSChildName) {
        $changed = (Set-RegValueIfDifferent $k.PSPath 'Enabled' 1) -or $changed
        $changed = (Set-RegValueIfDifferent $k.PSPath 'TcpPort' "$Port") -or $changed
        $changed = (Set-RegValueIfDifferent $k.PSPath 'TcpDynamicPorts' '') -or $changed
      } else {
        $changed = (Set-RegValueIfDifferent $k.PSPath 'Enabled' 0) -or $changed
      }
    }
    Write-Log "TCP: listening on 127.0.0.1:$Port only."
  } else {
    # No loopback entry (unusual) - listen on the fixed port; the firewall rule below blocks remote access.
    $changed = (Set-RegValueIfDifferent $tcp 'ListenOnAllIPs' 1) -or $changed
    $changed = (Set-RegValueIfDifferent "$tcp\IPAll" 'TcpPort' "$Port") -or $changed
    $changed = (Set-RegValueIfDifferent "$tcp\IPAll" 'TcpDynamicPorts' '') -or $changed
    Write-Log "TCP: no loopback entry found; listening on all addresses, port $Port (firewall-blocked)."
  }

  # Mixed-mode authentication (SQL logins) is required by the app.
  $changed = (Set-RegValueIfDifferent "$SqlRegRoot\$InstanceId\MSSQLServer" 'LoginMode' 2) -or $changed
  return [PSCustomObject]@{
    Changed      = $changed
    LoopbackOnly = ($null -ne $loopback)
  }
}

function Set-FirewallRule([bool] $LoopbackOnly) {
  try {
    $existing = Get-NetFirewallRule -Name $FirewallRuleName -ErrorAction SilentlyContinue
    $needsCreate = $null -eq $existing
    if ($existing) {
      $portFilter = $existing | Get-NetFirewallPortFilter -ErrorAction SilentlyContinue
      $valid = (
        $existing.Enabled -eq 'True' -and
        $existing.Direction -eq 'Inbound' -and
        $existing.Action -eq 'Block' -and
        $null -ne $portFilter -and
        $portFilter.Protocol -eq 'TCP' -and
        $portFilter.LocalPort -eq "$Port"
      )
      if (-not $valid) {
        Write-Log "Firewall: existing rule '$FirewallRuleName' drifted; recreating."
        Remove-NetFirewallRule -Name $FirewallRuleName -ErrorAction SilentlyContinue
        $needsCreate = $true
      }
    }
    if ($needsCreate) {
      New-NetFirewallRule -Name $FirewallRuleName -DisplayName "Modulus database ($InstanceName, block network access)" `
        -Direction Inbound -Action Block -Protocol TCP -LocalPort $Port -Profile Any | Out-Null
      Write-Log "Firewall: inbound TCP $Port blocked ($FirewallRuleName)."
    }
  } catch {
    if (-not $LoopbackOnly) {
      throw [ProvisionError]::new(40, "Could not create inbound firewall block rule ($FirewallRuleName) while ListenOnAllIPs is enabled: $($_.Exception.Message)")
    }
    Write-Log "WARNING: could not create firewall rule ($($_.Exception.Message)). The engine still listens on loopback only."
  }
}

function Start-SqlService([bool] $Restart) {
  $svc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
  if (-not $svc) { throw [ProvisionError]::new(40, "Service $ServiceName not found after install.") }
  if ($svc.StartType -ne 'Automatic') { Set-Service -Name $ServiceName -StartupType Automatic }
  if ($svc.Status -eq 'StopPending') {
    $svc.WaitForStatus([System.ServiceProcess.ServiceControllerStatus]::Stopped, [TimeSpan]::FromSeconds(30))
    $svc.Refresh()
  }
  if ($Restart -and $svc.Status -eq 'Running') {
    Write-Log "Restarting $ServiceName to apply configuration..."
    Restart-Service -Name $ServiceName -Force
  } elseif ($svc.Status -eq 'Paused') {
    Resume-Service -Name $ServiceName
  } elseif ($svc.Status -ne 'Running' -and $svc.Status -ne 'StartPending') {
    Write-Log "Starting $ServiceName..."
    Start-Service -Name $ServiceName
  }
  if (-not (Test-TcpPort 120)) {
    throw [ProvisionError]::new(40, "SQL Server is not accepting connections on 127.0.0.1:$Port.")
  }
  Write-Log 'SQL Server is accepting connections.'
}

# An engine that ran short of memory can stay up, listen and accept sign-ins while it can no
# longer open the Modulus database (error 945, "cannot be opened due to inaccessible files or
# insufficient memory or disk space"), and it stays that way until it restarts. On a PC on
# 2026-12-14 it did for three hours: the repair only checked the port, so it either said it
# was done or failed with code 50, and nothing the user could do from Modulus fixed it.
function Get-DatabaseProblem {
  $masterCs = "Server=tcp:127.0.0.1,$Port;Database=master;Integrated Security=SSPI;Connect Timeout=30"
  $dbCs = "Server=tcp:127.0.0.1,$Port;Database=$Database;Integrated Security=SSPI;Connect Timeout=30"
  try {
    $id = Invoke-Sql $masterCs "SELECT DB_ID(N'$Database');"
    if ($null -eq $id -or $id -is [DBNull]) { return $null } # Not created yet: nothing to open.
    Invoke-Sql $dbCs 'SELECT 1;' | Out-Null
    return $null
  } catch {
    return $_.Exception.Message
  }
}

function Restore-DatabaseAccess([int] $WaitSeconds = 120) {
  $problem = Get-DatabaseProblem
  if (-not $problem) { return }
  Write-Log "SQL Server cannot open the $Database database: $problem"
  Start-SqlService $true
  # Opening it again runs recovery first, which took up to 28 s on that PC.
  $deadline = (Get-Date).AddSeconds($WaitSeconds)
  do {
    $problem = Get-DatabaseProblem
    if (-not $problem) {
      Write-Log "The $Database database opens again after the restart."
      return
    }
    Start-Sleep -Seconds 5
  } while ((Get-Date) -lt $deadline)
  throw [ProvisionError]::new(40, "SQL Server still cannot open the $Database database after a restart: $problem")
}

# A stopped engine takes the whole app down: on a client PC the service stopped at 04:59 and
# stayed stopped while the PC ran on (main.log 2026-10-12). Windows now restarts it after a
# failure, and the app's watchdog may start it: interactive users get SERVICE_START (RP) on
# this one service and query status, never stop or configure. Failure is reported so
# Repair cannot claim success while this PC still cannot recover automatically.
function Set-ServiceRecovery {
  $sc = if (Test-Path 'Variable:script:ScExe') { $script:ScExe } else { 'sc.exe' }
  & $sc failure $ServiceName reset= 86400 actions= restart/60000/restart/60000/restart/300000 | Out-Null
  if ($LASTEXITCODE -ne 0) { throw [ProvisionError]::new(40, "Could not set restart-on-failure for $ServiceName (exit $LASTEXITCODE).") }
  & $sc failureflag $ServiceName 1 | Out-Null
  if ($LASTEXITCODE -ne 0) { throw [ProvisionError]::new(40, "Could not enable failure recovery for $ServiceName (exit $LASTEXITCODE).") }
  $sddl = & $sc sdshow $ServiceName | Where-Object { $_ -match 'D:' } | Select-Object -First 1
  if ($LASTEXITCODE -ne 0 -or -not $sddl) { throw [ProvisionError]::new(40, "Could not read the permissions of $ServiceName.") }
  $sddl = "$sddl".Trim()
  # Add/merge an allow ACE while preserving the descriptor and canonical deny ordering.
  # 0x14 = SERVICE_QUERY_STATUS (LC) | SERVICE_START (RP). No stop/configure rights.
  $descriptor = New-Object System.Security.AccessControl.CommonSecurityDescriptor -ArgumentList $false, $false, $sddl
  $interactive = New-Object System.Security.Principal.SecurityIdentifier 'S-1-5-4'
  $descriptor.DiscretionaryAcl.AddAccess(
    [System.Security.AccessControl.AccessControlType]::Allow, $interactive, 0x14,
    [System.Security.AccessControl.InheritanceFlags]::None,
    [System.Security.AccessControl.PropagationFlags]::None)
  $updated = $descriptor.GetSddlForm([System.Security.AccessControl.AccessControlSections]::All)
  if ($updated -ne $sddl) {
    & $sc sdset $ServiceName $updated | Out-Null
    if ($LASTEXITCODE -ne 0) { throw [ProvisionError]::new(40, "Could not grant service-start permission for $ServiceName (exit $LASTEXITCODE).") }
  }
  Write-Log "Signed-in users may query and start $ServiceName."
}

function Set-AccessControl(
  [string] $OwnerSid = 'S-1-5-32-544',
  [string] $StopAt = $RealProgramData,
  [string[]] $AdminSids = @('S-1-5-18', 'S-1-5-32-544'),
  [Security.Principal.SecurityIdentifier[]] $AccessSids = @()
) {
  $ownerId = if ($OwnerSid) { New-Object System.Security.Principal.SecurityIdentifier $OwnerSid } else { $null }
  $ownerRightsId = New-Object System.Security.Principal.SecurityIdentifier 'S-1-3-4'
  $dirCreateRights = [Security.AccessControl.FileSystemRights]::ReadAndExecute -bor
                     [Security.AccessControl.FileSystemRights]::WriteData -bor
                     [Security.AccessControl.FileSystemRights]::AppendData

  foreach ($d in @($script:DataRoot, $script:LogDir, $script:BackupDir, $script:BackupStagingDir, $script:UploadsDir)) {
    Assert-NoReparsePoint $d $StopAt

    $acl = New-Object System.Security.AccessControl.DirectorySecurity
    $acl.SetAccessRuleProtection($true, $false)
    if ($ownerId) { $acl.SetOwner($ownerId) }
    foreach ($sid in $AdminSids) {
      $id = New-Object System.Security.Principal.SecurityIdentifier $sid
      $acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule(
        $id, 'FullControl', 'ContainerInherit, ObjectInherit', 'None', 'Allow')))
    }

    if ($d -eq $script:UploadsDir -or $d -eq $script:BackupDir -or $d -eq $script:BackupStagingDir) {
      # Cap OWNER RIGHTS (S-1-3-4) on folders so lazy subdir owners never get implicit WRITE_DAC.
      $acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule(
        $ownerRightsId, 'ReadAndExecute', 'ContainerInherit', 'None', 'Allow')))
    }

    foreach ($accessId in $AccessSids) {
      if ($d -eq $script:BackupStagingDir) {
        # Restore staging stays restricted exclusively to SYSTEM, Administrators, and SQL Server.
        continue
      } elseif ($d -eq $script:UploadsDir) {
        # This folder and child subdirectories: list and create files/subfolders only,
        # NEVER Delete, DeleteSubdirectoriesAndFiles, or WriteAttributes (reparse-point LPE).
        $acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule(
          $accessId, $dirCreateRights, 'ContainerInherit', 'None', 'Allow')))
        # Child files only: allow Modify on uploaded files inside shard subdirectories.
        $acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule(
          $accessId, 'Modify', 'ObjectInherit', 'InheritOnly', 'Allow')))
      } else {
        $acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule(
          $accessId, 'ReadAndExecute', 'ContainerInherit, ObjectInherit', 'None', 'Allow')))
      }
    }

    if (-not (Test-Path -LiteralPath $d)) {
      # Create with restrictive ACL atomically so inheritance never briefly opens the directory.
      [void][IO.Directory]::CreateDirectory($d, $acl)
      Assert-NoReparsePoint $d $StopAt
    } else {
      Assert-NoReparsePointTree $d $StopAt
      if ($OwnerSid -and -not (Test-TrustedAdminOwner $d)) {
        Write-Log "WARNING: taking ownership of pre-existing directory $d."
      }
      [IO.Directory]::SetAccessControl($d, $acl)
    }
  }
}

function Import-PublisherCertificate {
  # Legacy PFX bridging support only: never import a certificate without an explicit
  # build-pinned SHA-256 hash, Admin/SYSTEM-owned non-reparse directory, non-CA BasicConstraints,
  # and strict Code Signing EKU (1.3.6.1.5.5.7.3.3 only).
  if (-not $ExpectedCertSha256) {
    Write-Log 'No ExpectedCertSha256 supplied: skipping publisher certificate import.'
    return
  }
  Assert-NoReparsePoint $script:ScriptRoot
  if (-not (Test-TrustedAdminOwner $script:ScriptRoot)) {
    throw [ProvisionError]::new(22, 'Refusing publisher.cer from a non-administrator-owned folder.')
  }
  $cer = Join-Path $script:ScriptRoot 'publisher.cer'
  if (-not (Test-Path -LiteralPath $cer -PathType Leaf)) {
    throw [ProvisionError]::new(22, 'Expected publisher.cer is missing.')
  }
  Assert-NoReparsePoint $cer
  $actual = Get-Sha256Hex $cer
  if ($actual -ine $ExpectedCertSha256) {
    throw [ProvisionError]::new(22, "publisher.cer SHA-256 mismatch (expected $ExpectedCertSha256, got $actual).")
  }
  try {
    $cert = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2 $cer
    $bc = $cert.Extensions |
      Where-Object { $_ -is [Security.Cryptography.X509Certificates.X509BasicConstraintsExtension] } |
      Select-Object -First 1
    if ($null -ne $bc -and $bc.CertificateAuthority) {
      throw [ProvisionError]::new(22, 'Refusing publisher.cer with BasicConstraints CA=true.')
    }
    $eku = $cert.Extensions |
      Where-Object { $_ -is [Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension] } |
      Select-Object -First 1
    $oids = @()
    if ($null -ne $eku) {
      foreach ($oid in $eku.EnhancedKeyUsages) { $oids += $oid.Value }
    }
    if ($oids.Count -ne 1 -or $oids[0] -ne '1.3.6.1.5.5.7.3.3') {
      throw [ProvisionError]::new(22, 'Refusing publisher.cer: EKU must be strictly Code Signing (1.3.6.1.5.5.7.3.3 only).')
    }
    foreach ($storeName in @('Root', 'TrustedPublisher')) {
      $store = New-Object System.Security.Cryptography.X509Certificates.X509Store($storeName, 'LocalMachine')
      $store.Open('ReadWrite')
      try {
        $present = @($store.Certificates | Where-Object { $_.Thumbprint -eq $cert.Thumbprint }).Count -gt 0
        if (-not $present) {
          $store.Add($cert)
          Write-Log "Publisher certificate $($cert.Thumbprint) ($($cert.Subject)) added to LocalMachine\$storeName."
        }
      } finally { $store.Close() }
    }
  } catch [ProvisionError] {
    throw
  } catch {
    Write-Log "WARNING: could not trust the publisher certificate: $($_.Exception.Message). Updates will not install until Repair succeeds."
  }
}

function Grant-ServiceBackupAccess {
  Assert-NoReparsePoint $script:BackupDir $RealProgramData
  Assert-NoReparsePoint $script:BackupStagingDir $RealProgramData
  $serviceAccountSid = (New-Object System.Security.Principal.NTAccount $ServiceSid).Translate([Security.Principal.SecurityIdentifier])
  $dirCreateRights = [Security.AccessControl.FileSystemRights]::ReadAndExecute -bor
                     [Security.AccessControl.FileSystemRights]::WriteData -bor
                     [Security.AccessControl.FileSystemRights]::AppendData
  $acl = [IO.Directory]::GetAccessControl($script:BackupDir)
  $acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule(
    $serviceAccountSid, $dirCreateRights, 'ContainerInherit', 'None', 'Allow')))
  $acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule(
    $serviceAccountSid, 'Modify', 'ObjectInherit', 'InheritOnly', 'Allow')))
  [IO.Directory]::SetAccessControl($script:BackupDir, $acl)

  $stagingAcl = [IO.Directory]::GetAccessControl($script:BackupStagingDir)
  $stagingAcl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule(
    $serviceAccountSid, 'ReadAndExecute', 'ContainerInherit, ObjectInherit', 'None', 'Allow')))
  [IO.Directory]::SetAccessControl($script:BackupStagingDir, $stagingAcl)
}

function Initialize-BackupStatusFile(
  [string] $OwnerSid = 'S-1-5-32-544',
  [string] $StopAt = $RealProgramData,
  [string[]] $AdminSids = @('S-1-5-18', 'S-1-5-32-544'),
  [Security.Principal.SecurityIdentifier[]] $AccessSids = @()
) {
  Assert-NoReparsePoint $script:BackupStatusFile $StopAt
  $acl = New-Object System.Security.AccessControl.FileSecurity
  $acl.SetAccessRuleProtection($true, $false)
  if ($OwnerSid) {
    $acl.SetOwner((New-Object System.Security.Principal.SecurityIdentifier $OwnerSid))
  }
  foreach ($sid in $AdminSids) {
    $id = New-Object System.Security.Principal.SecurityIdentifier $sid
    $acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule(
      $id, 'FullControl', 'Allow')))
  }
  $statusUpdateRights = [Security.AccessControl.FileSystemRights]::ReadAndExecute -bor
                        [Security.AccessControl.FileSystemRights]::Write
  foreach ($accessId in $AccessSids) {
    $acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule(
      $accessId, $statusUpdateRights, 'Allow')))
  }
  if (-not (Test-Path -LiteralPath $script:BackupStatusFile)) {
    $fs = $null
    try {
      $fs = New-Object IO.FileStream($script:BackupStatusFile, [IO.FileMode]::CreateNew, [Security.AccessControl.FileSystemRights]'Write, ReadPermissions, ChangePermissions, TakeOwnership', [IO.FileShare]::None, 4096, [IO.FileOptions]::None)
      $fs.SetAccessControl($acl)
    } finally {
      if ($fs) { $fs.Dispose() }
    }
  } else {
    [IO.File]::SetAccessControl($script:BackupStatusFile, $acl)
  }
}

# A PC set up before the rename keeps its database password, sign-in secret, backups and
# attachments: its folder becomes the new one. When it cannot be moved (a file in it is
# open), this run keeps using it, as the app does.
function Move-LegacyDataRoot {
  if ($DataRoot -ne $DefaultDataRoot) { return '' }
  $legacyConfig = Join-Path $LegacyDataRoot 'machine.json'
  if (-not (Test-Path -LiteralPath $LegacyDataRoot)) { return '' }
  Assert-NoReparsePointTree $LegacyDataRoot $RealProgramData
  if (-not (Test-TrustedAdminOwner $LegacyDataRoot)) {
    return "WARNING: ignoring untrusted non-administrator-owned legacy folder $LegacyDataRoot."
  }
  if (Test-Path -LiteralPath $legacyConfig) {
    Assert-NoReparsePoint $legacyConfig $RealProgramData
    if (-not (Test-TrustedAdminOwner $legacyConfig)) {
      return "WARNING: ignoring untrusted legacy machine.json in $LegacyDataRoot."
    }
  } else {
    return ''
  }
  if (Test-Path -LiteralPath (Join-Path $DataRoot 'machine.json')) { return '' }
  if (-not (Test-Path -LiteralPath $DataRoot)) {
    try {
      Move-Item -LiteralPath $LegacyDataRoot -Destination $DataRoot
      return "Moved $LegacyDataRoot to $DataRoot."
    } catch {
      Use-DataRoot $LegacyDataRoot
      return "Could not move $LegacyDataRoot ($($_.Exception.Message)); using it as it is."
    }
  }
  Assert-NoReparsePoint $DataRoot $RealProgramData
  Use-DataRoot $LegacyDataRoot
  return "$DefaultDataRoot exists without machine.json; using $LegacyDataRoot as it is."
}

function Assert-ApprovableSid([string] $Sid) {
  if (-not $Sid) { return }
  $rid = 0
  $isIndividual = ($Sid -match '^S-1-5-21(-\d+){4}$') -and [uint64]::TryParse(($Sid -split '-')[-1], [ref] $rid) -and ($rid -ge 1000)
  if (($Sid -in $script:BroadSids) -or -not $isIndividual) {
    throw [ProvisionError]::new(50, 'The Windows user to approve is not an individual local or domain account.')
  }
}

function Initialize-AccessGroup {
  Assert-ApprovableSid $ApproveUserSid
  $path = "WinNT://./$AccessGroup,group"
  if (-not [System.DirectoryServices.DirectoryEntry]::Exists($path)) {
    $created = ([ADSI]'WinNT://.').Create('group', $AccessGroup)
    # Every call below is silenced: PowerShell returns whatever is left on the output
    # stream, so one stray value would make the caller receive an array, not the SID.
    [void]$created.Put('Description', 'Windows users allowed to run Modulus on this PC')
    [void]$created.SetInfo()
    Write-Log "Created local group '$AccessGroup'."
  }
  $group = [ADSI]$path
  $groupSid = New-Object Security.Principal.SecurityIdentifier(([byte[]] $group.Properties['objectSid'].Value), 0)
  if ($ApproveUserSid) {
    Approve-WindowsUser $group $ApproveUserSid
  }
  return $groupSid
}

# Reads membership from the group itself. IsMember() answers false for a member that was
# added by SID, which would make every later repair try to add that member again.
function Test-GroupHasSid($Group, [string] $Sid) {
  foreach ($member in @($Group.Invoke('Members'))) {
    try {
      $entry = New-Object System.DirectoryServices.DirectoryEntry($member)
      $bytes = [byte[]] $entry.InvokeGet('objectSid')
      if ((New-Object Security.Principal.SecurityIdentifier($bytes, 0)).Value -eq $Sid) {
        return $true
      }
    } catch {
      continue
    }
  }
  return $false
}

# A repair runs on PCs that have already been repaired, so approving a user has to succeed
# when that user is approved already: this step must never be what fails a second repair.
# The account is checked here as well, so no caller can reach the group with another SID.
function Approve-WindowsUser($Group, [string] $Sid) {
  Assert-ApprovableSid $Sid
  if (Test-GroupHasSid $Group $Sid) {
    Write-Log "Windows user $Sid is already approved for '$AccessGroup'."
    return
  }
  try {
    [void]$Group.Add("WinNT://$Sid")
  } catch {
    # ERROR_MEMBER_IN_ALIAS (0x80070562) means another repair added them first.
    $alreadyMember = $false
    $ex = $_.Exception
    while ($ex -and -not $alreadyMember) {
      if ($ex.HResult -eq -2147023518) { $alreadyMember = $true }
      $ex = $ex.InnerException
    }
    if (-not $alreadyMember -and -not (Test-GroupHasSid $Group $Sid)) { throw }
    Write-Log "Windows user $Sid is already approved for '$AccessGroup'."
    return
  }
  Write-Log "Approved Windows user $Sid for '$AccessGroup'."
}

function New-ConfigFileSecurity([Security.Principal.SecurityIdentifier] $GroupSid) {
  $acl = New-Object System.Security.AccessControl.FileSecurity
  $acl.SetAccessRuleProtection($true, $false)
  $acl.SetOwner((New-Object Security.Principal.SecurityIdentifier 'S-1-5-32-544'))
  foreach ($sid in @('S-1-5-18', 'S-1-5-32-544')) {
    $acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule(
      (New-Object Security.Principal.SecurityIdentifier $sid), 'FullControl', 'Allow')))
  }
  $readers = @($GroupSid)
  if ($ApproveUserSid) { $readers += New-Object Security.Principal.SecurityIdentifier $ApproveUserSid }
  foreach ($reader in $readers) {
    $acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule($reader, 'ReadAndExecute', 'Allow')))
  }
  return , $acl
}

function Test-ConfigOpenToEveryone([string] $Path, [string[]] $AllowedSids = @()) {
  try {
    $acl = Get-Acl -LiteralPath $Path
    if (-not $acl.AreAccessRulesProtected) { return $true }
    $restricted = @('S-1-3-0', 'S-1-5-32-547')
    $permitted = @('S-1-5-18', 'S-1-5-32-544') + @($AllowedSids | Where-Object { $_ })
    foreach ($rule in $acl.Access) {
      if ($rule.IsInherited) { return $true }
      if ($rule.AccessControlType -ne 'Allow') { continue }
      $sid = $rule.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value
      if (($sid -in $script:BroadSids) -or ($sid -in $restricted)) { return $true }
      if ($AllowedSids.Count -gt 0 -and $sid -notin $permitted) { return $true }
    }
    return $false
  } catch {
    return $true
  }
}

function Read-ExistingConfig([string[]] $AllowedSids = @()) {
  if (-not $script:TrustExistingConfig) {
    Write-Log 'WARNING: pre-existing machine.json was not administrator-owned; ignoring its secrets and regenerating.'
    return $null
  }
  if (-not (Test-Path -LiteralPath $ConfigPath -PathType Leaf)) { return $null }
  Assert-NoReparsePoint $ConfigPath $RealProgramData
  if (Test-ConfigOpenToEveryone $ConfigPath $AllowedSids) {
    Write-Log 'WARNING: pre-existing machine.json had overly broad or unexpected read permissions; treating its secrets as exposed and replacing them.'
    return $null
  }
  try { return (Get-Content -LiteralPath $ConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json) }
  catch { Write-Log "WARNING: existing machine.json is unreadable; it will be rewritten."; return $null }
}

# --------------------------------------------------------------------------
try {
  Assert-AllowedDataRoot $DataRoot
} catch [ProvisionError] {
  Write-Error $_.Exception.Message
  exit $_.Exception.Code
}

$principal = New-Object Security.Principal.WindowsPrincipal ([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  if ($RequireElevated) {
    Write-Error 'Provisioning requires elevation (-RequireElevated).'
    exit 10
  }
  $scriptDir = Split-Path -Parent $PSCommandPath
  try {
    Assert-NoReparsePoint $PSCommandPath
    if (-not (Test-TrustedAdminOwner $scriptDir) -or -not (Test-TrustedAdminOwner $PSCommandPath)) {
      Write-Error 'Refusing self-elevation from a non-administrator-owned location.'
      exit 10
    }
  } catch {
    Write-Error $_.Exception.Message
    exit 10
  }

  $q = { param([string] $v) "'" + ($v -replace "'", "''") + "'" }
  $forwardArgs = @(
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', (& $q $PSCommandPath),
    '-RequireElevated',
    '-InstanceName', (& $q $InstanceName),
    '-Port', "$Port",
    '-DataRoot', (& $q $DataRoot)
  )
  if ($SqlInstaller) { $forwardArgs += @('-SqlInstaller', (& $q $SqlInstaller)) }
  if ($ExpectedSqlSha256) { $forwardArgs += @('-ExpectedSqlSha256', (& $q $ExpectedSqlSha256)) }
  if ($ExpectedCertSha256) { $forwardArgs += @('-ExpectedCertSha256', (& $q $ExpectedCertSha256)) }
  if ($ServiceOnly) { $forwardArgs += '-ServiceOnly' }
  if ($ApprovalOnly) { $forwardArgs += '-ApprovalOnly' }
  if ($Beta) { $forwardArgs += '-Beta' }
  if ($ApproveUserSid) { $forwardArgs += @('-ApproveUserSid', (& $q $ApproveUserSid)) }

  $elevatedCmd = @(
    "`$ErrorActionPreference = 'Stop'",
    "`$sys = [Environment]::GetFolderPath('System')",
    "`$win = [Environment]::GetFolderPath('Windows')",
    "`$env:PSModulePath = Join-Path `$sys 'WindowsPowerShell\v1.0\Modules'",
    "`$env:PATH = `"`$sys;`$win`"",
    "`$ps = Join-Path `$sys 'WindowsPowerShell\v1.0\powershell.exe'",
    "& `$ps @($($forwardArgs -join ', '))",
    'exit $LASTEXITCODE'
  ) -join "`n"
  $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($elevatedCmd))
  try {
    $p = Start-Process -FilePath $script:PowerShellExe `
      -ArgumentList "-NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand $encoded" `
      -Verb RunAs -Wait -PassThru -WindowStyle Hidden
  } catch {
    exit 11 # administrator approval declined
  }
  exit $p.ExitCode
}

$exitCode = 0
try {
  $principal = New-Object Security.Principal.WindowsPrincipal ([Security.Principal.WindowsIdentity]::GetCurrent())
  if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw [ProvisionError]::new(10, 'Provisioning must run as administrator.')
  }

  # Reaching this line elevated is the approval: nothing on the PC is changed.
  if ($ApprovalOnly) {
    if ((Test-Path -LiteralPath $script:LogDir) -and (Test-TrustedAdminOwner $script:DataRoot) -and (Test-TrustedAdminOwner $script:LogDir)) {
      Enable-FileLogging
    }
    Write-Log 'A Windows administrator approved replacing the lost Modulus administrator password.'
    exit 0
  }

  if ($ApproveUserSid) {
    if ($ServiceOnly) { throw [ProvisionError]::new(50, 'A Windows user cannot be approved during a connection repair.') }
    Assert-ApprovableSid $ApproveUserSid
  }

  Write-Log "=== Provisioning start (instance $InstanceName, port $Port) ==="
  Assert-NoReparsePoint $script:DataRoot $RealProgramData
  if (-not $ServiceOnly) {
    $moved = Move-LegacyDataRoot
    if ($moved) { Write-Log $moved }

    Assert-NoReparsePoint $script:DataRoot $RealProgramData
    if (Test-Path -LiteralPath $script:DataRoot) {
      if (-not (Test-TrustedAdminOwner $script:DataRoot)) {
        $script:TrustExistingConfig = $false
        Write-Log "WARNING: pre-existing $($script:DataRoot) was not administrator-owned; taking ownership and ignoring prior machine.json."
      }
    }
    if (Test-Path -LiteralPath $script:ConfigPath) {
      Assert-NoReparsePoint $script:ConfigPath $RealProgramData
      if (-not (Test-TrustedAdminOwner $script:ConfigPath)) {
        $script:TrustExistingConfig = $false
      }
    }
    foreach ($checkPath in @($script:LogDir, $script:BackupDir, $script:BackupStagingDir, $script:UploadsDir, $script:BackupStatusFile, "$($script:ConfigPath).tmp")) {
      Assert-NoReparsePoint $checkPath $RealProgramData
    }
    $groupSid = Initialize-AccessGroup
    if ($groupSid -isnot [Security.Principal.SecurityIdentifier]) {
      throw [ProvisionError]::new(50, "Could not read the SID of local group '$AccessGroup'.")
    }
    $accessSids = New-Object System.Collections.Generic.List[Security.Principal.SecurityIdentifier]
    $accessSids.Add($groupSid)
    if ($ApproveUserSid) { $accessSids.Add((New-Object Security.Principal.SecurityIdentifier $ApproveUserSid)) }
    Set-AccessControl -AccessSids ($accessSids.ToArray())
    Initialize-BackupStatusFile -AccessSids ($accessSids.ToArray())
    Enable-FileLogging
  } else {
    if ((Test-Path -LiteralPath $script:LogDir) -and (Test-TrustedAdminOwner $script:DataRoot) -and (Test-TrustedAdminOwner $script:LogDir)) {
      Enable-FileLogging
    }
  }

  # Runtime repair must never change SQL credentials, machine.json, data folders or
  # publisher trust while the app server is running with its existing configuration.
  if ($ServiceOnly) {
    if (-not (Get-Service -Name $ServiceName -ErrorAction SilentlyContinue)) {
      throw [ProvisionError]::new(40, "The existing database service $ServiceName is missing.")
    }
    Set-ServiceRecovery
    Start-SqlService $false
    Restore-DatabaseAccess
    Write-Log '=== Service connection repair complete ==='
    exit 0
  }

  Import-PublisherCertificate

  if (-not (Get-Service -Name $ServiceName -ErrorAction SilentlyContinue)) {
    Install-SqlExpress
  } else {
    Write-Log "Instance $InstanceName already installed."
  }

  $instanceId = Get-InstanceRegistryId
  if (-not $instanceId) { throw [ProvisionError]::new(40, "Instance $InstanceName is not registered in the SQL Server registry.") }
  $net = Set-NetworkConfiguration $instanceId
  Set-FirewallRule $net.LoopbackOnly
  Start-SqlService $net.Changed
  Restore-DatabaseAccess
  Set-ServiceRecovery
  Grant-ServiceBackupAccess

  # Logins: connect as the elevated Windows administrator (sysadmin via BUILTIN\Administrators).
  $allowedReaderSids = New-Object System.Collections.Generic.List[string]
  $allowedReaderSids.Add($groupSid.Value)
  if ($ApproveUserSid) { $allowedReaderSids.Add($ApproveUserSid) }
  try {
    foreach ($member in (Get-LocalGroupMember -Name $AccessGroup -ErrorAction Stop)) {
      if ($member.SID -and $member.SID.Value -and -not $allowedReaderSids.Contains($member.SID.Value)) {
        $allowedReaderSids.Add($member.SID.Value)
      }
    }
  } catch {
    # Ignore if LocalAccounts query is unavailable; group SID and ApproveUserSid remain permitted.
  }
  $existing = Read-ExistingConfig ($allowedReaderSids.ToArray())
  $appPassword = $null
  if ($existing -and $existing.PSObject.Properties['sql'] -and $existing.sql.password -match '^[A-Za-z0-9]{24,}$') {
    $appPassword = $existing.sql.password
  } else {
    $appPassword = New-Secret 32
  }
  $webPassword = $null
  if ($existing -and $existing.PSObject.Properties['sqlWeb'] -and $existing.sqlWeb -and $existing.sqlWeb.password -match '^[A-Za-z0-9]{24,}$') {
    $webPassword = $existing.sqlWeb.password
  } else {
    $webPassword = New-Secret 32
  }
  $authSecret = $null
  if ($existing -and $existing.PSObject.Properties['authSecret'] -and "$($existing.authSecret)".Length -ge 32) {
    $authSecret = $existing.authSecret
  } else {
    $bytes = New-Object byte[] 32
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    $authSecret = [Convert]::ToBase64String($bytes)
  }

  $adminCs = "Server=tcp:127.0.0.1,$Port;Database=master;Integrated Security=SSPI;Connect Timeout=30"
  $saPassword = New-Secret 32
  $loginSql = @"
SET NOCOUNT ON;
IF SUSER_ID(N'$AppLogin') IS NULL
    CREATE LOGIN [$AppLogin] WITH PASSWORD = N'$appPassword', CHECK_POLICY = OFF, CHECK_EXPIRATION = OFF, DEFAULT_DATABASE = [master];
ELSE
    ALTER LOGIN [$AppLogin] WITH PASSWORD = N'$appPassword', CHECK_POLICY = OFF, CHECK_EXPIRATION = OFF;
ALTER LOGIN [$AppLogin] ENABLE;
IF DB_ID(N'$Database') IS NULL
    CREATE DATABASE [$Database];
IF EXISTS (SELECT 1 FROM sys.databases WHERE name = N'$Database' AND is_read_committed_snapshot_on = 0)
    ALTER DATABASE [$Database] SET READ_COMMITTED_SNAPSHOT ON WITH ROLLBACK IMMEDIATE;
-- Least privilege (ADR-0032): desktop helper owns ONLY its database (no sysadmin, no dbcreator);
-- the web server login runs in app_executor with EXECUTE on schema dbo only.
IF IS_SRVROLEMEMBER(N'sysadmin', N'$AppLogin') = 1 ALTER SERVER ROLE [sysadmin] DROP MEMBER [$AppLogin];
IF IS_SRVROLEMEMBER(N'dbcreator', N'$AppLogin') = 1 ALTER SERVER ROLE [dbcreator] DROP MEMBER [$AppLogin];
-- RESTORE VERIFYONLY, FILELISTONLY and HEADERONLY all demand CREATE DATABASE permission even
-- though they create nothing. Without it the pre-upgrade backup cannot be verified, so the app
-- refuses to start, and a restore cannot read the backup's file list. Granted on its own rather
-- than through dbcreator, which would also carry ALTER ANY DATABASE over every database here.
GRANT CREATE ANY DATABASE TO [$AppLogin];
IF SUSER_SID(N'$AppLogin') <> (SELECT owner_sid FROM sys.databases WHERE name = N'$Database')
    ALTER AUTHORIZATION ON DATABASE::[$Database] TO [$AppLogin];
IF SUSER_ID(N'$WebLogin') IS NULL
    CREATE LOGIN [$WebLogin] WITH PASSWORD = N'$webPassword', CHECK_POLICY = OFF, CHECK_EXPIRATION = OFF, DEFAULT_DATABASE = [$Database];
ELSE
    ALTER LOGIN [$WebLogin] WITH PASSWORD = N'$webPassword', CHECK_POLICY = OFF, CHECK_EXPIRATION = OFF, DEFAULT_DATABASE = [$Database];
ALTER LOGIN [$WebLogin] ENABLE;
IF IS_SRVROLEMEMBER(N'sysadmin', N'$WebLogin') = 1 ALTER SERVER ROLE [sysadmin] DROP MEMBER [$WebLogin];
IF IS_SRVROLEMEMBER(N'dbcreator', N'$WebLogin') = 1 ALTER SERVER ROLE [dbcreator] DROP MEMBER [$WebLogin];
IF DB_ID(N'$Database') IS NOT NULL
    EXEC(N'USE [$Database];
DECLARE @principal SYSNAME = (SELECT name FROM sys.database_principals WHERE sid = SUSER_SID(N''$AppLogin''));
IF @principal IS NULL BEGIN CREATE USER [$AppLogin] FOR LOGIN [$AppLogin]; SET @principal = N''$AppLogin''; END;
IF @principal <> N''dbo'' AND ISNULL(IS_ROLEMEMBER(N''db_owner'', @principal), 0) = 0
BEGIN
    DECLARE @grant NVARCHAR(400) = N''ALTER ROLE [db_owner] ADD MEMBER '' + QUOTENAME(@principal) + N'';'';
    EXEC(@grant);
END;
IF DATABASE_PRINCIPAL_ID(N''app_executor'') IS NULL CREATE ROLE [app_executor];
GRANT EXECUTE ON SCHEMA::[dbo] TO [app_executor];
DECLARE @webPrincipal SYSNAME = (SELECT name FROM sys.database_principals WHERE sid = SUSER_SID(N''$WebLogin''));
DECLARE @staleId INT = (SELECT principal_id FROM sys.database_principals WHERE name = N''$WebLogin'' AND type <> N''R'');
IF @webPrincipal IS NULL AND @staleId IS NOT NULL
BEGIN
    DECLARE @drop NVARCHAR(MAX) = N'''';
    SELECT @drop += N''ALTER AUTHORIZATION ON SCHEMA::'' + QUOTENAME(name) + N'' TO dbo;''
    FROM sys.schemas WHERE principal_id = @staleId;
    SELECT @drop += N''ALTER AUTHORIZATION ON ROLE::'' + QUOTENAME(name) + N'' TO dbo;''
    FROM sys.database_principals WHERE type = N''R'' AND owning_principal_id = @staleId;
    SET @drop += N''DROP USER [$WebLogin];'';
    EXEC(@drop);
END;
IF @webPrincipal IS NULL BEGIN CREATE USER [$WebLogin] FOR LOGIN [$WebLogin]; SET @webPrincipal = N''$WebLogin''; END;
IF ISNULL(IS_ROLEMEMBER(N''app_executor'', @webPrincipal), 0) = 0
BEGIN
    DECLARE @addWeb NVARCHAR(400) = N''ALTER ROLE [app_executor] ADD MEMBER '' + QUOTENAME(@webPrincipal) + N'';'';
    EXEC(@addWeb);
END;
IF ISNULL(IS_ROLEMEMBER(N''db_owner'', @webPrincipal), 0) = 1
BEGIN
    DECLARE @dropOwner NVARCHAR(400) = N''ALTER ROLE [db_owner] DROP MEMBER '' + QUOTENAME(@webPrincipal) + N'';'';
    EXEC(@dropOwner);
END;');
EXEC sp_configure N'show advanced options', 1; RECONFIGURE;
EXEC sp_configure N'xp_cmdshell', 0; RECONFIGURE;
EXEC sp_configure N'Ole Automation Procedures', 0; RECONFIGURE;
EXEC sp_configure N'clr enabled', 0; RECONFIGURE;
EXEC sp_configure N'show advanced options', 0; RECONFIGURE;
ALTER LOGIN [sa] WITH PASSWORD = N'$saPassword';
ALTER LOGIN [sa] DISABLE;
SELECT 1;
"@
  # The access group and the file's permissions are settled before the passwords change.
  # Nothing here can undo a password SQL Server has already accepted, so a failure after
  # the rotation but before machine.json is written locks this PC out of its own data.
  if (-not $groupSid) {
    $groupSid = Initialize-AccessGroup
    if ($groupSid -isnot [Security.Principal.SecurityIdentifier]) {
      throw [ProvisionError]::new(50, "Could not read the SID of local group '$AccessGroup'.")
    }
  }
  $fileAcl = New-ConfigFileSecurity $groupSid

  try {
    Invoke-Sql $adminCs $loginSql | Out-Null
  } catch {
    throw [ProvisionError]::new(50, "Configuring SQL logins failed: $($_.Exception.Message)")
  }
  Write-Log "Logins '$AppLogin' (db owner + create database, no dbcreator/sysadmin) and '$WebLogin' (app_executor) configured; 'sa' disabled."

  $config = [ordered]@{
    schemaVersion    = 1
    sql              = [ordered]@{
      instanceName = $InstanceName
      host         = '127.0.0.1'
      port         = $Port
      database     = $Database
      user         = $AppLogin
      password     = $appPassword
    }
    sqlWeb           = [ordered]@{
      instanceName = $InstanceName
      host         = '127.0.0.1'
      port         = $Port
      database     = $Database
      user         = $WebLogin
      password     = $webPassword
    }
    authSecret       = $authSecret
    backupDir        = $BackupDir
    # Added by F1 (ADR-0026); schemaVersion stays 1 so 1.0.x apps on this PC still read the file.
    uploadsDir       = $UploadsDir
    accessGroup      = $AccessGroup
    provisionedAtUtc = (Get-Date).ToUniversalTime().ToString('o')
  }
  $jsonBytes = (New-Object Text.UTF8Encoding $false).GetBytes(($config | ConvertTo-Json -Depth 5))
  $tmp = Join-Path $DataRoot ("machine." + [guid]::NewGuid().ToString('N') + '.tmp')
  $fs = $null
  try {
    $fs = New-Object IO.FileStream($tmp, [IO.FileMode]::CreateNew, [Security.AccessControl.FileSystemRights]'Write, ReadPermissions, ChangePermissions, TakeOwnership', [IO.FileShare]::None, 4096, [IO.FileOptions]::None)
    $fs.SetAccessControl($fileAcl)
    $fs.Write($jsonBytes, 0, $jsonBytes.Length)
    $fs.Dispose()
    $fs = $null
    Assert-NoReparsePoint $ConfigPath $RealProgramData
    Move-Item -LiteralPath $tmp -Destination $ConfigPath -Force
  } catch {
    if ($fs) { $fs.Dispose() }
    Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
    throw [ProvisionError]::new(
      50,
      "The new database passwords were set but $ConfigPath could not be written: $($_.Exception.Message). Run Repair again to finish.")
  }
  Write-Log "Wrote $ConfigPath"

  # Prove both the app helper login and least-privilege web login work before declaring success.
  $appCs = "Server=tcp:127.0.0.1,$Port;Database=$Database;User ID=$AppLogin;Password=$appPassword;Connect Timeout=30"
  try { Invoke-Sql $appCs 'SELECT 1' | Out-Null } catch {
    throw [ProvisionError]::new(50, "The app login could not connect: $($_.Exception.Message)")
  }
  # An unfinished restore leaves the database open to its owner only, until the app finishes it.
  $webDatabase = $Database
  if ((Invoke-Sql $adminCs "SELECT user_access_desc FROM sys.databases WHERE name = N'$Database';") -eq 'RESTRICTED_USER') {
    $webDatabase = 'master'
  }
  $webCs = "Server=tcp:127.0.0.1,$Port;Database=$webDatabase;User ID=$WebLogin;Password=$webPassword;Connect Timeout=30"
  try { Invoke-Sql $webCs 'SELECT 1' | Out-Null } catch {
    throw [ProvisionError]::new(50, "The web login could not connect: $($_.Exception.Message)")
  }
  Write-Log '=== Provisioning complete ==='
} catch [ProvisionError] {
  $exitCode = $_.Exception.Code
  Write-Log "ERROR ($exitCode): $($_.Exception.Message)"
} catch {
  $exitCode = 1
  Write-Log "ERROR: $($_.Exception.Message)"
  Write-Log $_.ScriptStackTrace
}
exit $exitCode
