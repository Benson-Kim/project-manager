import fs from "fs";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { backupDatabase, latestBackup } from "../backup";

const db = vi.hoisted(() => ({ verifyFails: false }));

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
          return req;
        },
        batch: async (text: string) => {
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
});
