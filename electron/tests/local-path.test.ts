import { readFileSync } from "node:fs";
import type { IpcMainInvokeEvent } from "electron";
import { describe, expect, it, vi } from "vitest";
import { OPEN_LOCAL_PATH_CHANNEL } from "../ipc-channels";
import {
  openLocalTarget,
  registerLocalPathIpc,
  type LocalTargetKind,
  type OpenLocalPathResult,
} from "../local-path";

const FOLDER = String.raw`C:\Users\maina\Documents\CIUSS Pilot 2025`;

function deps(kindOf: (target: string) => LocalTargetKind | null = () => "folder") {
  return {
    kindOf: vi.fn(kindOf),
    openPath: vi.fn<(target: string) => Promise<string>>(async () => ""),
  };
}

function setup(serverUrl: () => string | undefined = () => "http://127.0.0.1:3001") {
  let invoke!: (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<OpenLocalPathResult>;
  const d = deps();
  registerLocalPathIpc({
    handle(channel, handler) {
      expect(channel).toBe(OPEN_LOCAL_PATH_CHANNEL);
      invoke = handler;
    },
    serverUrl,
    ...d,
  });
  return { invoke, ...d };
}

function event(url: string, mainFrame = true): IpcMainInvokeEvent {
  const frame = { url };
  return {
    senderFrame: frame,
    sender: { mainFrame: mainFrame ? frame : {} },
  } as unknown as IpcMainInvokeEvent;
}

describe("opening a folder link", () => {
  it("opens an existing folder, normalised, and nothing else", async () => {
    const d = deps();
    await expect(
      openLocalTarget("  C:/Users/maina/Documents/CIUSS Pilot 2025/ ", d),
    ).resolves.toEqual({ ok: true });
    expect(d.openPath).toHaveBeenCalledWith(`${FOLDER}\\`);
  });

  // What the user asked for: a link to a file opens the file, not a path to copy.
  it("opens a file as it stands, with no trailing separator", async () => {
    const file = String.raw`C:\Users\maina\Documents\Plan.pdf`;
    const d = deps(() => "file");
    await expect(openLocalTarget(file, d)).resolves.toEqual({ ok: true });
    expect(d.openPath).toHaveBeenCalledWith(file);
  });

  it("says not found when nothing is there, or the path cannot be read", async () => {
    for (const kindOf of [
      () => null,
      () => {
        throw new Error("EACCES");
      },
    ]) {
      const d = deps(kindOf as () => LocalTargetKind | null);
      await expect(openLocalTarget(FOLDER, d)).resolves.toEqual({ ok: false, reason: "notFound" });
      expect(d.openPath).not.toHaveBeenCalled();
    }
  });

  it("refuses executables, UNC shares, traversal, URLs and non-strings before touching the disk", async () => {
    for (const input of [
      String.raw`C:\Tools\setup.exe`,
      String.raw`C:\Tools\run.exe. `,
      String.raw`C:\Tools\app.lnk`,
      String.raw`\\attacker\share`,
      String.raw`C:\Users\..\Windows\System32`,
      String.raw`C:\a\b.txt:hidden`,
      "file:///C:/Users",
      "javascript:alert(1)",
      "https://example.com",
      42,
      null,
      [FOLDER],
      { path: FOLDER },
    ]) {
      const d = deps();
      await expect(openLocalTarget(input, d)).resolves.toEqual({ ok: false, reason: "refused" });
      expect(d.kindOf).not.toHaveBeenCalled();
      expect(d.openPath).not.toHaveBeenCalled();
    }
  });

  it("reports a refusal when Windows will not open the folder", async () => {
    const d = deps();
    d.openPath.mockResolvedValueOnce("Access is denied.");
    await expect(openLocalTarget(FOLDER, d)).resolves.toEqual({ ok: false, reason: "refused" });
  });

  it("reports a refusal when the shell call itself fails", async () => {
    const d = deps();
    d.openPath.mockRejectedValueOnce(new Error("shell unavailable"));
    await expect(openLocalTarget(FOLDER, d)).resolves.toEqual({ ok: false, reason: "refused" });
  });
});

describe("folder link IPC", () => {
  it("serves the app's own main frame with exactly one argument", async () => {
    const s = setup();
    await expect(s.invoke(event("http://127.0.0.1:3001/notes/1"), FOLDER)).resolves.toEqual({
      ok: true,
    });
    expect(s.openPath).toHaveBeenCalledWith(`${FOLDER}\\`);
  });

  it("always hands the shell a trailing separator, once", async () => {
    for (const [input, opened] of [
      [FOLDER, `${FOLDER}\\`],
      ["C:\\", "C:\\"],
    ]) {
      const d = deps();
      await openLocalTarget(input, d);
      expect(d.openPath).toHaveBeenCalledWith(opened);
    }
  });

  it("rejects other origins, sub-frames, a missing server and extra arguments", async () => {
    const s = setup();
    await expect(s.invoke(event("https://evil.example/"), FOLDER)).rejects.toThrow();
    await expect(s.invoke(event("http://127.0.0.1:3001/", false), FOLDER)).rejects.toThrow();
    await expect(s.invoke(event("http://127.0.0.1:3001/"))).rejects.toThrow();
    await expect(s.invoke(event("http://127.0.0.1:3001/"), FOLDER, "x")).rejects.toThrow();
    await expect(
      setup(() => undefined).invoke(event("http://127.0.0.1:3001/"), FOLDER),
    ).rejects.toThrow();
    expect(s.openPath).not.toHaveBeenCalled();
  });
});

describe("a folder that resolves to somewhere else", () => {
  const refused: OpenLocalPathResult = { ok: false, reason: "refused" };

  function resolving(resolved: string | (() => Promise<string>)) {
    const d = deps();
    const refuse = vi.fn<(reason: string) => void>();
    const realPath = vi.fn(typeof resolved === "string" ? async () => resolved : resolved);
    return { ...d, realPath, refuse };
  }

  it("opens the resolved local folder, not the path that was typed", async () => {
    const d = resolving(String.raw`D:\Real\Share`);
    await expect(openLocalTarget(FOLDER, d)).resolves.toEqual({ ok: true });
    expect(d.openPath).toHaveBeenCalledWith("D:\\Real\\Share\\");
  });

  it("refuses a mapped drive or link that lands on a network share", async () => {
    for (const unc of ["\\\\server\\share\\docs", "\\\\?\\UNC\\server\\share\\docs"]) {
      const d = resolving(unc);
      await expect(openLocalTarget(FOLDER, d)).resolves.toEqual(refused);
      expect(d.openPath).not.toHaveBeenCalled();
    }
  });

  it("accepts the extended prefix on a local drive", async () => {
    const d = resolving("\\\\?\\C:\\Users\\maina\\Documents");
    await expect(openLocalTarget(FOLDER, d)).resolves.toEqual({ ok: true });
    expect(d.openPath).toHaveBeenCalledWith("C:\\Users\\maina\\Documents\\");
  });

  it("checks the resolved path again, so a link to a folder named like a program is refused", async () => {
    const d = resolving(String.raw`C:\Tools\setup.exe`);
    await expect(openLocalTarget(FOLDER, d)).resolves.toEqual(refused);
    expect(d.openPath).not.toHaveBeenCalled();
    expect(d.refuse).toHaveBeenCalledOnce();
  });

  it("refuses when the path cannot be resolved in time or at all", async () => {
    for (const make of [
      () => Promise.reject(new Error("EPERM")),
      () => Promise.resolve(""),
      () => new Promise<string>(() => {}),
    ]) {
      vi.useFakeTimers();
      const d = resolving(make);
      const result = openLocalTarget(FOLDER, d);
      await vi.advanceTimersByTimeAsync(5_000);
      await expect(result).resolves.toEqual(refused);
      expect(d.openPath).not.toHaveBeenCalled();
      vi.useRealTimers();
    }
  });

  it("is wired to the real file system in the app", () => {
    const main = readFileSync("electron/main.ts", "utf8");
    expect(main).toMatch(/realPath:\s*boundedRealPath/);
    expect(main).toMatch(/fs\.promises\.realpath[\s\S]*?\.native\s*\?\?\s*fs\.promises\.realpath/);
  });

  it("checks drive type, UNC reparse chains, and realPath BEFORE calling kindOf/stat, and re-verifies via lstatKind", async () => {
    const order: string[] = [];
    const openPath = vi.fn<(target: string) => Promise<string>>(async () => "");
    const kindOf = vi.fn(() => {
      order.push("kindOf");
      return "folder" as const;
    });
    const realPath = vi.fn(async (p: string) => {
      order.push("realPath");
      return p;
    });
    const isRemoteDrive = vi.fn(async () => {
      order.push("isRemoteDrive");
      return false;
    });
    const hasRemoteReparseTarget = vi.fn(() => {
      order.push("hasRemoteReparseTarget");
      return false;
    });
    const lstatKind = vi.fn(() => {
      order.push("lstatKind");
      return "folder" as const;
    });

    await expect(
      openLocalTarget(FOLDER, {
        isRemoteDrive,
        hasRemoteReparseTarget,
        realPath,
        kindOf,
        lstatKind,
        openPath,
      }),
    ).resolves.toEqual({ ok: true });
    expect(order.indexOf("isRemoteDrive")).toBeLessThan(order.indexOf("realPath"));
    expect(order.indexOf("realPath")).toBeLessThan(order.indexOf("kindOf"));
    expect(order.indexOf("kindOf")).toBeLessThan(order.indexOf("lstatKind"));

    // Remote drive or UNC reparse refuses BEFORE realPath or kindOf ever touches the path
    const blockedKind = vi.fn(() => "folder" as const);
    const blockedReal = vi.fn(async () => FOLDER);
    await expect(
      openLocalTarget("Z:\\Finance\\Docs", {
        isRemoteDrive: () => true,
        realPath: blockedReal,
        kindOf: blockedKind,
        openPath,
      }),
    ).resolves.toEqual(refused);
    expect(blockedReal).not.toHaveBeenCalled();
    expect(blockedKind).not.toHaveBeenCalled();

    // TOCTOU mismatch between kindOf and lstatKind refuses before shell.openPath
    openPath.mockClear();
    await expect(
      openLocalTarget(FOLDER, {
        kindOf: () => "folder",
        lstatKind: () => null,
        openPath,
      }),
    ).resolves.toEqual(refused);
    expect(openPath).not.toHaveBeenCalled();
  });
});
