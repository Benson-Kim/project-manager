import fs from "fs";
import { createRequire } from "module";
import os from "os";
import path from "path";
import { afterEach, describe, expect, it } from "vitest";
import {
  APP_ID,
  APP_NAME,
  appIdentity,
  backupCopyDir,
  carryOverProfile,
  parseRegQueryValue,
  programDataDir,
  resolveWindowsPaths,
  windowsProgramData,
  windowsSystemRoot,
} from "../app-folders";

const { channelConfig } = createRequire(__filename)("../../scripts/desktop/channel.cjs") as {
  channelConfig: (
    env: Record<string, string>,
    build: { enforce: boolean; version: string; full: boolean },
  ) => { productName: string; builderArgs: string[]; manifest: object };
};
const beta = appIdentity({ channel: "beta" });

const root = "C:\\ProgramData";
const has =
  (...files: string[]) =>
  (file: string) =>
    files.includes(file);

describe("programDataDir", () => {
  it("reads the new folder once it has a config", () => {
    const both = has(
      path.join(root, "Modulus", "machine.json"),
      path.join(root, "Project Manager", "machine.json"),
    );
    expect(programDataDir(root, both)).toBe(path.join(root, "Modulus"));
  });

  it("keeps reading the old folder on a PC set up before the rename", () => {
    const old = has(path.join(root, "Project Manager", "machine.json"));
    expect(programDataDir(root, old)).toBe(path.join(root, "Project Manager"));
  });

  it("names the new folder on a PC not set up yet", () => {
    expect(programDataDir(root, has())).toBe(path.join(root, "Modulus"));
  });
});

describe("backupCopyDir", () => {
  const base = "C:\\Users\\a\\OneDrive";
  const legacy = path.join(base, "Project Manager Backups");
  const current = path.join(base, "Modulus Backups");

  it("keeps the old folder while it is the only one", () => {
    expect(backupCopyDir(base, has(legacy))).toBe(legacy);
  });

  it("uses the new folder otherwise", () => {
    expect(backupCopyDir(base, has())).toBe(current);
    expect(backupCopyDir(base, has(legacy, current))).toBe(current);
  });
});

describe("carryOverProfile", () => {
  let appData = "";
  afterEach(() => fs.rmSync(appData, { recursive: true, force: true }));
  const make = (file: string, text = "x") => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };

  it("copies the settings once and leaves the caches and the old folder behind", () => {
    appData = fs.mkdtempSync(path.join(os.tmpdir(), "app-folders-"));
    const legacy = path.join(appData, "Project Manager");
    make(path.join(legacy, "settings.json"), "{}");
    make(path.join(legacy, "Local Storage", "leveldb", "000003.log"));
    make(path.join(legacy, "Cache", "data_0"));
    make(path.join(legacy, "Code Cache", "js", "index"));

    expect(carryOverProfile(appData)).toBeNull();
    const current = path.join(appData, "Modulus");
    expect(fs.readFileSync(path.join(current, "settings.json"), "utf8")).toBe("{}");
    expect(fs.existsSync(path.join(current, "Local Storage", "leveldb", "000003.log"))).toBe(true);
    expect(fs.existsSync(path.join(current, "Cache"))).toBe(false);
    expect(fs.existsSync(path.join(current, "Code Cache"))).toBe(false);
    expect(fs.existsSync(path.join(legacy, "settings.json"))).toBe(true);

    make(path.join(legacy, "settings.json"), "changed");
    expect(carryOverProfile(appData)).toBeNull();
    expect(fs.readFileSync(path.join(current, "settings.json"), "utf8")).toBe("{}");
  });

  it("does nothing for a new user", () => {
    appData = fs.mkdtempSync(path.join(os.tmpdir(), "app-folders-"));
    expect(carryOverProfile(appData)).toBeNull();
    expect(fs.existsSync(path.join(appData, "Modulus"))).toBe(false);
  });

  it("refuses a symbolic link / junction legacy root and skips symlinked children", () => {
    appData = fs.mkdtempSync(path.join(os.tmpdir(), "app-folders-"));
    const targetDir = path.join(appData, "elsewhere");
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(path.join(targetDir, "secret.txt"), "keep-out");

    const legacy = path.join(appData, "Project Manager");
    fs.symlinkSync(targetDir, legacy, "junction");
    expect(carryOverProfile(appData)).toMatch(/symbolic link/);
    expect(fs.existsSync(path.join(appData, "Modulus"))).toBe(false);

    fs.rmSync(legacy, { recursive: true, force: true });
    make(path.join(legacy, "settings.json"), "{}");
    fs.symlinkSync(targetDir, path.join(legacy, "linked-dir"), "junction");
    expect(carryOverProfile(appData)).toBeNull();
    expect(fs.existsSync(path.join(appData, "Modulus", "settings.json"))).toBe(true);
    expect(fs.existsSync(path.join(appData, "Modulus", "linked-dir"))).toBe(false);
  });
});

describe("verified Windows paths", () => {
  it("parses reg.exe query output and resists spoofed env vars", () => {
    expect(
      parseRegQueryValue(
        "HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\ProfileList\r\n" +
          "    ProgramData    REG_EXPAND_SZ    %SystemDrive%\\ProgramData\r\n",
        "ProgramData",
      ),
    ).toBe("%SystemDrive%\\ProgramData");

    const resolved = resolveWindowsPaths(
      (key, value) => {
        if (key.endsWith("CurrentVersion") && value === "SystemRoot") return "C:\\Windows";
        if (key.endsWith("ProfileList") && value === "ProgramData") {
          return "%SystemDrive%\\ProgramData";
        }
        return null;
      },
      { SystemRoot: "C:\\Users\\evil\\Windows", ProgramData: "C:\\Users\\evil\\ProgramData" },
    );
    expect(resolved).toEqual({
      systemRoot: "C:\\Windows",
      programData: "C:\\ProgramData",
    });
  });

  it.runIf(process.platform === "win32")(
    "reads real HKLM paths on Windows even when process.env is spoofed",
    () => {
      const origSys = process.env.SystemRoot;
      const origPd = process.env.ProgramData;
      try {
        process.env.SystemRoot = "C:\\Users\\spoofed\\Win";
        process.env.ProgramData = "C:\\Users\\spoofed\\PD";
        expect(windowsSystemRoot().toLowerCase()).not.toContain("spoofed");
        expect(windowsProgramData().toLowerCase()).not.toContain("spoofed");
      } finally {
        process.env.SystemRoot = origSys;
        process.env.ProgramData = origPd;
      }
    },
  );
});

describe("beta channel", () => {
  it("leaves the client build and the dev run as they were", () => {
    const client = { beta: false, name: "Modulus", id: "com.eliandigitalsolutions.modulus" };
    expect({ name: APP_NAME, id: APP_ID }).toEqual({ name: client.name, id: client.id });
    for (const manifest of [null, {}, { licensing: "enforce" }, { channel: "Beta" }]) {
      expect(appIdentity(manifest)).toEqual(client);
    }
  });

  it("runs under the name and id the beta build installs", () => {
    const built = channelConfig(
      { PM_CHANNEL: "beta" },
      { enforce: true, version: "1.2.3", full: false },
    );
    const app = appIdentity(built.manifest);
    expect(app.name).toBe(built.productName);
    expect(built.builderArgs).toContain(`-c.appId=${app.id}`);
  });

  it("never takes over the old settings or backup folder", () => {
    const appData = fs.mkdtempSync(path.join(os.tmpdir(), "app-folders-beta-"));
    try {
      fs.mkdirSync(path.join(appData, "Project Manager"));
      expect(carryOverProfile(appData, beta)).toBeNull();
      expect(fs.readdirSync(appData)).toEqual(["Project Manager"]);
    } finally {
      fs.rmSync(appData, { recursive: true, force: true });
    }
    const old = has(path.join("docs", "Project Manager Backups"));
    expect(backupCopyDir("docs", old, beta)).toBe(path.join("docs", "Modulus Beta Backups"));
  });
});

describe("installer config", () => {
  const config = fs.readFileSync(
    path.join(__dirname, "..", "..", "electron-builder.config.cjs"),
    "utf8",
  );

  it("installs under the same name and id the app runs as", () => {
    expect(config).toContain(`appId: "${APP_ID}",`);
    expect(config).toContain(`productName: "${APP_NAME}",`);
    expect(config).toContain(`shortcutName: "${APP_NAME}",`);
  });
});
