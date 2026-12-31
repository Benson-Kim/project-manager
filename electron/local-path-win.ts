import { execFile } from "child_process";
import fs from "fs";
import path from "path";
import { promisify } from "util";
import { windowsSystemRoot } from "./app-folders";
import type { LocalTargetKind } from "./local-path";

const execFileAsync = promisify(execFile);

const LOCAL_DRIVE_TYPES = new Set(["Fixed", "Removable", "CDRom", "Ram"]);

function powershellPath(): string {
  return path.join(windowsSystemRoot(), "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
}

/**
 * Checks the Win32 drive type before stat/realpath touches a mapped network drive,
 * preventing outbound SMB/NTLM handshakes to attacker-controlled shares.
 */
export async function isRemoteDriveWin32(driveRoot: string, timeoutMs = 1_500): Promise<boolean> {
  if (process.platform !== "win32") return false;
  const match = /^([A-Za-z]):/.exec(driveRoot.trim());
  if (!match) return true;
  const letter = match[1]!.toUpperCase();
  try {
    const { stdout } = await execFileAsync(
      powershellPath(),
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "$d = $env:MODULUS_DRIVE_LETTER; if ($d -match '^[A-Za-z]$') { [IO.DriveInfo]::new($d).DriveType }",
      ],
      {
        env: {
          SystemRoot: windowsSystemRoot(),
          WINDIR: windowsSystemRoot(),
          MODULUS_DRIVE_LETTER: letter,
        },
        windowsHide: true,
        timeout: timeoutMs,
      },
    );
    const kind = stdout.trim();
    return !LOCAL_DRIVE_TYPES.has(kind);
  } catch {
    return true;
  }
}

export function isUncLinkTarget(rawTarget: string): boolean {
  const trimmed = rawTarget.trim();
  const cleaned = trimmed.replace(/^(?:\\\\\?\\|\\\?\?\\)/i, "");
  return (
    cleaned.startsWith("\\\\") ||
    /^UNC\\/i.test(cleaned) ||
    /^\\\\\?\\UNC\\/i.test(trimmed) ||
    /^\\\?\?\\UNC\\/i.test(trimmed)
  );
}

/**
 * Walks every path prefix using lstat/readlink without following junctions into UNC shares
 * or mapped network drives, recursively inspecting multi-hop reparse chains up to maxHops.
 */
export async function hasRemoteReparseTargetFs(
  target: string,
  checkRemoteDrive: (driveRoot: string) => Promise<boolean> = isRemoteDriveWin32,
  maxHops = 16,
): Promise<boolean> {
  const checkedDrives = new Map<string, boolean>();
  const isDriveRemote = async (driveRoot: string): Promise<boolean> => {
    const key = driveRoot.slice(0, 2).toUpperCase();
    const cached = checkedDrives.get(key);
    if (cached !== undefined) return cached;
    const remote = await checkRemoteDrive(`${key}\\`);
    checkedDrives.set(key, remote);
    return remote;
  };

  let current = path.win32.normalize(target);
  let hops = 0;

  while (true) {
    const rootMatch = /^[A-Za-z]:\\/.exec(current);
    if (!rootMatch) return true;
    const root = rootMatch[0];
    if (await isDriveRemote(root)) return true;

    const rest = current.slice(root.length).split("\\").filter(Boolean);
    let cur = root;
    let followedHop = false;

    for (let i = 0; i < rest.length; i++) {
      cur = path.win32.join(cur, rest[i]!);
      try {
        const st = fs.lstatSync(cur);
        if (st.isSymbolicLink()) {
          hops++;
          if (hops > maxHops) return true;
          const rawLink = fs.readlinkSync(cur);
          if (isUncLinkTarget(rawLink)) return true;
          const cleaned = rawLink.trim().replace(/^(?:\\\\\?\\|\\\?\?\\)/i, "");
          const resolvedLink = /^[A-Za-z]:[\\/]/.test(cleaned)
            ? path.win32.normalize(cleaned)
            : path.win32.resolve(path.win32.dirname(cur), cleaned);
          const remaining = rest.slice(i + 1);
          current =
            remaining.length > 0 ? path.win32.join(resolvedLink, ...remaining) : resolvedLink;
          followedHop = true;
          break;
        }
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === "ENOENT" || code === "ENOTDIR") return false;
        return true;
      }
    }

    if (!followedHop) return false;
  }
}

/** True when any existing segment of `target` (including itself) is a symlink or junction. */
export function hasAnySymlinkAncestorFs(target: string): boolean {
  const normalized = path.win32.normalize(target);
  const rootMatch = /^[A-Za-z]:\\/.exec(normalized);
  if (!rootMatch) return true;
  const root = rootMatch[0];
  const rest = normalized.slice(root.length).split("\\").filter(Boolean);
  let cur = root;
  for (const part of rest) {
    cur = path.win32.join(cur, part);
    try {
      if (fs.lstatSync(cur).isSymbolicLink()) return true;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "ENOENT" || code === "ENOTDIR") return false;
      return true;
    }
  }
  return false;
}

/**
 * Verifies right before opening that a canonicalized target was not swapped for a symlink/junction.
 */
export function lstatKindFs(target: string): LocalTargetKind | null {
  try {
    const st = fs.lstatSync(target);
    if (st.isSymbolicLink()) return null;
    if (st.isDirectory()) return "folder";
    if (st.isFile()) return "file";
    return null;
  } catch {
    return null;
  }
}
