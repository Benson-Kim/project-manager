import { execFile } from "child_process";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { windowsSystemRoot } from "./app-folders";
import { compareVersions, isNewer } from "./update-policy";

export interface AuthenticodeProbeResult {
  Path?: string | null;
  Status?: string | null;
  Subject?: string | null;
  ProductVersion?: string | null;
  FileVersion?: string | null;
}

export type PowerShellRunner = (filePath: string) => Promise<AuthenticodeProbeResult>;

export interface VerifyInstallerOptions {
  filePath: string;
  expectedVersion: string;
  currentVersion: string;
  publisherNames: readonly string[];
  expectedSha512?: string;
  /**
   * The running build shipped unsigned on purpose, so there is no subject to compare against
   * and the digest carries the whole check. Only ever set from the build-sealed update
   * configuration (electron/integrity.ts), never from anything on disk.
   */
  allowUnsigned?: boolean;
  runProbe?: PowerShellRunner;
}

const VALID_PUBLISHER_SUBJECT_RE = /[=]/;

/** Parses an X.509 Distinguished Name string (e.g. "CN=Foo, O=Bar, C=GB") into a trimmed map. */
export function parseDistinguishedName(dn: string): Map<string, string> {
  const parts: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < dn.length; i++) {
    const ch = dn[i];
    if (ch === "\\" && i + 1 < dn.length) {
      cur += dn[i + 1];
      i++;
      continue;
    }
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (ch === "," && !inQuotes) {
      parts.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (cur) parts.push(cur);

  const map = new Map<string, string>();
  for (const part of parts) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim().toUpperCase();
    const val = part.slice(eq + 1).trim();
    if (key) map.set(key, val);
  }
  return map;
}

export function publisherSubjectMatches(
  signerSubject: string,
  expectedSubjects: readonly string[],
): boolean {
  if (expectedSubjects.length === 0) return false;
  const signer = parseDistinguishedName(signerSubject);
  for (const expected of expectedSubjects) {
    const trimmed = expected.trim();
    if (!trimmed) continue;
    if (!VALID_PUBLISHER_SUBJECT_RE.test(trimmed)) {
      if (signer.get("CN") === trimmed) return true;
      continue;
    }
    const want = parseDistinguishedName(trimmed);
    if (want.size > 0 && [...want.entries()].every(([k, v]) => signer.get(k) === v)) {
      return true;
    }
  }
  return false;
}

/**
 * Extracts canonical semver X.Y.Z from Windows PE VersionInfo strings (e.g. "1.2.3.0" -> "1.2.3").
 * Rejects non-zero 4th components against a 3-part expected version by preserving ".N".
 */
export function normalizePeVersion(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().replace(/^v/i, "");
  const m4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(trimmed);
  if (m4) {
    return m4[4] === "0" ? `${m4[1]}.${m4[2]}.${m4[3]}` : `${m4[1]}.${m4[2]}.${m4[3]}.${m4[4]}`;
  }
  const m3 = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(trimmed);
  return m3 ? `${m3[1]}.${m3[2]}.${m3[3]}` : null;
}

function sha512Base64File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha512");
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("base64")));
  });
}

function defaultPowerShellProbe(filePath: string): Promise<AuthenticodeProbeResult> {
  const sysRoot = windowsSystemRoot();
  const system32 = path.win32.join(sysRoot, "System32");
  const psExe = path.win32.join(system32, "WindowsPowerShell", "v1.0", "powershell.exe");
  const psModules = path.win32.join(system32, "WindowsPowerShell", "v1.0", "Modules");

  const script = [
    "$ErrorActionPreference = 'Stop'",
    "$p = $env:PM_VERIFY_INSTALLER_PATH",
    "$item = Get-Item -LiteralPath $p",
    "$sig = Get-AuthenticodeSignature -LiteralPath $p",
    "[PSCustomObject]@{",
    "  Path = $sig.Path",
    "  Status = $sig.Status.ToString()",
    "  Subject = if ($sig.SignerCertificate) { $sig.SignerCertificate.Subject } else { $null }",
    "  ProductVersion = $item.VersionInfo.ProductVersion",
    "  FileVersion = $item.VersionInfo.FileVersion",
    "} | ConvertTo-Json -Compress",
  ].join("; ");

  return new Promise((resolve, reject) => {
    execFile(
      psExe,
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
      {
        shell: false,
        windowsHide: true,
        timeout: 30_000,
        env: {
          SystemRoot: sysRoot,
          WINDIR: sysRoot,
          PATH: system32,
          PSModulePath: psModules,
          PM_VERIFY_INSTALLER_PATH: filePath,
        },
      },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error(`Authenticode probe failed: ${err.message}`));
          return;
        }
        const trimmedErr = String(stderr ?? "").trim();
        if (trimmedErr) {
          reject(new Error(`Authenticode probe wrote to stderr: ${trimmedErr}`));
          return;
        }
        try {
          const parsed = JSON.parse(String(stdout).trim()) as AuthenticodeProbeResult;
          resolve(parsed);
        } catch {
          reject(new Error("Authenticode probe produced invalid JSON output."));
        }
      },
    );
  });
}

/**
 * Fail-closed verification of a downloaded update installer:
 *  1. Rejects non-upgrade/downgrade target versions against currentVersion.
 *  2. Enforces non-empty baked publisherNames, unless the build ships unsigned on purpose.
 *  3. Verifies regular-file status (no symlink) and the SHA-512 digest.
 *  4. Verifies Authenticode Status === 'Valid', signer Subject, and PE ProductVersion/FileVersion.
 * Returns null on success or a refusal reason string on any failure.
 *
 * An unsigned build stops after step 3, where the digest is required rather than optional. That
 * digest comes from the release's latest.yml over HTTPS and covers every byte of the installer,
 * including the PE version strings step 4 would read, so the probe adds nothing it does not
 * already settle — and skipping it removes a way for the update to fail quietly on a PC where
 * the Authenticode probe cannot run. What is lost is authenticity, which an unsigned release
 * never had: whoever can write the release writes the digest too.
 */
export async function verifyInstallerIntegrity(
  opts: VerifyInstallerOptions,
): Promise<string | null> {
  const allowUnsigned = opts.allowUnsigned === true;
  const publisherNames = opts.publisherNames ?? [];
  if (allowUnsigned) {
    if (publisherNames.length > 0) {
      return "This build both expects a publisher subject and skips the signature check; refusing.";
    }
    if (!opts.expectedSha512) {
      return "This release publishes no digest, and an unsigned installer is checked by its digest.";
    }
  } else if (publisherNames.length === 0) {
    return "No baked publisher subject is configured; refusing unsigned or unverified updates.";
  }
  if (!opts.expectedVersion || !isNewer(opts.expectedVersion, opts.currentVersion)) {
    return `Refusing update version ${opts.expectedVersion || "(unknown)"} on running version ${opts.currentVersion}.`;
  }
  let st: fs.Stats;
  try {
    st = fs.lstatSync(opts.filePath);
  } catch (err) {
    return `Installer file is missing or unreadable: ${err instanceof Error ? err.message : String(err)}`;
  }
  if (st.isSymbolicLink() || !st.isFile()) {
    return "Installer path is not a regular file.";
  }

  if (opts.expectedSha512) {
    const actualSha512 = await sha512Base64File(opts.filePath);
    const expectedBuf = Buffer.from(opts.expectedSha512.trim(), "base64");
    const actualBuf = Buffer.from(actualSha512, "base64");
    if (
      expectedBuf.length !== 64 ||
      actualBuf.length !== 64 ||
      !crypto.timingSafeEqual(expectedBuf, actualBuf)
    ) {
      return "Installer SHA-512 digest mismatch.";
    }
  }

  if (allowUnsigned) return null;

  let probe: AuthenticodeProbeResult;
  try {
    probe = await (opts.runProbe ?? defaultPowerShellProbe)(opts.filePath);
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }

  if (probe.Status !== "Valid") {
    return `Installer Authenticode signature status is ${String(probe.Status ?? "missing")} (expected Valid).`;
  }
  if (
    typeof probe.Path === "string" &&
    path.win32.normalize(probe.Path).toLowerCase() !==
      path.win32.normalize(opts.filePath).toLowerCase()
  ) {
    return "Installer signature path mismatch.";
  }
  if (
    typeof probe.Subject !== "string" ||
    !publisherSubjectMatches(probe.Subject, publisherNames)
  ) {
    return `Installer signer '${String(probe.Subject ?? "")}' does not match any baked publisher.`;
  }

  const peVer = normalizePeVersion(probe.ProductVersion) ?? normalizePeVersion(probe.FileVersion);
  if (!peVer) {
    return "Installer is missing PE ProductVersion/FileVersion.";
  }
  if (peVer.split(".").length !== 3) {
    return `Installer PE version '${peVer}' does not match expected semver '${opts.expectedVersion}'.`;
  }
  try {
    if (compareVersions(peVer, opts.expectedVersion) !== 0) {
      return `Installer PE version '${peVer}' does not match metadata version '${opts.expectedVersion}'.`;
    }
    if (!isNewer(peVer, opts.currentVersion)) {
      return `Installer PE version '${peVer}' is not newer than running version '${opts.currentVersion}'.`;
    }
  } catch {
    return `Installer PE version '${peVer}' is malformed.`;
  }

  return null;
}
