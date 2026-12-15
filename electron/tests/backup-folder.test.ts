import { describe, expect, it, vi } from "vitest";
import { messages } from "../../src/lib/messages";
import { copyFolderAdvice, isNetworkPath, openBackupFolder } from "../backup-folder";

const copy = messages.desktopBackup;
const dir = "D:\\Backups";

function deps(over: Partial<Parameters<typeof openBackupFolder>[2]> = {}) {
  return {
    hasRemoteTarget: async () => false,
    hasLink: () => false,
    isFolder: () => true,
    open: vi.fn(async () => ""),
    ...over,
  };
}

describe("openBackupFolder", () => {
  it("opens a folder on this PC and has nothing to say", async () => {
    const d = deps();
    expect(await openBackupFolder(dir, true, d)).toBeNull();
    expect(d.open).toHaveBeenCalledWith(dir);
  });

  it.each([
    ["a network drive", { hasRemoteTarget: async () => true }],
    ["a linked folder", { hasLink: () => true }],
  ])("says to use File Explorer for %s, and does not open or read it", async (_name, over) => {
    const isFolder = vi.fn(() => true);
    const d = deps({ ...over, isFolder });
    expect(await openBackupFolder(dir, true, d)).toBe(copy.openYourself);
    expect(isFolder).not.toHaveBeenCalled();
    expect(d.open).not.toHaveBeenCalled();
  });

  it("tells a missing folder from copying never having been switched on", async () => {
    const missing = deps({ isFolder: () => false });
    expect(await openBackupFolder(dir, true, missing)).toBe(copy.notFound);
    expect(await openBackupFolder(dir, false, missing)).toBe(copy.notCopying);
    expect(missing.open).not.toHaveBeenCalled();
  });

  it("says so when Windows could not open it", async () => {
    const d = deps({ open: async () => "Failed to open path" });
    expect(await openBackupFolder(dir, true, d)).toBe(copy.openYourself);
  });
});

describe("copyFolderAdvice", () => {
  it("knows a network folder in either slash style", () => {
    expect(isNetworkPath("\\\\nas\\backups")).toBe(true);
    expect(isNetworkPath(" //nas/backups")).toBe(true);
    expect(isNetworkPath("Z:\\backups")).toBe(false);
  });

  it("offers a drive letter for a network folder only", () => {
    expect(copyFolderAdvice("\\\\nas\\backups")).toBe(copy.useDriveLetter);
    expect(copyFolderAdvice("C:\\ProgramData\\Modulus")).toBe(copy.chooseOutside);
  });
});
