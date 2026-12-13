import fs from "fs";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BACKUP_COPY_OVERDUE_DAYS,
  MAX_STATUS_MESSAGE,
  copyOverdue,
  nextBackupStatus,
  readBackupStatus,
  readLatestBackupStatus,
  recordBackup,
} from "../backup-status";

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), file: "main.log" };
const ok = { file: "a.bak", copy: "D:\\Copies\\a.bak", bytes: 2048 };
const day1 = new Date("2026-11-01T08:00:00Z");
const day2 = new Date("2026-11-02T08:00:00Z");
let dir: string;
let file: string;
let userFile: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "pm-backup-status-"));
  file = path.join(dir, "backup-status.json");
  userFile = path.join(dir, "user", "backup-status.json");
  log.warn.mockClear();
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("recordBackup", () => {
  it("writes the run whole and leaves no temporary file", async () => {
    await recordBackup({ user: file }, "daily", { result: ok, copyDir: "D:\\Copies" }, log, day1);
    expect(await readBackupStatus(file)).toEqual({
      version: 1,
      lastAttempt: { at: day1.toISOString(), kind: "daily", ok: true },
      lastSuccess: { at: day1.toISOString(), kind: "daily", bytes: 2048 },
      lastCopy: { at: day1.toISOString(), copyDir: "D:\\Copies" },
    });
    expect(fs.readdirSync(dir)).toEqual(["backup-status.json"]);
  });

  it("keeps the last success and copy when a run fails", async () => {
    await recordBackup({ user: file }, "daily", { result: ok, copyDir: "D:\\Copies" }, log, day1);
    await recordBackup({ user: file }, "manual", { error: new Error("disk full") }, log, day2);
    const status = await readBackupStatus(file);
    expect(status?.lastAttempt).toEqual({
      at: day2.toISOString(),
      kind: "manual",
      ok: false,
      error: "disk full",
    });
    expect(status?.lastSuccess?.at).toBe(day1.toISOString());
    expect(status?.lastCopy?.at).toBe(day1.toISOString());
  });

  it("starts again from a file it cannot read", async () => {
    fs.writeFileSync(file, "{ not json");
    await recordBackup(
      { user: file },
      "pre-upgrade",
      { result: { file: "a.bak", bytes: 1 } },
      log,
      day1,
    );
    expect((await readBackupStatus(file))?.lastAttempt.kind).toBe("pre-upgrade");
  });

  it("never throws when the file cannot be written, and logs why", async () => {
    const blocker = path.join(dir, "blocker");
    fs.writeFileSync(blocker, "");
    await expect(
      recordBackup(
        { user: path.join(blocker, "backup-status.json") },
        "daily",
        { result: ok },
        log,
        day1,
      ),
    ).resolves.toBeUndefined();
    expect(log.warn).toHaveBeenCalledOnce();
  });
});

describe("nextBackupStatus", () => {
  it("a copy that failed part way keeps the older copy; a finished one clears the error", () => {
    const first = nextBackupStatus(null, "daily", { result: ok, copyDir: "D:\\Copies" }, day1);
    const failed = nextBackupStatus(
      first,
      "daily",
      { result: { ...ok, copyError: "2 attachment file(s) are damaged" }, copyDir: "D:\\Copies" },
      day2,
    );
    expect(failed.lastCopy?.at).toBe(day1.toISOString());
    expect(failed.lastCopyError).toEqual({
      at: day2.toISOString(),
      copyDir: "D:\\Copies",
      message: "2 attachment file(s) are damaged",
    });
    const fixed = nextBackupStatus(failed, "manual", { result: ok, copyDir: "D:\\Copies" }, day2);
    expect(fixed.lastCopy?.at).toBe(day2.toISOString());
    expect(fixed.lastCopyError).toBeUndefined();
  });

  it("records no copy without a copy folder", () => {
    const status = nextBackupStatus(null, "daily", { result: ok }, day1);
    expect(status.lastCopy).toBeUndefined();
    expect(status.lastCopyError).toBeUndefined();
  });

  it("keeps error text to the length the web reader accepts", () => {
    const status = nextBackupStatus(null, "daily", { error: "x".repeat(5000) }, day1);
    expect(status.lastAttempt.error).toHaveLength(MAX_STATUS_MESSAGE);
  });
});

describe("copyOverdue", () => {
  const copied = nextBackupStatus(null, "daily", { result: ok, copyDir: "D:\\Copies" }, day1);
  const after = (days: number) => new Date(day1.getTime() + days * 24 * 60 * 60 * 1000);

  it("is overdue with no copy at all", () => {
    expect(copyOverdue(null, day1)).toBe(true);
    expect(copyOverdue(nextBackupStatus(null, "daily", { result: ok }, day1), day1)).toBe(true);
  });

  it(`is overdue only after ${BACKUP_COPY_OVERDUE_DAYS} days without a copy`, () => {
    expect(copyOverdue(copied, after(BACKUP_COPY_OVERDUE_DAYS))).toBe(false);
    expect(copyOverdue(copied, after(BACKUP_COPY_OVERDUE_DAYS + 0.01))).toBe(true);
  });

  it("is overdue when a new copy folder has failed and never received a copy", () => {
    const failed = { ...ok, copy: undefined, copyError: "Access is denied" };
    const elsewhere = nextBackupStatus(
      copied,
      "daily",
      { result: failed, copyDir: "E:\\New" },
      day2,
    );
    expect(copyOverdue(elsewhere, day2)).toBe(true);
    const sameFolder = nextBackupStatus(
      copied,
      "daily",
      { result: failed, copyDir: "D:\\Copies" },
      day2,
    );
    expect(copyOverdue(sameFolder, day2)).toBe(false);
    const recovered = nextBackupStatus(
      elsewhere,
      "daily",
      { result: ok, copyDir: "E:\\New" },
      day2,
    );
    expect(copyOverdue(recovered, day2)).toBe(false);
  });

  it("scrubs secrets and redacts user paths from recorded errors, and refuses symlinks/oversize files", async () => {
    await recordBackup(
      { user: file },
      "manual",
      {
        error: new Error("Failed sqlcmd -P TopSecretPass at C:\\Users\\alice\\Backups\\file.bak"),
      },
      log,
      day1,
    );
    const status = await readBackupStatus(file);
    expect(status?.lastAttempt.error).not.toContain("TopSecretPass");
    expect(status?.lastAttempt.error).not.toContain("alice");

    fs.writeFileSync(file, "x".repeat(70 * 1024));
    expect(await readBackupStatus(file)).toBeNull();

    const realTarget = path.join(dir, "real-status.json");
    const linkFile = path.join(dir, "link-status.json");
    fs.writeFileSync(
      realTarget,
      JSON.stringify({
        version: 1,
        lastAttempt: { at: day1.toISOString(), kind: "daily", ok: true },
      }),
    );
    let linked = false;
    try {
      fs.symlinkSync(realTarget, linkFile);
      linked = true;
    } catch {
      linked = false;
    }
    if (linked) {
      expect(await readBackupStatus(linkFile)).toBeNull();
    }
  });

  it("updates pre-created status file with O_NOFOLLOW when atomic tmp rename gets EACCES", async () => {
    fs.writeFileSync(file, "");
    const realOpen = fsp.open.bind(fsp);
    const spy = vi
      .spyOn(fsp, "open")
      .mockImplementation(async (...args: Parameters<typeof realOpen>) => {
        if (String(args[0]).endsWith(".tmp")) {
          throw Object.assign(new Error("EACCES"), { code: "EACCES" });
        }
        return realOpen(...args);
      });
    try {
      await recordBackup({ machine: file, user: userFile }, "daily", { result: ok }, log, day1);
      expect((await readBackupStatus(file))?.lastAttempt.ok).toBe(true);
      expect(fs.existsSync(userFile)).toBe(false);
      expect(log.warn).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });
});

/** The data folder as a standard user sees it: no new files, only the pre-created one rewritten. */
function refuseNewFilesIn(folder: string, refuseExisting = false) {
  const realOpen = fsp.open.bind(fsp);
  return vi.spyOn(fsp, "open").mockImplementation(async (...args: Parameters<typeof realOpen>) => {
    const target = String(args[0]);
    const flags = args[1] ?? "r";
    const writing =
      typeof flags === "string"
        ? flags !== "r"
        : (flags & (fs.constants.O_WRONLY | fs.constants.O_RDWR)) !== 0;
    if (
      path.dirname(target) === folder &&
      (target.endsWith(".tmp") || (refuseExisting && writing))
    ) {
      throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
    }
    return realOpen(...args);
  });
}

describe("recordBackup on a PC with no machine file", () => {
  it("records in the user file, without a warning, when the data folder refuses new files", async () => {
    const spy = refuseNewFilesIn(dir);
    try {
      await recordBackup({ machine: file, user: userFile }, "daily", { result: ok }, log, day1);
    } finally {
      spy.mockRestore();
    }
    expect(fs.existsSync(file)).toBe(false);
    expect((await readBackupStatus(userFile))?.lastSuccess?.at).toBe(day1.toISOString());
    expect(await readLatestBackupStatus({ machine: file, user: userFile })).toEqual(
      await readBackupStatus(userFile),
    );
    expect(log.warn).not.toHaveBeenCalled();
  });

  it("reads the status an older release kept per user after an update", async () => {
    fs.mkdirSync(path.dirname(userFile), { recursive: true });
    const kept = nextBackupStatus(null, "daily", { result: ok, copyDir: "D:\\Copies" }, day1);
    fs.writeFileSync(userFile, JSON.stringify(kept, null, 2));
    expect(await readLatestBackupStatus({ machine: file, user: userFile })).toEqual(kept);
  });

  it("carries the user file's history into the machine file once setup creates it", async () => {
    await recordBackup(
      { user: userFile },
      "daily",
      { result: ok, copyDir: "D:\\Copies" },
      log,
      day1,
    );
    fs.writeFileSync(file, "");
    const spy = refuseNewFilesIn(dir);
    try {
      await recordBackup(
        { machine: file, user: userFile },
        "manual",
        { error: new Error("disk full") },
        log,
        day2,
      );
    } finally {
      spy.mockRestore();
    }
    const status = await readBackupStatus(file);
    expect(status?.lastAttempt).toMatchObject({ at: day2.toISOString(), ok: false });
    expect(status?.lastSuccess?.at).toBe(day1.toISOString());
    expect(status?.lastCopy).toEqual({ at: day1.toISOString(), copyDir: "D:\\Copies" });
    expect(await readLatestBackupStatus({ machine: file, user: userFile })).toEqual(status);
    expect(log.warn).not.toHaveBeenCalled();
  });

  it("falls back to the user file and logs why when the machine file cannot be written", async () => {
    await recordBackup({ user: file }, "daily", { result: ok }, log, day1);
    const spy = refuseNewFilesIn(dir, true);
    try {
      await recordBackup({ machine: file, user: userFile }, "manual", { result: ok }, log, day2);
    } finally {
      spy.mockRestore();
    }
    expect((await readBackupStatus(file))?.lastAttempt.at).toBe(day1.toISOString());
    expect((await readBackupStatus(userFile))?.lastAttempt.at).toBe(day2.toISOString());
    expect((await readLatestBackupStatus({ machine: file, user: userFile }))?.lastAttempt.at).toBe(
      day2.toISOString(),
    );
    expect(log.warn).toHaveBeenCalledOnce();
  });
});

describe("readLatestBackupStatus", () => {
  it("prefers the newest last attempt, and the machine file on a tie", async () => {
    await recordBackup({ user: file }, "daily", { result: ok }, log, day2);
    await recordBackup({ user: userFile }, "manual", { result: ok }, log, day1);
    expect(
      (await readLatestBackupStatus({ machine: file, user: userFile }))?.lastAttempt.kind,
    ).toBe("daily");
    await recordBackup({ user: userFile }, "pre-upgrade", { result: ok }, log, day2);
    expect(
      (await readLatestBackupStatus({ machine: file, user: userFile }))?.lastAttempt.kind,
    ).toBe("daily");
  });
});
