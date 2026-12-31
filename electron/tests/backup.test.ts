import fs from "fs";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { messages } from "../../src/lib/messages";
import {
  backupDatabase,
  canServeAfterFailedRestore,
  finishInterruptedRestore,
  latestBackup,
  restoreDatabase,
  UnfinishedRestoreError,
} from "../backup";

const db = vi.hoisted(() => ({
  verifyFails: false,
  queries: [] as string[],
  batches: [] as string[],
  lastSrc: "",
  markFails: false,
  restoreFails: false,
  restricted: false,
  connectFails: false,
  script: "",
}));

vi.mock("../db", () => ({
  sql: { NVarChar: "NVarChar" },
  quoteName: (name: string) => `[${name}]`,
  connect: async () =>
    db.connectFails
      ? Promise.reject(new Error("server not started"))
      : {
          close: async () => undefined,
          request: () => {
            const inputs: Record<string, string> = {};
            const req = {
              input: (name: string, _type: unknown, value: string) => {
                inputs[name] = value;
                if (name === "src") db.lastSrc = value;
                if (name === "script") db.script = value;
                return req;
              },
              query: async (text: string) => {
                db.queries.push(text);
                if (text.includes("sp_getapplock")) return { recordset: [{ lockResult: 0 }] };
                if (text.includes("RESTORE FILELISTONLY")) {
                  return { recordset: [{ LogicalName: "ProjectManager", Type: "D" }] };
                }
                if (text.includes("sys.master_files")) return { recordset: [] };
                if (text.includes("AS pending")) return { recordset: db.restricted ? [{}] : [] };
                if (text.includes("AS access")) {
                  return {
                    recordset: [{ access: db.restricted ? "RESTRICTED_USER" : "MULTI_USER" }],
                  };
                }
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
                if (db.markFails && text.includes("sp_executesql"))
                  throw new Error("connection lost");
                if (db.restoreFails && text.startsWith("RESTORE DATABASE"))
                  throw new Error("disk full");
                return {};
              },
            };
            return req;
          },
        },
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
const dbDir = path.join(__dirname, "..", "..", "db");

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "pm-backup-"));
  db.verifyFails = false;
  db.queries = [];
  db.batches = [];
  db.lastSrc = "";
  db.markFails = false;
  db.restoreFails = false;
  db.restricted = false;
  db.connectFails = false;
  db.script = "";
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("backupDatabase", () => {
  it("keeps a verified backup", async () => {
    const result = await backupDatabase("daily", {
      target,
      backupDir: dir,
      log: log as never,
    });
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
        dbDir,
        log: log as never,
      }),
    ).rejects.toThrow(messages.desktopBackup.restoreFromNetwork);
    expect(db.batches).toEqual([]);
  });

  it("stages the backup inside BackupDir/Staging, enforces WITH CHECKSUM on VERIFYONLY, parameterizes DB_ID, and cleans up", async () => {
    const bakFile = path.join(dir, "ProjectManager_2026-12-09_manual.bak");
    fs.writeFileSync(bakFile, "valid backup");
    await restoreDatabase(bakFile, { target, backupDir: dir, dbDir, log: log as never });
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
      restoreDatabase(bakFile, { target, backupDir: dir, dbDir, log: log as never }),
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
        restoreDatabase(bakFile, { target, backupDir: dir, dbDir, log: log as never }),
      ).rejects.toThrow(/Windows administrator access/);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("calendar links after a restore", () => {
  const bak = () => {
    const file = path.join(dir, "ProjectManager_2026-12-09_manual.bak");
    fs.writeFileSync(file, "valid backup");
    return file;
  };
  const restore = () =>
    restoreDatabase(bak(), { target, backupDir: dir, dbDir, log: log as never });
  const batchAt = (text: string) => db.batches.findIndex((batch) => batch.includes(text));
  const open = "ALTER DATABASE [ProjectManager] SET MULTI_USER";

  it("marks them while the database is still closed to the app's login", async () => {
    await restore();
    const restored = batchAt("WITH REPLACE, RECOVERY, RESTRICTED_USER");
    const marked = batchAt("EXEC [ProjectManager].sys.sp_executesql @script");
    expect(restored).toBeGreaterThan(-1);
    expect(marked).toBeGreaterThan(restored);
    expect(db.batches.indexOf(open)).toBeGreaterThan(marked);
    expect(db.script).toContain("UPDATE app.CalendarEventLink");
  });

  it("runs a script that a backup from before calendar sync passes", () => {
    const script = fs.readFileSync(path.join(dbDir, "restore", "mark-calendar-links.sql"), "utf8");
    const updates = script.match(/UPDATE app\.\w+/g) ?? [];
    expect(updates).toHaveLength(2);
    for (const update of updates) {
      const table = update.slice("UPDATE ".length);
      expect(script).toContain(`IF OBJECT_ID(N'${table}', N'U') IS NOT NULL\n    ${update} SET`);
    }
    expect(script).not.toMatch(/^\s*(USE\s|GO\s*$)/m);
  });

  it("closes a database that came back single-user rather than opening it unmarked", async () => {
    await restore();
    const after = db.batches[batchAt("RESTORE DATABASE") + 1];
    expect(after).toContain("user_access_desc = N'SINGLE_USER'");
    expect(after).toContain("SET RESTRICTED_USER");
  });

  it("opens the old data again when the restore did not replace it", async () => {
    db.restoreFails = true;
    await expect(restore()).rejects.toThrow("disk full");
    expect(db.batches.at(-1)).toContain("SET MULTI_USER");
  });

  it("leaves the database closed to the app when marking fails", async () => {
    db.markFails = true;
    await expect(restore()).rejects.toThrow(UnfinishedRestoreError);
    expect(db.batches).not.toContain(open);
    expect(batchAt("sp_executesql")).toBe(db.batches.length - 1);
  });

  it("does not start a restore it could not finish", async () => {
    await expect(
      restoreDatabase(bak(), { target, backupDir: dir, dbDir: dir, log: log as never }),
    ).rejects.toThrow(/mark-calendar-links/);
    expect(db.batches).toEqual([]);
  });

  it("does not mark or open a database the restore did not replace", async () => {
    db.restoreFails = true;
    db.restricted = true;
    await expect(restore()).rejects.toThrow("disk full");
    expect(batchAt("sp_executesql")).toBe(-1);
    expect(db.batches).not.toContain(open);
  });

  it("finishes a restore that was cut short, and nothing else", async () => {
    expect(await finishInterruptedRestore({ target, dbDir, log: log as never })).toBe(false);
    expect(db.batches).toEqual([]);
    db.restricted = true;
    expect(await finishInterruptedRestore({ target, dbDir, log: log as never })).toBe(true);
    expect(db.batches).toEqual(["EXEC [ProjectManager].sys.sp_executesql @script", open]);
  });

  it("reports a restore it cannot finish as unfinished", async () => {
    db.restricted = true;
    db.markFails = true;
    await expect(finishInterruptedRestore({ target, dbDir, log: log as never })).rejects.toThrow(
      UnfinishedRestoreError,
    );
    await expect(
      finishInterruptedRestore({ target, dbDir: dir, log: log as never }),
    ).rejects.toThrow(UnfinishedRestoreError);
    expect(db.batches).not.toContain(open);
  });

  const settle = (error: unknown, scripts = dbDir) =>
    canServeAfterFailedRestore(error, { target, dbDir: scripts, log: log as never });

  it("restarts the app after a failure that replaced nothing", async () => {
    db.restoreFails = true;
    const error = await restore().catch((err: unknown) => err);
    db.batches = [];
    expect(await settle(error)).toBe(true);
    expect(db.batches).toEqual([]);
  });

  it("marks and holds the app when RESTORE threw but the data had been replaced", async () => {
    db.restoreFails = true;
    db.restricted = true;
    const error = await restore().catch((err: unknown) => err);
    db.batches = [];
    expect(await settle(error)).toBe(false);
    expect(db.batches).toEqual(["EXEC [ProjectManager].sys.sp_executesql @script", open]);
  });

  it("holds the app when the database cannot be settled", async () => {
    db.restricted = true;
    expect(await settle(new Error("lost"), dir)).toBe(false);
    db.markFails = true;
    expect(await settle(new Error("lost"))).toBe(false);
    db.queries = [];
    expect(await settle(new UnfinishedRestoreError(null))).toBe(false);
    expect(db.queries).toEqual([]);
  });

  it("holds the app when the server cannot be reached", async () => {
    db.connectFails = true;
    expect(await settle(new Error("disk full"))).toBe(false);
    expect(db.queries).toEqual([]);
  });

  const mapping = "sp_executesql @script, N'@login sysname', @login = @login";

  it("maps the web login after marking, before the database is opened", async () => {
    await restoreDatabase(bak(), {
      target,
      backupDir: dir,
      dbDir,
      webLogin: "pm_web",
      log: log as never,
    });
    expect(batchAt(mapping)).toBeGreaterThan(batchAt("sp_executesql"));
    expect(db.batches.indexOf(open)).toBeGreaterThan(batchAt(mapping));
    expect(db.script).toContain("CREATE USER ");
    expect(db.script).toContain("ALTER ROLE app_executor ADD MEMBER");
    expect(db.script).not.toContain("db_owner");
  });

  it("maps it too when finishing a restore that was cut short", async () => {
    db.restricted = true;
    await finishInterruptedRestore({ target, dbDir, webLogin: "pm_web", log: log as never });
    expect(batchAt(mapping)).toBeGreaterThan(-1);
    expect(db.batches.at(-1)).toBe(open);
  });

  it("maps nothing when the server signs in with the app's own login", async () => {
    db.restricted = true;
    await finishInterruptedRestore({ target, dbDir, webLogin: "PM", log: log as never });
    expect(batchAt(mapping)).toBe(-1);
  });

  it("offers the newest safety copy, not just the newest backup", async () => {
    const safety = path.join(dir, "ProjectManager_2026-12-09_000000_aaaaaa_pre-restore.bak");
    const daily = path.join(dir, "ProjectManager_2026-12-10_000000_bbbbbb_daily.bak");
    fs.writeFileSync(safety, "a");
    fs.writeFileSync(daily, "b");
    fs.utimesSync(safety, new Date("2026-12-09"), new Date("2026-12-09"));
    expect((await latestBackup(dir, target.database, "pre-restore"))?.file).toBe(safety);
  });

  it("finishes it at start-up and never serves an unfinished one", () => {
    const main = fs.readFileSync(path.join(__dirname, "..", "main.ts"), "utf8");
    const finish = main.indexOf("await finishRestoreBeforeOpening(cfg)");
    expect(finish).toBeGreaterThan(-1);
    expect(finish).toBeLessThan(main.indexOf("await ensureSchemaDeployed(cfg)"));
    expect(main).toContain("if (mustClose) filesNote = await restoreAttachmentFiles(cfg, file);");
    expect(main).toMatch(/if \(!mustClose\) \{\s+try \{\s+const url = await srv\.start\(\);/);
    const builder = fs.readFileSync(
      path.join(__dirname, "..", "..", "electron-builder.config.cjs"),
      "utf8",
    );
    expect(builder).toContain('"restore/*.sql"');
  });
});
