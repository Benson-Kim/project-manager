import fs from "fs";
import os from "os";
import path from "path";
import { backupCopyDir } from "./app-folders";
import type { Placement } from "./window-placement";

/** Per-Windows-user preferences (machine-wide settings live in machine.json). */
export interface UserSettings {
  /** Where each backup is copied (should be off this disk: OneDrive, share, USB). */
  backupCopyDir: string;
  /** Explicit user opt-in before copying backups/uploads into a sync folder (e.g. OneDrive). */
  backupCopyEnabled: boolean;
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
}

function defaultCopyDir(): string {
  const oneDrive =
    process.env.OneDriveCommercial || process.env.OneDrive || process.env.OneDriveConsumer;
  if (oneDrive && fs.existsSync(oneDrive)) return backupCopyDir(oneDrive);
  return backupCopyDir(path.join(os.homedir(), "Documents"));
}

export class SettingsStore {
  private readonly file: string;
  private data: UserSettings;

  constructor(dir: string) {
    this.file = path.join(dir, "settings.json");
    this.data = {
      backupCopyDir: defaultCopyDir(),
      backupCopyEnabled: false,
      trayHintShown: false,
      attachmentsSetupOffered: false,
      sqlWebSetupOffered: false,
      checkSpelling: true,
    };
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, "utf-8")) as Partial<UserSettings>;
      this.data = { ...this.data, ...parsed };
    } catch {
      /* first run or unreadable: defaults are safe, nothing secret lives here */
    }
  }

  get(): UserSettings {
    return { ...this.data };
  }

  set(patch: Partial<UserSettings>): void {
    this.data = { ...this.data, ...patch };
    // Atomic replace: a power cut mid-write can't leave a truncated file.
    const tmp = `${this.file}.tmp`;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), "utf-8");
    fs.renameSync(tmp, this.file);
  }
}
