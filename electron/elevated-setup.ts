import { createHash } from "crypto";
import { createReadStream } from "fs";
import path from "path";

/**
 * The elevated run of provision.ps1 starts from a per-user install folder that the signed-in
 * user can rewrite. Nothing from that folder runs as administrator directly: the elevated
 * process (its command line cannot be changed once approved) copies the files into a folder
 * only administrators can write, checks the copies against the hashes this build shipped with,
 * and runs the copy.
 */

/** Exit code of the elevated step when a setup file does not match what this build shipped with. */
export const SETUP_FILE_UNVERIFIED = 21;

export const PROVISION_FILE = "provision.ps1";
export const REMOVE_ALL_USERS_FILE = "remove-all-users-install.ps1";
export const STAGE_RESTORE_FILE = "stage-restore.ps1";
export const PUBLISHER_FILE = "publisher.cer";
export const SQL_MEDIA_FILE = "SQLEXPR_x64_ENU.exe";

const SYSTEM_SID = "S-1-5-18";
const ADMINISTRATORS_SID = "S-1-5-32-544";
const SHA256_HEX = /^[0-9a-f]{64}$/i;
const SAFE_FILE_NAME = /^[A-Za-z0-9._-]+$/;

const MAX_BYTES_BY_NAME: Readonly<Record<string, number>> = {
  [PROVISION_FILE]: 2 * 1024 * 1024,
  [REMOVE_ALL_USERS_FILE]: 2 * 1024 * 1024,
  [PUBLISHER_FILE]: 64 * 1024,
  [SQL_MEDIA_FILE]: 600 * 1024 * 1024,
};

export type SetupHashes = Readonly<Partial<Record<string, string>>>;

export interface SetupFile {
  name: string;
  source: string;
  sha256: string;
  maxBytes?: number;
}

export interface ElevatedRun {
  powershell: string;
  script: SetupFile;
  certificate?: SetupFile;
  installer?: SetupFile;
  args: readonly string[];
  stagingRoot?: string;
  allowedSids?: readonly string[];
}

// PowerShell also ends a single-quoted string at the typographic quotes U+2018 to U+201B.
const quote = (value: string) => `'${value.replace(/['\u2018-\u201b]/g, "$&$&")}'`;

function maxBytesFor(file: SetupFile): number {
  return file.maxBytes ?? MAX_BYTES_BY_NAME[file.name] ?? 2 * 1024 * 1024;
}

function checked(file: SetupFile): SetupFile {
  if (!SAFE_FILE_NAME.test(file.name) || file.name === "." || file.name === "..") {
    throw new Error(`Invalid setup file name: ${file.name}.`);
  }
  if (!SHA256_HEX.test(file.sha256)) throw new Error(`No valid checksum for ${file.name}.`);
  return file;
}

export function buildElevatedBootstrap(run: ElevatedRun): string {
  const script = checked(run.script);
  const certificate = run.certificate ? checked(run.certificate) : undefined;
  const installer = run.installer ? checked(run.installer) : undefined;
  const sids = run.allowedSids ?? [SYSTEM_SID, ADMINISTRATORS_SID];
  const root = run.stagingRoot ? quote(run.stagingRoot) : "(Join-Path $WinDir 'Temp')";
  const stageCall = (file: SetupFile) =>
    `Copy-Verified ${quote(file.source)} ${quote(file.name)} ${quote(file.sha256)} ${maxBytesFor(file)}`;

  return [
    "$ErrorActionPreference = 'Stop'",
    "$SysDir = [Environment]::GetFolderPath('System')",
    "$WinDir = [Environment]::GetFolderPath('Windows')",
    "$env:PSModulePath = Join-Path $SysDir 'WindowsPowerShell\\v1.0\\Modules'",
    '$env:PATH = "$SysDir;$WinDir"',
    "$psExe = Join-Path $SysDir 'WindowsPowerShell\\v1.0\\powershell.exe'",
    "$code = 1",
    "$work = $null",
    "function Copy-Verified([string] $Source, [string] $Name, [string] $Sha256, [long] $MaxBytes) {",
    "  if (-not (Test-Path -LiteralPath $Source -PathType Leaf)) { return 'absent' }",
    "  if (([IO.File]::GetAttributes($Source) -band [IO.FileAttributes]::ReparsePoint) -ne 0) { return 'mismatch' }",
    "  $target = Join-Path $work $Name",
    "  $buf = New-Object byte[] 65536",
    "  $total = [long]0",
    "  $in = $null; $out = $null; $sha = $null; $ok = $false",
    "  try {",
    "    $in = [IO.File]::Open($Source, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)",
    "    $out = [IO.File]::Open($target, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)",
    "    $sha = [Security.Cryptography.SHA256]::Create()",
    "    while (($n = $in.Read($buf, 0, $buf.Length)) -gt 0) {",
    "      $total += $n",
    "      if ($total -gt $MaxBytes) { return 'mismatch' }",
    "      [void]$sha.TransformBlock($buf, 0, $n, $null, 0)",
    "      $out.Write($buf, 0, $n)",
    "    }",
    "    [void]$sha.TransformFinalBlock($buf, 0, 0)",
    "    $actual = ([BitConverter]::ToString($sha.Hash) -replace '-', '')",
    "    $ok = ($actual -ieq $Sha256)",
    "  } finally {",
    "    if ($out) { $out.Dispose() }",
    "    if ($in) { $in.Dispose() }",
    "    if ($sha) { $sha.Dispose() }",
    "    if (-not $ok -and (Test-Path -LiteralPath $target)) {",
    "      Remove-Item -LiteralPath $target -Force -ErrorAction SilentlyContinue",
    "    }",
    "  }",
    "  if (-not $ok) { return 'mismatch' }",
    "  return 'ok'",
    "}",
    "try {",
    "  $acl = New-Object System.Security.AccessControl.DirectorySecurity",
    "  $acl.SetAccessRuleProtection($true, $false)",
    !run.allowedSids
      ? `  $acl.SetOwner((New-Object System.Security.Principal.SecurityIdentifier('${ADMINISTRATORS_SID}')))`
      : "",
    `  foreach ($sid in @(${sids.map(quote).join(", ")})) {`,
    "    $id = New-Object System.Security.Principal.SecurityIdentifier($sid)",
    "    $acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule($id, 'FullControl', 'ContainerInherit, ObjectInherit', 'None', 'Allow')))",
    "  }",
    `  $work = Join-Path ${root} ('ModulusSetup-' + [guid]::NewGuid().ToString('N'))`,
    "  if ([IO.Directory]::Exists($work) -or [IO.File]::Exists($work)) { throw 'Staging path already exists.' }",
    "  [void][System.IO.Directory]::CreateDirectory($work, $acl)",
    "  if (([IO.File]::GetAttributes($work) -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'Staging path is a reparse point.' }",
    certificate ? `  $certStatus = ${stageCall(certificate)}` : "",
    installer ? `  $insStatus = ${stageCall(installer)}` : "",
    `  if ((${stageCall(script)}) -ne 'ok') {`,
    `    $code = ${SETUP_FILE_UNVERIFIED}`,
    certificate
      ? `  } elseif ($certStatus -eq 'mismatch') {\n    $code = ${SETUP_FILE_UNVERIFIED}`
      : "",
    installer
      ? `  } elseif ($insStatus -eq 'mismatch') {\n    $code = ${SETUP_FILE_UNVERIFIED}`
      : "",
    "  } else {",
    `    $arguments = @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $work ${quote(script.name)}), '-RequireElevated')`,
    certificate
      ? `    if ($certStatus -eq 'ok') { $arguments += @('-ExpectedCertSha256', ${quote(certificate.sha256)}) }`
      : "",
    installer
      ? `    if ($insStatus -eq 'ok') { $arguments += @('-SqlInstaller', (Join-Path $work ${quote(installer.name)}), '-ExpectedSqlSha256', ${quote(installer.sha256)}) }`
      : "",
    run.args.length ? `    $arguments += @(${run.args.map(quote).join(", ")})` : "",
    "    & $psExe @arguments",
    "    $code = $LASTEXITCODE",
    "  }",
    "} catch {",
    "  $code = 1",
    "} finally {",
    "  if ($work -and (Test-Path -LiteralPath $work) -and (([IO.File]::GetAttributes($work) -band [IO.FileAttributes]::ReparsePoint) -eq 0)) {",
    "    Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue",
    "  }",
    "}",
    "exit $code",
  ]
    .filter((line) => line !== "")
    .join("\n");
}

export function formatNsisSetupHashes(hashes: SetupHashes): string {
  const requireHash = (name: string): string => {
    const h = hashes[name];
    if (!h || !SHA256_HEX.test(h)) {
      throw new Error(`Missing or invalid SHA-256 hash for ${name}.`);
    }
    return h.toLowerCase();
  };
  const lines = [
    "; Generated by scripts/desktop/build.mjs — do not edit by hand.",
    `!define PM_PROVISION_SHA256 "${requireHash(PROVISION_FILE)}"`,
    `!define PM_REMOVE_OLD_SHA256 "${requireHash(REMOVE_ALL_USERS_FILE)}"`,
    `!define PM_SQL_MEDIA_SHA256 "${requireHash(SQL_MEDIA_FILE)}"`,
  ];
  const certHash = hashes[PUBLISHER_FILE];
  if (certHash) {
    if (!SHA256_HEX.test(certHash)) {
      throw new Error(`Invalid SHA-256 hash for ${PUBLISHER_FILE}.`);
    }
    lines.push(`!define PM_PUBLISHER_CER_SHA256 "${certHash.toLowerCase()}"`);
  }
  return `${lines.join("\n")}\n`;
}

export function encodeCommand(text: string): string {
  return Buffer.from(text, "utf16le").toString("base64");
}

export function decodeCommand(encoded: string): string {
  return Buffer.from(encoded, "base64").toString("utf16le");
}

export function hashFile(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    createReadStream(file)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", reject)
      .on("end", () => resolve(hash.digest("hex")));
  });
}

const comparable = (folder: string) =>
  path.win32
    .normalize(folder)
    .replace(/[\\/]+$/, "")
    .toLowerCase();

/** Whether this is one of the app's own folders directly under %ProgramData% for the channel. */
export function isAppDataRoot(folder: string, programData: string, beta = false): boolean {
  const wanted = comparable(folder);
  const allowed = beta ? ["Modulus Beta"] : ["Modulus", "Project Manager"];
  return allowed.some((name) => comparable(path.win32.join(programData, name)) === wanted);
}
