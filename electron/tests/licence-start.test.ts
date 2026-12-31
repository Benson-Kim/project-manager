import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startLicence } from "../licence/start";
import { SealedStateFile } from "../licence/state-file";

const { machineHashFor } = vi.hoisted(() => ({ machineHashFor: vi.fn(async () => null) }));
vi.mock("../licence/machine-id", () => ({ machineHashFor }));
vi.mock("electron", () => ({ app: {}, BrowserWindow: {}, powerMonitor: {}, safeStorage: {} }));
// A database without the mark of earlier use.
vi.mock("../db", () => {
  const request = { execute: async () => ({ recordset: [{ Kept: false }] }) };
  return { connect: async () => ({ request: () => request, close: async () => undefined }) };
});

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

describe("starting an enforcing build", () => {
  it("asks for this PC's id with the licence file at hand", async () => {
    const dir = mkdtempSync(join(tmpdir(), "licence-start-"));
    dirs.push(dir);
    writeFileSync(join(dir, "package.json"), JSON.stringify({ licensing: "enforce" }));
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const setup = await startLicence({
      target: {} as Parameters<typeof startLicence>[0]["target"],
      userData: dir,
      appPath: dir,
      log: log as unknown as Parameters<typeof startLicence>[0]["log"],
    });
    expect(setup.manager).toBeNull();
    expect(setup.problem).toBe("noMachine");
    expect(machineHashFor).toHaveBeenCalledWith(expect.any(SealedStateFile));
  });
});
