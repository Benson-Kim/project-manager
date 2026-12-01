import fs from "fs";
import path from "path";
import { APP_BETA, programDataDir, windowsProgramData } from "./app-folders";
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
}

export class SetupRequiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SetupRequiredError";
  }
}

export interface ReadMachineConfigOptions {
  packaged?: boolean;
  programData?: string;
  beta?: boolean;
}

const INSTANCE_NAME_RE = /^[A-Za-z][A-Za-z0-9_]{0,15}$/;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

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
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(file);
  } catch {
    throw new SetupRequiredError(`Database configuration not found (${file}).`);
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new SetupRequiredError(`Database configuration is not a regular file (${file}).`);
  }
  let raw: string;
  try {
    raw = fs.readFileSync(file, "utf-8");
  } catch {
    throw new SetupRequiredError(`Database configuration not found (${file}).`);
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
  const s = c.sql as Partial<DbTarget & { instanceName: string }> | undefined;
  if (
    c.schemaVersion !== 1 ||
    typeof s !== "object" ||
    s === null ||
    typeof s.host !== "string" ||
    !s.host.trim() ||
    typeof s.port !== "number" ||
    !Number.isInteger(s.port) ||
    s.port < 1 ||
    s.port > 65535 ||
    typeof s.user !== "string" ||
    !s.user.trim() ||
    typeof s.password !== "string" ||
    !s.password ||
    typeof s.database !== "string" ||
    !s.database.trim() ||
    typeof s.instanceName !== "string" ||
    !INSTANCE_NAME_RE.test(s.instanceName) ||
    typeof c.authSecret !== "string" ||
    !c.authSecret ||
    typeof c.backupDir !== "string" ||
    !c.backupDir.trim() ||
    (c.uploadsDir !== undefined && typeof c.uploadsDir !== "string")
  ) {
    throw new SetupRequiredError(`Database configuration is incomplete (${file}).`);
  }
  const uploadsDir = c.uploadsDir ? c.uploadsDir : undefined;
  if (options.packaged) {
    const programData = options.programData ?? windowsProgramData();
    const beta = options.beta ?? APP_BETA;
    if (!LOOPBACK_HOSTS.has(s.host.trim().toLowerCase())) {
      throw new SetupRequiredError(`Database configuration host is untrusted (${file}).`);
    }
    if (!/^PROJECTMGR$/i.test(s.instanceName)) {
      throw new SetupRequiredError(`Database configuration instance is untrusted (${file}).`);
    }
    if (!isAllowedAppSubdir(c.backupDir, "backups", programData, beta)) {
      throw new SetupRequiredError(`Database configuration backupDir is untrusted (${file}).`);
    }
    if (uploadsDir && !isAllowedAppSubdir(uploadsDir, "uploads", programData, beta)) {
      throw new SetupRequiredError(`Database configuration uploadsDir is untrusted (${file}).`);
    }
  }
  return { ...(c as MachineConfig), uploadsDir };
}
