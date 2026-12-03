import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";

const CLIENT_NAME = "Modulus";
const CLIENT_ID = "com.eliandigitalsolutions.modulus";
export const LEGACY_NAME = "Project Manager";

export function parseRegQueryValue(stdout: string, valueName: string): string | null {
  const escaped = valueName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = stdout.match(new RegExp(`^\\s*${escaped}\\s+REG_\\w+\\s+(.+)$`, "im"));
  return match ? match[1].trim() : null;
}

export function resolveWindowsPaths(
  query?: (key: string, value: string) => string | null,
  env: NodeJS.ProcessEnv = process.env,
): { systemRoot: string; programData: string } {
  const rawSystemRoot =
    query?.("HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion", "SystemRoot") ||
    env.SystemRoot ||
    "C:\\Windows";
  const systemRoot = path.win32.normalize(rawSystemRoot).replace(/[\\/]+$/, "") || "C:\\Windows";
  const systemDrive = /^[A-Za-z]:/.test(systemRoot) ? systemRoot.slice(0, 2) : "C:";
  const rawProgramData =
    query?.("HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\ProfileList", "ProgramData") ||
    env.ProgramData ||
    `${systemDrive}\\ProgramData`;
  const expanded = rawProgramData
    .replace(/%SystemDrive%/gi, systemDrive)
    .replace(/%SystemRoot%/gi, systemRoot);
  const programData =
    path.win32.normalize(expanded).replace(/[\\/]+$/, "") || `${systemDrive}\\ProgramData`;
  return { systemRoot, programData };
}

let cachedWindowsPaths: { systemRoot: string; programData: string } | null = null;

function queryWindowsPathsFromRegistry(): { systemRoot: string; programData: string } {
  try {
    if (process.platform !== "win32" || typeof execFileSync !== "function") {
      return resolveWindowsPaths(undefined, process.env);
    }
  } catch {
    return resolveWindowsPaths(undefined, process.env);
  }
  if (cachedWindowsPaths) return cachedWinPathsCopy(cachedWindowsPaths);

  const defaultReg = path.win32.join(
    /* turbopackIgnore: true */ "C:\\Windows",
    "System32",
    "reg.exe",
  );
  const regExe = fs.existsSync(/* turbopackIgnore: true */ defaultReg)
    ? defaultReg
    : path.win32.join(
        /* turbopackIgnore: true */ process.env.SystemRoot ?? "C:\\Windows",
        "System32",
        "reg.exe",
      );

  let queried = false;
  const resolved = resolveWindowsPaths((key, value) => {
    try {
      const stdout = execFileSync(regExe, ["query", key, "/v", value], {
        encoding: "utf8",
        windowsHide: true,
        timeout: 5_000,
      });
      const parsed = parseRegQueryValue(stdout, value);
      if (parsed) queried = true;
      return parsed;
    } catch {
      return null;
    }
  }, process.env);

  if (queried) cachedWindowsPaths = resolved;
  return cachedWinPathsCopy(resolved);
}

function cachedWinPathsCopy(p: { systemRoot: string; programData: string }) {
  return { systemRoot: p.systemRoot, programData: p.programData };
}

/** Verified Windows SystemRoot (from HKLM registry on Windows, never spoofed via env). */
export function windowsSystemRoot(): string {
  return queryWindowsPathsFromRegistry().systemRoot;
}

/** Verified Windows ProgramData (from HKLM registry on Windows, never spoofed via env). */
export function windowsProgramData(): string {
  return queryWindowsPathsFromRegistry().programData;
}

export function appIdentity(manifest: unknown) {
  const beta = (manifest as { channel?: unknown } | null)?.channel === "beta";
  return {
    beta,
    name: beta ? `${CLIENT_NAME} Beta` : CLIENT_NAME,
    id: beta ? `${CLIENT_ID}.beta` : CLIENT_ID,
  };
}

function packagedManifest(): unknown {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, "package.json"), "utf8")) as unknown;
  } catch {
    return null;
  }
}

const identity = appIdentity(packagedManifest());
export const APP_NAME = identity.name;
export const APP_ID = identity.id;
export const APP_BETA = identity.beta;

type Exists = (file: string) => boolean;

/**
 * The machine-wide folder. A PC set up before the rename keeps its old folder until IT runs the
 * setup again, and only an administrator can move it, so the app reads whichever one has a config.
 */
export function programDataDir(
  root = windowsProgramData(),
  exists: Exists = fs.existsSync,
  app = identity,
): string {
  const current = path.join(root, app.name);
  if (app.beta) return current;
  const legacy = path.join(root, LEGACY_NAME);
  if (exists(path.join(current, "machine.json"))) return current;
  if (exists(path.join(legacy, "machine.json"))) return legacy;
  return current;
}

/** Where backup copies go under OneDrive or Documents; a user who already has old copies keeps them there. */
export function backupCopyDir(
  base: string,
  exists: Exists = fs.existsSync,
  app = identity,
): string {
  const current = path.join(base, `${app.name} Backups`);
  const legacy = path.join(base, `${LEGACY_NAME} Backups`);
  return !app.beta && !exists(current) && exists(legacy) ? legacy : current;
}

const CHROMIUM_CACHES = new Set([
  "Cache",
  "Code Cache",
  "GPUCache",
  "DawnCache",
  "DawnGraphiteCache",
  "DawnWebGPUCache",
  "blob_storage",
  "Crashpad",
]);

function lstatOrNull(target: string): fs.Stats | null {
  try {
    return fs.lstatSync(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/**
 * Copies this user's old profile folder once, before anything opens the new one, leaving the old
 * folder for a rollback. It copies into a side folder and renames it only when the copy is whole.
 * Returns why it failed, for the log; the app then starts with fresh settings.
 */
export function carryOverProfile(appData: string, app = identity): string | null {
  if (app.beta) return null;
  const current = path.join(appData, app.name);
  const legacy = path.join(appData, LEGACY_NAME);
  try {
    if (lstatOrNull(current)) return null;
    const legacyStat = lstatOrNull(legacy);
    if (!legacyStat) return null;
    if (legacyStat.isSymbolicLink() || !legacyStat.isDirectory()) {
      return "Refusing to copy legacy profile from a symbolic link or non-directory.";
    }
    const partial = `${current}.copying`;
    try {
      const partialStat = lstatOrNull(partial);
      if (partialStat?.isSymbolicLink()) fs.unlinkSync(partial);
      else if (partialStat) fs.rmSync(partial, { recursive: true, force: true });

      fs.cpSync(legacy, partial, {
        recursive: true,
        verbatimSymlinks: true,
        filter: (source) => {
          if (fs.lstatSync(source).isSymbolicLink()) return false;
          return path.dirname(source) !== legacy || !CHROMIUM_CACHES.has(path.basename(source));
        },
      });
      fs.renameSync(partial, current);
      return null;
    } catch (error) {
      const partialStat = lstatOrNull(partial);
      if (partialStat?.isSymbolicLink()) fs.unlinkSync(partial);
      else if (partialStat) fs.rmSync(partial, { recursive: true, force: true });
      return error instanceof Error ? error.message : String(error);
    }
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
