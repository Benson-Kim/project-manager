import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SettingsStore, isSafeBackupCopyDir } from "../user-settings";

describe("isSafeBackupCopyDir & SettingsStore hardening", () => {
  it("refuses UNC shares, DataRoot containment, executable names, BiDi chars, and DOS devices", () => {
    const dataRoot = "C:\\ProgramData\\Modulus";
    expect(isSafeBackupCopyDir("D:\\Backups\\Modulus", dataRoot)).toBe(true);
    expect(isSafeBackupCopyDir("\\\\attacker\\share\\backups", dataRoot)).toBe(false);
    expect(isSafeBackupCopyDir("C:\\ProgramData\\Modulus", dataRoot)).toBe(false);
    expect(isSafeBackupCopyDir("C:\\ProgramData\\Modulus\\Backups", dataRoot)).toBe(false);
    expect(isSafeBackupCopyDir("C:\\Tools\\payload.exe", dataRoot)).toBe(false);
    expect(isSafeBackupCopyDir("C:\\CON\\Backups", dataRoot)).toBe(false);
    expect(isSafeBackupCopyDir("D:\\Backups\u202E", dataRoot)).toBe(false);
    expect(isSafeBackupCopyDir("D:\\Backups\\..", dataRoot)).toBe(false);
  });

  it("sanitizes unsafe tampered backupCopyDir on load and setDataRoot and rejects unsafe set()", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "modulus-settings-"));
    try {
      fs.writeFileSync(
        path.join(dir, "settings.json"),
        JSON.stringify({
          backupCopyDir: "\\\\evil\\share",
          backupCopyEnabled: true,
        }),
      );
      const store = new SettingsStore(dir);
      expect(store.get().backupCopyDir).not.toContain("\\\\evil\\share");
      expect(store.get().backupCopyEnabled).toBe(false);

      expect(() => store.set({ backupCopyDir: "C:\\ProgramData\\Modulus\\Uploads" })).not.toThrow();
      store.setDataRoot("C:\\ProgramData\\Modulus");
      expect(store.get().backupCopyDir).not.toContain("ProgramData\\Modulus");
      expect(() => store.set({ backupCopyDir: "\\\\evil\\share" })).toThrow();
      expect(() => store.set({ backupCopyDir: "C:\\ProgramData\\Modulus\\Backups" })).toThrow();

      store.set({ trayHintShown: true });
      const leftover = fs.readdirSync(dir).filter((f) => f.includes(".tmp"));
      expect(leftover).toEqual([]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  describe("a copy folder that is no longer accepted", () => {
    const share = "\\\\nas\\backups";
    let dir: string;
    beforeEach(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "modulus-settings-"));
    });
    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
    const saved = (settings: object) =>
      fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify(settings));

    it("is remembered across restarts until the user has been told", () => {
      saved({ backupCopyDir: share, backupCopyEnabled: true });
      new SettingsStore(dir).set({ trayHintShown: true });

      const restarted = new SettingsStore(dir);
      expect(restarted.get()).toMatchObject({ backupCopyEnabled: false, refusedCopyDir: share });

      restarted.set({ refusedCopyDir: undefined });
      expect(new SettingsStore(dir).get().refusedCopyDir).toBeUndefined();
    });

    it("is remembered when only the data folder rules it out", () => {
      const inside = "C:\\ProgramData\\Modulus\\Copies";
      saved({ backupCopyDir: inside, backupCopyEnabled: true });
      const store = new SettingsStore(dir);
      store.setDataRoot("C:\\ProgramData\\Modulus");
      expect(store.get().refusedCopyDir).toBe(inside);
    });

    it("is not mentioned when nothing was being copied there", () => {
      saved({ backupCopyDir: share, backupCopyEnabled: false });
      expect(new SettingsStore(dir).get().refusedCopyDir).toBeUndefined();
    });
  });
});
