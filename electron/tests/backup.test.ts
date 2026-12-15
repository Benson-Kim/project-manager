import fs from "fs";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { messages } from "../../src/lib/messages";
import { backupDatabase, latestBackup, restoreDatabase } from "../backup";

const db = vi.hoisted(() => ({
  verifyFails: false,
  queries: [] as string[],
  batches: [] as string[],
  lastSrc: "",
}));

vi.mock("../db", () => ({
  sql: { NVarChar: "NVarChar" },
  quoteName: (name: string) => `[${name}]`,
  connect: async () => ({
    close: async () => undefined,
    request: () => {
      const inputs: Record<string, string> = {};
      const req = {
        input: (name: string, _type: unknown, value: string) => {
          inputs[name] = value;
          if (name === "src") db.lastSrc = value;
          return req;
        },
        query: async (text: string) => {
          db.queries.push(text);
          if (text.includes("sp_getapplock")) return { recordset: [{ lockResult: 0 }] };
          if (text.includes("RESTORE FILELISTONLY")) {
            return { recordset: [{ LogicalName: "ProjectManager", Type: "D" }] };
          }
          if (text.includes("sys.master_files")) return { recordset: [] };
          if (text.includes("InstanceDefaultDataPath")) {
            return {
              recordset: [
                {
                  dataPath: path.dirname(inputs.src ?? dir),
                  logPath: path.dirname(inputs.src ?? dir),
                },
              ],
            };
          }
          return { recordset: [] };
        },
        batch: async (text: string) => {
          db.batches.push(text);
          if (text.startsWith("BACKUP DATABASE")) {
            fs.writeFileSync(inputs.file!, "backup bytes");
            return {};
          }
          if (db.verifyFails) throw new Error("The backup set on file 1 is not valid.");
          return {};
        },
      };
      return req;
    },
  }),
}));

const log = { info: () => undefined, warn: () => undefined, error: () => undefined };
const target = {
  host: "127.0.0.1",
  port: 1433,
  user: "pm",
  password: "x",
  database: "ProjectManager",
};
let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "pm-backup-"));
  db.verifyFails = false;
  db.queries = [];
  db.batches = [];
  db.lastSrc = "";
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("backupDatabase", () => {
  it("keeps a verified backup", async () => {
    const result = await backupDatabase("daily", { target, backupDir: dir, log: log as never });
    expect(fs.existsSync(result.file)).toBe(true);
    expect((await latestBackup(dir, target.database))?.file).toBe(result.file);
  });

  it("removes a backup that failed verification, so the hourly check retries", async () => {
    db.verifyFails = true;
    await expect(
      backupDatabase("daily", { target, backupDir: dir, log: log as never }),
    ).rejects.toThrow("not valid");
    expect(fs.readdirSync(dir)).toEqual([]);
    expect(await latestBackup(dir, target.database)).toBeNull();
  });

  it("records how much the failed backup had written, before deleting it", async () => {
    db.verifyFails = true;
    const errors: string[] = [];
    const noisy = { ...log, error: (m: string) => errors.push(m) };
    await expect(
      backupDatabase("daily", { target, backupDir: dir, log: noisy as never }),
    ).rejects.toThrow("not valid");
    expect(errors.join(" ")).toContain(`${"backup bytes".length} byte(s)`);
  });

  it("refuses a symbolic link or junction backupDir or copyDir", async () => {
    const realTarget = path.join(dir, "real");
    const linkDir = path.join(dir, "link");
    fs.mkdirSync(realTarget, { recursive: true });
    fs.symlinkSync(realTarget, linkDir, "junction");

    await expect(
      backupDatabase("daily", { target, backupDir: linkDir, log: log as never }),
    ).rejects.toThrow(/symbolic link/);

    await expect(
      backupDatabase("daily", {
        target,
        backupDir: realTarget,
        copyDir: linkDir,
        log: log as never,
      }),
    ).resolves.toMatchObject({ copyError: expect.stringMatching(/symbolic link/) });
  });
});

describe("copying a backup to the chosen folder", () => {
  it("writes every byte when a write takes only part of the buffer", async () => {
    const copyDir = path.join(dir, "copies");
    const open = fsp.open.bind(fsp);
    const spy = vi
      .spyOn(fsp, "open")
      .mockImplementation(async (...args: Parameters<typeof open>) => {
        const handle = await open(...args);
        if (args[1] !== "wx") return handle;
        const write = handle.write.bind(handle);
        handle.write = ((buffer: Buffer, offset: number, length: number) =>
          write(buffer, offset, Math.min(3, length))) as typeof handle.write;
        return handle;
      });

    try {
      const result = await backupDatabase("daily", {
        target,
        backupDir: dir,
        copyDir,
        log: log as never,
      });
      expect(result.copyError).toBeUndefined();
      expect(fs.readFileSync(result.copy!, "utf8")).toBe("backup bytes");
    } finally {
      spy.mockRestore();
    }
  });

  it("holds sp_getapplock until copyFileExclusive finishes", async () => {
    const copyDir = path.join(dir, "copies-lock");
    let lockReleasedBeforeCopy = false;
    const origOpen = fsp.open.bind(fsp);
    const spy = vi
      .spyOn(fsp, "open")
      .mockImplementation(async (...args: Parameters<typeof origOpen>) => {
        if (args[1] === "wx") {
          lockReleasedBeforeCopy = db.queries.some((q) => q.includes("sp_releaseapplock"));
        }
        return origOpen(...args);
      });
    try {
      const result = await backupDatabase("daily", {
        target,
        backupDir: dir,
        copyDir,
        log: log as never,
      });
      expect(result.copy).toBeDefined();
      expect(lockReleasedBeforeCopy).toBe(false);
      expect(db.queries.some((q) => q.includes("sp_releaseapplock"))).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("restoreDatabase hardening", () => {
  it("refuses UNC share backup paths before touching SQL or disk", async () => {
    await expect(
      restoreDatabase("\\\\attacker\\share\\evil.bak", {
        target,
        backupDir: dir,
        log: log as never,
      }),
    ).rejects.toThrow(messages.desktopBackup.restoreFromNetwork);
    expect(db.batches).toEqual([]);
  });

  it("stages the backup inside BackupDir/Staging, enforces WITH CHECKSUM on VERIFYONLY, parameterizes DB_ID, and cleans up", async () => {
    const bakFile = path.join(dir, "ProjectManager_2026-12-09_manual.bak");
    fs.writeFileSync(bakFile, "valid backup");
    await restoreDatabase(bakFile, { target, backupDir: dir, log: log as never });
    expect(
      db.batches.some((b) => b.includes("RESTORE VERIFYONLY FROM DISK = @src WITH CHECKSUM")),
    ).toBe(true);
    expect(db.batches.some((b) => b.includes("IF DB_ID(@db) IS NOT NULL"))).toBe(true);
    const stagingDir = path.join(dir, "Staging");
    expect(db.lastSrc.startsWith(`${stagingDir}${path.sep}`)).toBe(true);
    expect(path.basename(db.lastSrc)).toMatch(/^restore-source_[0-9a-f]+\.bak\.tmp$/);
    expect(fs.existsSync(stagingDir)).toBe(true);
    expect(fs.readdirSync(stagingDir).filter((f) => f.includes(".tmp"))).toEqual([]);
    expect(fs.readdirSync(dir).filter((f) => f.includes(".tmp"))).toEqual([]);
  });

  it("refuses symlinked Staging and fails closed when Staging denies access", async () => {
    const bakFile = path.join(dir, "ProjectManager_2026-12-09_manual.bak");
    fs.writeFileSync(bakFile, "valid backup");
    const targetDir = path.join(dir, "outside");
    fs.mkdirSync(targetDir);
    fs.symlinkSync(targetDir, path.join(dir, "Staging"), "junction");
    await expect(
      restoreDatabase(bakFile, { target, backupDir: dir, log: log as never }),
    ).rejects.toThrow(/symbolic link/);
    fs.rmSync(path.join(dir, "Staging"), { recursive: true, force: true });

    const origOpen = fsp.open.bind(fsp);
    const spy = vi
      .spyOn(fsp, "open")
      .mockImplementation(async (...args: Parameters<typeof origOpen>) => {
        if (String(args[0]).includes(`${path.sep}Staging${path.sep}`)) {
          throw Object.assign(new Error("EACCES"), { code: "EACCES" });
        }
        return origOpen(...args);
      });
    try {
      await expect(
        restoreDatabase(bakFile, { target, backupDir: dir, log: log as never }),
      ).rejects.toThrow(/Windows administrator access/);
    } finally {
      spy.mockRestore();
    }
  });
});
