import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfigAccessDeniedError, readMachineConfig, SetupRequiredError } from "../machine-config";

let dir: string;
const file = () => path.join(dir, "machine.json");

const v1 = {
  schemaVersion: 1,
  sql: {
    instanceName: "PROJECTMGR",
    host: "127.0.0.1",
    port: 14330,
    database: "ProjectManager",
    user: "pm_app",
    password: "x".repeat(32),
  },
  authSecret: "s".repeat(44),
  backupDir: "C:\\ProgramData\\Project Manager\\Backups",
  provisionedAtUtc: "2026-10-09T10:00:00.000Z",
};

function write(content: unknown) {
  fs.writeFileSync(file(), typeof content === "string" ? content : JSON.stringify(content));
}

function setupError(): SetupRequiredError {
  try {
    readMachineConfig(file());
  } catch (err) {
    if (err instanceof SetupRequiredError) return err;
    throw err;
  }
  throw new Error("expected SetupRequiredError");
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "pm-machine-"));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("readMachineConfig (ADR-0026 §9)", () => {
  it("reads a config with the uploads folder (what provision.ps1 writes since F1)", () => {
    write({ ...v1, uploadsDir: "C:\\ProgramData\\Project Manager\\Uploads" });
    expect(readMachineConfig(file()).uploadsDir).toBe("C:\\ProgramData\\Project Manager\\Uploads");
  });

  it("accepts a UTF-8 BOM (Windows PowerShell)", () => {
    write(`\uFEFF${JSON.stringify({ ...v1, uploadsDir: "U" })}`);
    expect(readMachineConfig(file()).uploadsDir).toBe("U");
  });

  it("accepts optional sqlWeb (schemaVersion stays 1) and validates it when present", () => {
    const sqlWeb = { ...v1.sql, user: "pm_web", password: "w".repeat(32) };
    write({ ...v1, sqlWeb });
    const cfg = readMachineConfig(file());
    expect(cfg.sqlWeb).toEqual(sqlWeb);

    write({
      ...v1,
      sqlWeb: { ...sqlWeb, host: "10.0.0.5" },
      backupDir: "C:\\ProgramData\\Modulus\\Backups",
    });
    expect(() =>
      readMachineConfig(file(), { packaged: true, programData: "C:\\ProgramData", beta: false }),
    ).toThrow(/sqlWeb host is untrusted/);
  });

  it.each([
    ["no uploadsDir", v1],
    ["an empty uploadsDir", { ...v1, uploadsDir: "" }],
  ])(
    "a PC provisioned before F1 (%s) still starts: uploads are off, nothing to repair",
    (_l, content) => {
      write(content);
      const config = readMachineConfig(file());
      expect(config.uploadsDir).toBeUndefined();
      expect(config.sql.instanceName).toBe("PROJECTMGR");
    },
  );

  it("keeps schemaVersion 1: a newer number is refused like before (1.0.x apps do the same)", () => {
    write({ ...v1, schemaVersion: 2, uploadsDir: "U" });
    expect(setupError().message).toMatch(/incomplete/);
  });

  it.each([
    ["missing", null, /not found/],
    ["unreadable", "{not json", /unreadable/],
    ["incomplete", { ...v1, sql: { ...v1.sql, password: "" }, uploadsDir: "U" }, /incomplete/],
    ["invalid port 0", { ...v1, sql: { ...v1.sql, port: 0 } }, /incomplete/],
    ["invalid port 70000", { ...v1, sql: { ...v1.sql, port: 70000 } }, /incomplete/],
    ["float port", { ...v1, sql: { ...v1.sql, port: 14330.5 } }, /incomplete/],
    ["bad instanceName", { ...v1, sql: { ...v1.sql, instanceName: "bad;name" } }, /incomplete/],
    ["non-string uploadsDir", { ...v1, uploadsDir: 123 }, /incomplete/],
  ])("a %s config needs the full setup", (_l, content, reason) => {
    if (content !== null) write(content);
    expect(setupError().message).toMatch(reason);
  });

  it("refuses a symbolic link machine.json", () => {
    write(v1);
    const realLstat = fs.lstatSync;
    const spy = vi.spyOn(fs, "lstatSync").mockImplementation(((
      p: fs.PathLike,
      ...rest: unknown[]
    ) => {
      if (String(p) === file()) {
        return {
          isSymbolicLink: () => true,
          isFile: () => false,
        } as unknown as fs.Stats;
      }
      return (realLstat as (...a: unknown[]) => fs.Stats)(p, ...rest);
    }) as typeof fs.lstatSync);
    try {
      expect(() => readMachineConfig(file())).toThrow(/not a regular file/);
    } finally {
      spy.mockRestore();
    }
  });

  describe("packaged trust boundaries", () => {
    const pkgOpts = { packaged: true, programData: "C:\\ProgramData", beta: false };

    it("accepts loopback hosts, PROJECTMGR, and ProgramData Backups/Uploads", () => {
      for (const host of ["127.0.0.1", "localhost", "::1"]) {
        write({
          ...v1,
          sql: { ...v1.sql, host },
          backupDir: "C:\\ProgramData\\Modulus\\Backups",
          uploadsDir: "C:\\ProgramData\\Modulus\\Uploads",
        });
        expect(readMachineConfig(file(), pkgOpts).sql.host).toBe(host);
      }
      write({
        ...v1,
        sql: { ...v1.sql, database: "ModulusBeta" },
        backupDir: "C:\\ProgramData\\Modulus Beta\\Backups",
        uploadsDir: "C:\\ProgramData\\Modulus Beta\\Uploads",
      });
      expect(readMachineConfig(file(), { ...pkgOpts, beta: true }).backupDir).toContain(
        "Modulus Beta",
      );
    });

    it("accepts optional sqlWeb (schemaVersion stays 1) and validates it when present", () => {
      const sqlWeb = { ...v1.sql, user: "pm_web", password: "w".repeat(32) };
      write({ ...v1, sqlWeb });
      const cfg = readMachineConfig(file());
      expect(cfg.sqlWeb).toEqual(sqlWeb);

      write({
        ...v1,
        sqlWeb: { ...sqlWeb, host: "10.0.0.5" },
        backupDir: "C:\\ProgramData\\Modulus\\Backups",
      });
      expect(() =>
        readMachineConfig(file(), { packaged: true, programData: "C:\\ProgramData", beta: false }),
      ).toThrow(/sqlWeb host is untrusted/);
    });

    it("refuses untrusted file or parent-directory owners when owner verification runs", () => {
      write({
        ...v1,
        backupDir: "C:\\ProgramData\\Modulus\\Backups",
      });
      for (const verifier of [
        (targetPath: string) => targetPath === file(),
        (targetPath: string) => targetPath !== file(),
      ]) {
        let caught: unknown;
        try {
          readMachineConfig(file(), { ...pkgOpts, verifyTrustedAdminOwner: verifier });
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeInstanceOf(SetupRequiredError);
        expect(caught).not.toBeInstanceOf(ConfigAccessDeniedError);
        expect((caught as Error).message).toMatch(/Database configuration owner is untrusted/);
      }
      expect(
        readMachineConfig(file(), {
          ...pkgOpts,
          verifyTrustedAdminOwner: () => true,
        }).sql.database,
      ).toBe("ProjectManager");
    });

    it("keeps missing file as not found when packaged even if owner check would return false", () => {
      const verifyTrustedAdminOwner = vi.fn(() => false);
      let caught: unknown;
      try {
        readMachineConfig(file(), { ...pkgOpts, verifyTrustedAdminOwner });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(SetupRequiredError);
      expect(caught).not.toBeInstanceOf(ConfigAccessDeniedError);
      expect((caught as Error).message).toMatch(/not found/);
      expect((caught as Error).message).not.toMatch(/owner is untrusted/);
      expect(verifyTrustedAdminOwner).not.toHaveBeenCalled();
    });

    it.each([
      ["non-loopback host", { ...v1, sql: { ...v1.sql, host: "10.0.0.5" } }, /host is untrusted/],
      [
        "non-PROJECTMGR instance",
        { ...v1, sql: { ...v1.sql, instanceName: "SQLEXPRESS" } },
        /instance is untrusted/,
      ],
      [
        "arbitrary backupDir",
        { ...v1, backupDir: "C:\\Users\\evil\\Backups" },
        /backupDir is untrusted/,
      ],
      [
        "traversal in backupDir",
        { ...v1, backupDir: "C:\\ProgramData\\Modulus\\..\\evil\\Backups" },
        /backupDir is untrusted/,
      ],
      ["UNC backupDir", { ...v1, backupDir: "\\\\evil\\share\\Backups" }, /backupDir is untrusted/],
      [
        "beta backupDir in client build",
        { ...v1, backupDir: "C:\\ProgramData\\Modulus Beta\\Backups" },
        /backupDir is untrusted/,
      ],
      [
        "arbitrary uploadsDir",
        { ...v1, backupDir: "C:\\ProgramData\\Modulus\\Backups", uploadsDir: "C:\\Temp\\Uploads" },
        /uploadsDir is untrusted/,
      ],
      [
        "unsafe database name",
        {
          ...v1,
          sql: { ...v1.sql, database: "Project;Manager" },
          backupDir: "C:\\ProgramData\\Modulus\\Backups",
        },
        /incomplete/,
      ],
      [
        "short authSecret",
        { ...v1, authSecret: "short", backupDir: "C:\\ProgramData\\Modulus\\Backups" },
        /incomplete/,
      ],
      [
        "mismatched sqlWeb database",
        {
          ...v1,
          sqlWeb: { ...v1.sql, user: "pm_web", password: "w".repeat(32), database: "OtherDb" },
          backupDir: "C:\\ProgramData\\Modulus\\Backups",
        },
        /sqlWeb database is untrusted/,
      ],
      [
        "wrong packaged database",
        {
          ...v1,
          sql: { ...v1.sql, database: "ModulusBeta" },
          backupDir: "C:\\ProgramData\\Modulus\\Backups",
        },
        /database is untrusted/,
      ],
    ])("rejects %s when packaged", (_label, content, pattern) => {
      write(content);
      expect(() => readMachineConfig(file(), pkgOpts)).toThrow(pattern);
    });
  });
});

describe("readMachineConfig access failures", () => {
  function failWith(method: "lstatSync" | "openSync" | "readFileSync", code: string) {
    const real = fs[method] as (...args: unknown[]) => unknown;
    vi.spyOn(fs, method).mockImplementation(((...args: unknown[]) => {
      if (
        String(args[0]) === file() ||
        (method === "readFileSync" && typeof args[0] === "number")
      ) {
        throw Object.assign(new Error(code), { code });
      }
      return real(...args);
    }) as never);
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ["lstatSync", "EACCES"],
    ["lstatSync", "EPERM"],
    ["openSync", "EACCES"],
    ["openSync", "EPERM"],
    ["readFileSync", "EACCES"],
    ["readFileSync", "EPERM"],
  ] as const)("%s failing with %s is an access-denied error", (method, code) => {
    write(v1);
    failWith(method, code);
    let caught: unknown;
    try {
      readMachineConfig(file());
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ConfigAccessDeniedError);
    expect(caught).toBeInstanceOf(SetupRequiredError);
    expect((caught as Error).name).toBe("ConfigAccessDeniedError");
    expect((caught as Error).message).not.toContain(v1.sql.password);
  });

  it.each([
    ["lstatSync", "EACCES"],
    ["lstatSync", "EPERM"],
    ["openSync", "EACCES"],
    ["openSync", "EPERM"],
  ] as const)(
    "%s failing with %s when packaged stays ConfigAccessDeniedError even if owner check would return false",
    (method, code) => {
      write({ ...v1, backupDir: "C:\\ProgramData\\Modulus\\Backups" });
      failWith(method, code);
      const verifyTrustedAdminOwner = vi.fn(() => false);
      let caught: unknown;
      try {
        readMachineConfig(file(), {
          packaged: true,
          programData: "C:\\ProgramData",
          beta: false,
          verifyTrustedAdminOwner,
        });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(ConfigAccessDeniedError);
      expect(caught).toBeInstanceOf(SetupRequiredError);
      expect(verifyTrustedAdminOwner).not.toHaveBeenCalled();
    },
  );

  it("keeps a missing file as the plain not-found error", () => {
    const err = setupError();
    expect(err).not.toBeInstanceOf(ConfigAccessDeniedError);
    expect(err.message).toMatch(/not found/);
  });

  it("does not turn other read failures into an access-denied error", () => {
    write(v1);
    failWith("readFileSync", "EBUSY");
    const err = setupError();
    expect(err).not.toBeInstanceOf(ConfigAccessDeniedError);
  });

  it("accepts the optional access group marker and leaves schemaVersion at 1", () => {
    write({ ...v1, accessGroup: "Modulus Users" });
    const cfg = readMachineConfig(file());
    expect(cfg.accessGroup).toBe("Modulus Users");
    expect(cfg.schemaVersion).toBe(1);
  });

  it("reads a config without the marker (written before the group existed)", () => {
    write(v1);
    expect(readMachineConfig(file()).accessGroup).toBeUndefined();
  });

  it.each([[42], [null], [["Modulus Users"]]])(
    "rejects an access group marker of the wrong type (%j)",
    (accessGroup) => {
      write({ ...v1, accessGroup });
      expect(setupError().message).toMatch(/incomplete/);
    },
  );
});
