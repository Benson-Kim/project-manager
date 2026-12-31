import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import { localPathProblem } from "../src/lib/rich-text/links";
import { backupCopyDir } from "./app-folders";
import { isNetworkPath } from "./backup-folder";
import type { Placement } from "./window-placement";

/** Per-Windows-user preferences (machine-wide settings live in machine.json). */
export interface UserSettings {
  /** Where each backup is copied (should be off this disk: OneDrive, share, USB). */
  backupCopyDir: string;
  /** Explicit user opt-in before copying backups/uploads into a sync folder (e.g. OneDrive). */
  backupCopyEnabled: boolean;
  /** A copy folder in use that is no longer accepted; kept until the user has been told. */
  refusedCopyDir?: string;
  trayHintShown: boolean;
  /**
   * The start-up offer to set up attachments (ADR-0026 §9) was shown once to
   * this Windows user; afterwards it lives in the tray only.
   */
  attachmentsSetupOffered: boolean;
  /**
   * One-time start-up offer per Windows user to Repair legacy machine.json without sqlWeb.
   */
  sqlWebSetupOffered: boolean;
  /** The day (YYYY-MM-DD) the offer to restrict machine.json was last shown to this user. */
  configSecureOfferedOn?: string;
  /** Where the last detached window was closed, so the next one opens there. */
  detachedWindow?: Placement;
  /** Spelling and grammar are checked as this user types, and offered on right-click. */
  checkSpelling: boolean;
  /** The day (YYYY-MM-DD) the offer to restore the backup check was last shown to this user. */
  backupPermissionOfferedOn?: string;
  /** The version the app last restarted to install; checked and cleared at the next start. */
  updateInstalling?: string;
  /** The day (YYYY-MM-DD) this user went ahead with activation after ticking the internet notice. */
  internetNoticeAcceptedOn?: string;
}

const CONTROL_OR_BIDI =
  /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/;

function isInsideDir(candidate: string, parentDir: string): boolean {
  const normCandidate = path
    .resolve(candidate)
    .replace(/[\\/]+$/, "")
    .toLowerCase();
  const normParent = path
    .resolve(parentDir)
    .replace(/[\\/]+$/, "")
    .toLowerCase();
  return (
    normCandidate === normParent ||
    normCandidate.startsWith(`${normParent}\\`) ||
    normCandidate.startsWith(`${normParent}/`)
  );
}

/**
 * Validates that a backup copy folder cannot resolve to a UNC share, control/BiDi path,
 * blocked extension, DOS device name, or inside the server's own DataRoot.
 */
export function isSafeBackupCopyDir(dir: unknown, dataRoot?: string): dir is string {
  if (typeof dir !== "string") return false;
  const trimmed = dir.trim();
  if (!trimmed || trimmed.length > 260) return false;
  if (CONTROL_OR_BIDI.test(dir) || isNetworkPath(trimmed)) return false;
  if (/[\\/]\.\.(?:[\\/]|$)/.test(trimmed)) return false;
  if (/^[A-Za-z]:/.test(trimmed) || process.platform === "win32") {
    if (localPathProblem(trimmed) !== null) return false;
    // Also reject paths whose final segment has an extension (a backup copy destination is a directory).
    const leaf = trimmed.split(/[\\/]/).filter(Boolean).at(-1) ?? "";
    if (/[. ]$/.test(leaf)) return false;
  } else if (!path.isAbsolute(trimmed)) {
    return false;
  }
  if (dataRoot && isInsideDir(trimmed, dataRoot)) return false;
  return true;
}

function isSafeEnvBaseDir(dir: string | undefined): dir is string {
  if (!dir) return false;
  if (!isSafeBackupCopyDir(dir)) return false;
  try {
    const st = fs.lstatSync(dir);
    return !st.isSymbolicLink() && st.isDirectory();
  } catch {
    return false;
  }
}

function fallbackCopyDir(): string {
  return backupCopyDir(path.join(os.homedir(), "Documents"));
}

function defaultCopyDir(): string {
  for (const candidate of [
    process.env.OneDriveCommercial,
    process.env.OneDrive,
    process.env.OneDriveConsumer,
  ]) {
    if (isSafeEnvBaseDir(candidate)) {
      const target = backupCopyDir(candidate);
      if (isSafeBackupCopyDir(target)) return target;
    }
  }
  return fallbackCopyDir();
}

function withSafeCopyDir(settings: UserSettings, dataRoot?: string): UserSettings {
  const dir: unknown = settings.backupCopyDir;
  if (isSafeBackupCopyDir(dir, dataRoot)) return settings;
  return {
    ...settings,
    backupCopyDir: fallbackCopyDir(),
    backupCopyEnabled: false,
    ...(settings.backupCopyEnabled && typeof dir === "string" ? { refusedCopyDir: dir } : {}),
  };
}

function isDay(value: unknown): boolean {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const at = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(value);
}

function withSafeNoticeDay(settings: UserSettings): UserSettings {
  const on: unknown = settings.internetNoticeAcceptedOn;
  return on === undefined || isDay(on)
    ? settings
    : { ...settings, internetNoticeAcceptedOn: undefined };
}

export class SettingsStore {
  private readonly file: string;
  private data: UserSettings;
  private dataRoot?: string;

  constructor(dir: string, opts: { dataRoot?: string } = {}) {
    this.file = path.join(dir, "settings.json");
    this.dataRoot = opts.dataRoot;
    this.data = {
      backupCopyDir: defaultCopyDir(),
      backupCopyEnabled: false,
      trayHintShown: false,
      attachmentsSetupOffered: false,
      sqlWebSetupOffered: false,
      checkSpelling: true,
    };
    try {
      const st = fs.lstatSync(this.file);
      if (st.isSymbolicLink() || !st.isFile() || st.size > 128 * 1024) return;
      const parsed = JSON.parse(fs.readFileSync(this.file, "utf-8")) as Partial<UserSettings>;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        this.data = withSafeNoticeDay(withSafeCopyDir({ ...this.data, ...parsed }, this.dataRoot));
      }
    } catch {
      /* first run or unreadable: defaults are safe, nothing secret lives here */
    }
  }

  /** Associates the machine DataRoot once machine.json has been loaded. */
  setDataRoot(dataRoot: string): void {
    this.dataRoot = dataRoot;
    this.data = withSafeCopyDir(this.data, dataRoot);
  }

  get(): UserSettings {
    return { ...withSafeCopyDir(this.data, this.dataRoot) };
  }

  set(patch: Partial<UserSettings>): void {
    const next = { ...this.data, ...patch };
    if ("backupCopyDir" in patch && !isSafeBackupCopyDir(next.backupCopyDir, this.dataRoot)) {
      throw new Error("Backup copy folder must be a safe local folder outside DataRoot.");
    }
    this.data = next;
    // Atomic exclusive write with unpredictable temp name: avoids predictable settings.json.tmp races.
    const tmp = `${this.file}.${crypto.randomBytes(8).toString("hex")}.tmp`;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    try {
      const fd = fs.openSync(tmp, "wx", 0o600);
      try {
        fs.writeSync(fd, JSON.stringify(this.data, null, 2), 0, "utf-8");
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(tmp, this.file);
    } finally {
      try {
        if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
      } catch {
        /* best effort */
      }
    }
  }
}
