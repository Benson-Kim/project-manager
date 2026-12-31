import { describe, expect, it } from "vitest";
import { nextServerEnv } from "../next-server";

const opts = {
  db: { host: "127.0.0.1", port: 14330, database: "ProjectManager", user: "pm_web", password: "p" },
  authSecret: "s",
};

describe("nextServerEnv: strict OS allowlist and machine configuration", () => {
  it("passes the machine's uploads folder and turns uploads on", () => {
    const env = nextServerEnv({ ...opts, uploadsDir: "C:\\PD\\Uploads" }, 3001, {});
    expect(env.UPLOADS_ENABLED).toBe("true");
    expect(env.UPLOADS_DIR).toBe("C:\\PD\\Uploads");
  });

  it("turns uploads off without the folder, never falling back to the install folder", () => {
    const env = nextServerEnv(opts, 3001, {
      UPLOADS_DIR: "C:\\elsewhere",
      UPLOADS_ENABLED: "true",
    });
    expect(env.UPLOADS_ENABLED).toBe("false");
    expect(env.UPLOADS_DIR).toBe("");
  });

  it("passes this PC's backup status files, and none from the surrounding environment", () => {
    const machine = "C:\\AD\\backup-status.json";
    const user = "C:\\Users\\u\\AppData\\Roaming\\Modulus\\backup-status.json";
    const env = nextServerEnv({ ...opts, backupStatusFiles: { machine, user } }, 3001, {});
    expect(env.BACKUP_STATUS_FILE).toBe(machine);
    expect(env.BACKUP_STATUS_USER_FILE).toBe(user);
    const userOnly = nextServerEnv({ ...opts, backupStatusFiles: { user } }, 3001, {});
    expect(userOnly.BACKUP_STATUS_FILE).toBe(user);
    expect(userOnly.BACKUP_STATUS_USER_FILE).toBe(user);
    const outside = { BACKUP_STATUS_FILE: "C:\\x", BACKUP_STATUS_USER_FILE: "C:\\y" };
    expect(nextServerEnv(opts, 3001, outside).BACKUP_STATUS_FILE).toBe("");
    expect(nextServerEnv(opts, 3001, outside).BACKUP_STATUS_USER_FILE).toBe("");
  });

  it("binds to loopback with the machine's database", () => {
    const env = nextServerEnv(opts, 3001, {});
    expect(env).toMatchObject({
      HOSTNAME: "127.0.0.1",
      PORT: "3001",
      DB_SERVER: "127.0.0.1",
      DB_PORT: "14330",
      DB_USER: "pm_web",
      AUTH_URL: "http://127.0.0.1:3001",
    });
  });

  it("strips dangerous and unallowlisted variables from the surrounding user environment", () => {
    const env = nextServerEnv(opts, 0, {
      PATH: "C:\\Windows\\System32",
      ProgramFiles: "C:\\Program Files",
      SystemRoot: "C:\\Windows",
      WINDIR: "C:\\Windows",
      COMSPEC: "C:\\Windows\\System32\\cmd.exe",
      TEMP: "C:\\Temp",
      TMP: "C:\\Temp",
      TZ: "UTC",
      RATE_LIMIT_MAX: "999999",
      RATE_LIMIT_WINDOW_MS: "1",
      PUSH_DISPATCH_TOKEN: "injected-dispatch",
      DB_SERVICE_INSTANCE: "EVIL",
      NODE_EXTRA_CA_CERTS: "C:\\rogue.pem",
      NODE_OPTIONS: "--require C:\\evil.js",
      ELECTRON_RUN_AS_NODE: "1",
      TRUSTED_PROXY_COUNT: "5",
      PM_LICENCE_ENFORCE: "0",
    });

    expect(env.PATH).toBe("C:\\Windows\\System32");
    expect(env.ProgramFiles).toBe("C:\\Program Files");
    expect(env.SystemRoot).toBe("C:\\Windows");
    expect(env.WINDIR).toBe("C:\\Windows");
    expect(env.COMSPEC).toBe("C:\\Windows\\System32\\cmd.exe");
    expect(env.TEMP).toBe("C:\\Temp");
    expect(env.TMP).toBe("C:\\Temp");
    expect(env.TZ).toBe("UTC");

    expect(env.RATE_LIMIT_MAX).toBeUndefined();
    expect(env.RATE_LIMIT_WINDOW_MS).toBeUndefined();
    expect(env.PUSH_DISPATCH_TOKEN).toBeUndefined();
    expect(env.DB_SERVICE_INSTANCE).toBeUndefined();
    expect(env.NODE_EXTRA_CA_CERTS).toBeUndefined();
    expect(env.NODE_OPTIONS).toBeUndefined();
    expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined();
    expect(env.TRUSTED_PROXY_COUNT).toBe("0");
    expect(env.PM_LICENCE_ENFORCE).toBe("");
    expect(env.FILES_SWEEP_TOKEN).toBe("");
    expect(env.AV_MODE).toBe(process.platform === "win32" ? "defender" : "disabled");
    expect(env.AV_ALLOW_UNSCANNED).toBe("true");
    expect(nextServerEnv({ ...opts, sweepToken: "abc" }, 3001, {}).FILES_SWEEP_TOKEN).toBe("abc");
  });
});

describe("nextServerEnv: the mark of earlier use", () => {
  const licence = { enforce: true, machineHash: "", publicKeys: "{}", markKey: "", kept: false };

  it("is always said by the app, so a Windows variable of that name has no effect", () => {
    const windows = { PM_LICENCE_KEPT: "1" };
    expect(nextServerEnv(opts, 3001, windows).PM_LICENCE_KEPT).toBe("");
    expect(nextServerEnv({ ...opts, licence }, 3001, windows).PM_LICENCE_KEPT).toBe("");
  });

  it("is passed for a kept installation", () => {
    const env = nextServerEnv({ ...opts, licence: { ...licence, kept: true } }, 3001, {});
    expect(env.PM_LICENCE_KEPT).toBe("1");
  });
});
