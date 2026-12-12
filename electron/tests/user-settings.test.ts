import fs from "fs";
import os from "os";
import path from "path";
import { describe, expect, it } from "vitest";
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

      // Atomic temp write leaves no lingering *.tmp files
      store.set({ trayHintShown: true });
      const leftover = fs.readdirSync(dir).filter((f) => f.includes(".tmp"));
      expect(leftover).toEqual([]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
