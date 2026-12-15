import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";
import { APP_BETA, programDataDir, windowsProgramData, windowsSystemRoot } from "./app-folders";
import type { DbTarget } from "./db";
import { isAppDataRoot } from "./elevated-setup";

/**
 * Machine-wide configuration written by the elevated provisioning script
 * (electron/setup/provision.ps1) — never by the app. The SQL Server instance
 * is per-machine, so its credentials must be too: every Windows user on the
 * PC reads the same file, and losing a user profile can no longer lock the
 * app out of its own data.
 */
export interface MachineConfig {
  /**
   * Stays 1 when fields are added: desktop installs are per user, so a 1.0.x
   * app on the same PC must keep reading the file (it ignores new fields). A
   * new version would make it offer Repair and rewrite the file without them.
   */
  schemaVersion: 1;
  sql: DbTarget & { instanceName: string };
  /**
   * Optional least-privilege web-server SQL target (pm_web / app_executor).
   * Absent on PCs set up before this was recorded; standard users keep starting
   * without blocking while admins are offered Repair.
   */
  sqlWeb?: DbTarget & { instanceName: string };
  authSecret: string;
  backupDir: string;
  /**
   * Attachments (ADR-0026 §9): %ProgramData%\Modulus\Uploads, writable
   * by every local user like Backups. Written by provision.ps1 since F1. A PC
   * provisioned before F1 has none, and only an administrator can create it;
   * the client's staff are standard users, so the app runs with uploads off
   * until IT sets it up (main.ts), never blocking start-up.
   */
  uploadsDir?: string;
  /**
   * The local group that may read this file (provision.ps1). Absent on a file written before the
   * file was restricted: it was readable by every local user and must be secured by a Repair.
   */
  accessGroup?: string;
}

export class SetupRequiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SetupRequiredError";
  }
}

/** The file exists but this Windows user is not allowed to read it: approval, not reinstall. */
export class ConfigAccessDeniedError extends SetupRequiredError {
  constructor(message: string) {
    super(message);
    this.name = "ConfigAccessDeniedError";
  }
}

function readFailure(err: unknown, file: string): SetupRequiredError {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  if (code === "EACCES" || code === "EPERM") {
    return new ConfigAccessDeniedError(
      `Database configuration is not readable by this Windows user (${file}).`,
    );
  }
  return new SetupRequiredError(`Database configuration not found (${file}).`);
}

export interface ReadMachineConfigOptions {
  packaged?: boolean;
  programData?: string;
  beta?: boolean;
  /** Optional owner verification override (expects BUILTIN\Administrators or SYSTEM). */
  verifyTrustedAdminOwner?: (targetPath: string) => boolean;
}

const TRUSTED_ADMIN_OWNER_SIDS = new Set(["S-1-5-18", "S-1-5-32-544"]);

function defaultVerifyTrustedAdminOwners(targetPaths: readonly string[]): boolean {
  if (process.platform !== "win32") return true;
  if (targetPaths.length === 0) return true;
  const sysRoot = windowsSystemRoot();
  const system32 = path.win32.join(sysRoot, "System32");
  const ps = path.win32.join(system32, "WindowsPowerShell", "v1.0", "powershell.exe");
  const psModules = path.win32.join(system32, "WindowsPowerShell", "v1.0", "Modules");
  const env: NodeJS.ProcessEnv = {
    SystemRoot: sysRoot,
    WINDIR: sysRoot,
    PATH: system32,
    PSModulePath: psModules,
  };
  targetPaths.forEach((targetPath, i) => {
    env[`MODULUS_OWNER_TARGET_${i}`] = targetPath;
  });
  try {
    const out = execFileSync(
      ps,
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `$ErrorActionPreference = 'Stop'; 0..${targetPaths.length - 1} | ForEach-Object { $p = [Environment]::GetEnvironmentVariable("MODULUS_OWNER_TARGET_$_"); if (-not $p) { throw 'missing' }; (Get-Acl -LiteralPath $p).GetOwner([Security.Principal.SecurityIdentifier]).Value }`,
      ],
      {
        env,
        windowsHide: true,
        timeout: 30_000,
        encoding: "utf8",
      },
    );
    const sids = out
      .trim()
      .split(/\r?\n/)
      .map((line) => line.trim().toUpperCase())
      .filter(Boolean);
    return (
      sids.length === targetPaths.length && sids.every((sid) => TRUSTED_ADMIN_OWNER_SIDS.has(sid))
    );
  } catch {
    return false;
  }
}
const INSTANCE_NAME_RE = /^[A-Za-z][A-Za-z0-9_]{0,15}$/;
const DATABASE_NAME_RE = /^[A-Za-z0-9_]+$/;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const MIN_AUTH_SECRET_LENGTH = 32;

function assertNoSymlinkAncestors(file: string, stopAt?: string): void {
  const stop = stopAt ? path.resolve(stopAt).toLowerCase() : null;
  let dir = path.dirname(path.resolve(file));
  for (let i = 0; i < 64; i++) {
    let st: fs.Stats;
    try {
      st = fs.lstatSync(dir);
    } catch (err) {
      throw readFailure(err, file);
    }
    if (st.isSymbolicLink() || !st.isDirectory()) {
      throw new SetupRequiredError(`Database configuration parent directory is a link (${file}).`);
    }
    if (stop && dir.toLowerCase() === stop) break;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
}

function isAllowedAppSubdir(
  candidate: string,
  expectedLeaf: "backups" | "uploads",
  programData: string,
  beta: boolean,
): boolean {
  if (!candidate || candidate.startsWith("\\\\") || /(^|[\\/])\.\.([\\/]|$)/.test(candidate)) {
    return false;
  }
  const normalized = path.win32.normalize(candidate).replace(/[\\/]+$/, "");
  if (!/^[A-Za-z]:\\/.test(normalized)) return false;
  if (path.win32.basename(normalized).toLowerCase() !== expectedLeaf) return false;
  return isAppDataRoot(path.win32.dirname(normalized), programData, beta);
}

/**
 * PM_MACHINE_CONFIG lets the integration test / a developer point a development run at another
 * SQL Server. An installed app never reads it: a variable set in the user's own account must not
 * choose the database the app trusts, nor the folder an administrator repair writes into.
 */
export function machineConfigPath(packaged: boolean, env: NodeJS.ProcessEnv = process.env): string {
  if (!packaged && env.PM_MACHINE_CONFIG) return env.PM_MACHINE_CONFIG;
  return path.join(programDataDir(windowsProgramData()), "machine.json");
}

export function readMachineConfig(
  file: string,
  options: ReadMachineConfigOptions = {},
): MachineConfig {
  const programData = options.programData ?? windowsProgramData();
  const beta = options.beta ?? APP_BETA;
  assertNoSymlinkAncestors(file, options.packaged ? programData : undefined);
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(file);
  } catch (err) {
    throw readFailure(err, file);
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new SetupRequiredError(`Database configuration is not a regular file (${file}).`);
  }
  const checkOwners = options.verifyTrustedAdminOwner
    ? (dir: string, target: string) =>
        options.verifyTrustedAdminOwner!(dir) && options.verifyTrustedAdminOwner!(target)
    : options.packaged &&
        process.platform === "win32" &&
        isAppDataRoot(path.win32.dirname(path.win32.resolve(file)), programData, beta)
      ? (dir: string, target: string) => defaultVerifyTrustedAdminOwners([dir, target])
      : null;
  let raw: string;
  let fd: number | null = null;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    const fdStat = fs.fstatSync(fd);
    if (!fdStat.isFile() || fdStat.dev !== stat.dev || fdStat.ino !== stat.ino) {
      throw new SetupRequiredError(`Database configuration changed while opening (${file}).`);
    }
    if (checkOwners && !checkOwners(path.dirname(file), file)) {
      throw new SetupRequiredError(`Database configuration owner is untrusted (${file}).`);
    }
    raw = fs.readFileSync(fd, "utf-8");
  } catch (err) {
    if (err instanceof SetupRequiredError) throw err;
    throw readFailure(err, file);
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        /* ignore close failure */
      }
    }
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.replace(/^\uFEFF/, ""));
  } catch {
    throw new SetupRequiredError(`Database configuration is unreadable (${file}).`);
  }
  if (typeof parsed !== "object" || parsed === null) {
    throw new SetupRequiredError(`Database configuration is incomplete (${file}).`);
  }
  const c = parsed as Partial<MachineConfig>;
  const isValidSqlTarget = (t: unknown): t is DbTarget & { instanceName: string } => {
    if (typeof t !== "object" || t === null) return false;
    const x = t as Partial<DbTarget & { instanceName: string }>;
    return (
      typeof x.host === "string" &&
      Boolean(x.host.trim()) &&
      typeof x.port === "number" &&
      Number.isInteger(x.port) &&
      x.port >= 1 &&
      x.port <= 65535 &&
      typeof x.user === "string" &&
      Boolean(x.user.trim()) &&
      typeof x.password === "string" &&
      Boolean(x.password) &&
      typeof x.database === "string" &&
      DATABASE_NAME_RE.test(x.database) &&
      typeof x.instanceName === "string" &&
      INSTANCE_NAME_RE.test(x.instanceName)
    );
  };
  if (
    c.schemaVersion !== 1 ||
    !isValidSqlTarget(c.sql) ||
    (c.sqlWeb !== undefined && !isValidSqlTarget(c.sqlWeb)) ||
    typeof c.authSecret !== "string" ||
    c.authSecret.trim().length < MIN_AUTH_SECRET_LENGTH ||
    typeof c.backupDir !== "string" ||
    !c.backupDir.trim() ||
    (c.uploadsDir !== undefined && typeof c.uploadsDir !== "string") ||
    (c.accessGroup !== undefined && typeof c.accessGroup !== "string")
  ) {
    throw new SetupRequiredError(`Database configuration is incomplete (${file}).`);
  }
  const s = c.sql;
  const sqlWeb = c.sqlWeb;
  const uploadsDir = c.uploadsDir ? c.uploadsDir : undefined;
  if (options.packaged) {
    if (!LOOPBACK_HOSTS.has(s.host.trim().toLowerCase())) {
      throw new SetupRequiredError(`Database configuration host is untrusted (${file}).`);
    }
    if (!/^PROJECTMGR$/i.test(s.instanceName)) {
      throw new SetupRequiredError(`Database configuration instance is untrusted (${file}).`);
    }
    const expectedDb = beta ? "ModulusBeta" : "ProjectManager";
    if (s.database !== expectedDb) {
      throw new SetupRequiredError(`Database configuration database is untrusted (${file}).`);
    }
    if (sqlWeb) {
      if (!LOOPBACK_HOSTS.has(sqlWeb.host.trim().toLowerCase())) {
        throw new SetupRequiredError(`Database configuration sqlWeb host is untrusted (${file}).`);
      }
      if (!/^PROJECTMGR$/i.test(sqlWeb.instanceName)) {
        throw new SetupRequiredError(
          `Database configuration sqlWeb instance is untrusted (${file}).`,
        );
      }
      if (sqlWeb.database !== s.database) {
        throw new SetupRequiredError(
          `Database configuration sqlWeb database is untrusted (${file}).`,
        );
      }
    }
    if (!isAllowedAppSubdir(c.backupDir, "backups", programData, beta)) {
      throw new SetupRequiredError(`Database configuration backupDir is untrusted (${file}).`);
    }
    if (uploadsDir && !isAllowedAppSubdir(uploadsDir, "uploads", programData, beta)) {
      throw new SetupRequiredError(`Database configuration uploadsDir is untrusted (${file}).`);
    }
  }
  return { ...(c as MachineConfig), sqlWeb, uploadsDir };
}
