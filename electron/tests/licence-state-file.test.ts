import { randomBytes } from "crypto";
import { mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, describe, expect, it } from "vitest";
import { SealedStateFile, type Sealer } from "../licence/state-file";

const sealer: Sealer = {
  isEncryptionAvailable: () => true,
  encryptString: (plain) => Buffer.from(plain),
  decryptString: (sealed) => sealed.toString(),
};

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

function storedWith(markKey: string): SealedStateFile {
  const dir = mkdtempSync(join(tmpdir(), "licence-state-"));
  dirs.push(dir);
  const path = join(dir, "state.bin");
  const mark = { at: 1, mac: "x" };
  writeFileSync(path, JSON.stringify({ licence: null, checkIn: null, mark, markKey }));
  return new SealedStateFile(path, sealer);
}

describe("sealed licence state file", () => {
  it("keeps a stored 32-byte mark key", () => {
    const key = randomBytes(32).toString("base64url");
    const state = storedWith(key).read();
    expect(state.markKey).toBe(key);
    expect(state.mark).toEqual({ at: 1, mac: "x" });
  });

  it.each([
    ["43 characters that are not base64url", "!".repeat(43)],
    ["31 bytes", randomBytes(31).toString("base64url")],
    ["empty", ""],
  ])("starts again with a new 32-byte key when the stored key is %s", (_, key) => {
    const state = storedWith(key).read();
    expect(Buffer.from(state.markKey, "base64url").length).toBe(32);
    expect(state.markKey).not.toBe(key);
    expect(state.mark).toBeNull();
  });

  it("writes atomically via unique wx temp file and leaves no temp artifacts", () => {
    const dir = mkdtempSync(join(tmpdir(), "licence-state-"));
    dirs.push(dir);
    const file = join(dir, "state.bin");
    const store = new SealedStateFile(file, sealer);
    const key = randomBytes(32).toString("base64url");
    store.write({
      licence: null,
      checkIn: null,
      mark: null,
      usage: null,
      stateMac: null,
      markKey: key,
    });
    expect(store.read().markKey).toBe(key);
    expect(readdirSync(dir)).toEqual(["state.bin"]);
  });

  it("refuses reading or writing when the state path is a symbolic link", () => {
    const dir = mkdtempSync(join(tmpdir(), "licence-state-"));
    dirs.push(dir);
    const target = join(dir, "real.bin");
    const link = join(dir, "state.bin");
    const key = randomBytes(32).toString("base64url");
    writeFileSync(
      target,
      JSON.stringify({ licence: null, checkIn: null, mark: null, markKey: key }),
    );
    let linked = false;
    try {
      symlinkSync(target, link, "file");
      linked = true;
    } catch {
      /* Creating symlinks on Windows may require Developer Mode or SeCreateSymbolicLinkPrivilege */
    }
    if (!linked) return;
    const store = new SealedStateFile(link, sealer);
    expect(store.read().markKey).not.toBe(key);
    expect(() =>
      store.write({
        licence: null,
        checkIn: null,
        mark: null,
        usage: null,
        stateMac: null,
        markKey: key,
      }),
    ).toThrow(/symbolic link/i);
  });
});
