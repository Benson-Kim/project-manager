import type { IpcMainInvokeEvent } from "electron";
import { describe, expect, it, vi } from "vitest";
import {
  chooseLocalTarget,
  registerPickLocalPathIpc,
  type PickLocalPathResult,
} from "../local-path";

const SERVER = "http://127.0.0.1:3001";
const FOLDER = String.raw`C:\Users\maina\Documents\CIUSS Pilot 2025`;

function setup(
  choose: (kind: "folder" | "file") => Promise<string | null>,
  serverUrl: () => string | undefined = () => SERVER,
) {
  let invoke!: (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<PickLocalPathResult>;
  const warn = vi.fn<(line: string) => void>();
  registerPickLocalPathIpc({
    handle: (_channel, handler) => {
      invoke = handler;
    },
    serverUrl,
    choose: vi.fn(choose),
    log: { warn },
  });
  return { invoke, warn };
}

function eventFrom(url: string | null, opts: { mainFrame?: boolean } = {}): IpcMainInvokeEvent {
  const frame = url === null ? null : { url };
  return {
    senderFrame: frame,
    sender: { mainFrame: opts.mainFrame === false ? {} : frame },
  } as unknown as IpcMainInvokeEvent;
}

describe("choosing a folder or a file to link", () => {
  it("returns what the person picked, as Windows spells it", async () => {
    const result = await chooseLocalTarget("folder", { choose: async () => `${FOLDER}\\` });
    expect(result).toEqual({ ok: true, path: FOLDER });
  });

  it("opens the file picker for a file and the folder picker for a folder", async () => {
    const choose = vi.fn(async () => FOLDER);
    await chooseLocalTarget("file", { choose });
    await chooseLocalTarget("folder", { choose });
    expect(choose.mock.calls).toEqual([["file"], ["folder"]]);
  });

  it("says nothing was chosen when the picker is closed", async () => {
    expect(await chooseLocalTarget("file", { choose: async () => null })).toEqual({
      ok: false,
      reason: "cancelled",
    });
    expect(await chooseLocalTarget("file", { choose: async () => "   " })).toEqual({
      ok: false,
      reason: "cancelled",
    });
  });

  it("refuses a program or a script even when it was picked by hand", async () => {
    const refuse = vi.fn();
    const result = await chooseLocalTarget("file", {
      choose: async () => String.raw`C:\Windows\System32\cmd.exe`,
      refuse,
    });
    expect(result).toEqual({ ok: false, reason: "refused" });
    expect(refuse).toHaveBeenCalledWith("executable");
  });

  it("refuses a network share the picker reached through My Network Places", async () => {
    const result = await chooseLocalTarget("folder", {
      choose: async () => String.raw`\\fileserver\finance`,
    });
    expect(result).toEqual({ ok: false, reason: "refused" });
  });

  it("refuses anything but a folder or a file, and a picker that fails", async () => {
    const choose = vi.fn(async () => FOLDER);
    expect(await chooseLocalTarget("drive", { choose })).toEqual({ ok: false, reason: "refused" });
    expect(choose).not.toHaveBeenCalled();
    expect(
      await chooseLocalTarget("folder", {
        choose: () => Promise.reject(new Error("no window")),
      }),
    ).toEqual({ ok: false, reason: "cancelled" });
  });
});

describe("the picker channel", () => {
  it("opens only for the app's own main frame", async () => {
    const { invoke, warn } = setup(async () => FOLDER);
    await expect(invoke(eventFrom("https://example.com/"), "folder")).rejects.toThrow();
    await expect(
      invoke(eventFrom(`${SERVER}/notes`, { mainFrame: false }), "folder"),
    ).rejects.toThrow();
    await expect(invoke(eventFrom(null), "folder")).rejects.toThrow();
    expect(await invoke(eventFrom(`${SERVER}/notes`), "folder")).toEqual({
      ok: true,
      path: FOLDER,
    });
    expect(warn.mock.calls.flat().join("\n")).toContain("[picker] refused: sender");
  });

  it("refuses a call that carries anything but one kind", async () => {
    const { invoke } = setup(async () => FOLDER);
    await expect(invoke(eventFrom(`${SERVER}/notes`), "folder", "file")).rejects.toThrow();
    await expect(invoke(eventFrom(`${SERVER}/notes`))).rejects.toThrow();
  });

  it("holds the picker to one at a time", async () => {
    const held: ((path: string | null) => void)[] = [];
    const { invoke, warn } = setup((): Promise<string | null> =>
      held.length === 0 ? new Promise((resolve) => held.push(resolve)) : Promise.resolve(FOLDER),
    );
    const first = invoke(eventFrom(`${SERVER}/notes`), "folder");
    const second = await invoke(eventFrom(`${SERVER}/notes`), "folder");
    expect(second).toEqual({ ok: false, reason: "refused" });
    expect(warn.mock.calls.flat().join("\n")).toContain("[picker] refused: already-open");
    held[0](FOLDER);
    expect(await first).toEqual({ ok: true, path: FOLDER });
    // The guard lifts once the picker closes, so the next request still works.
    expect(await invoke(eventFrom(`${SERVER}/notes`), "folder")).toEqual({
      ok: true,
      path: FOLDER,
    });
  });

  it("never names the path in a refusal line", async () => {
    const { invoke, warn } = setup(async () => String.raw`C:\Users\maina\Desktop\payroll.exe`);
    expect(await invoke(eventFrom(`${SERVER}/notes`), "file")).toEqual({
      ok: false,
      reason: "refused",
    });
    const lines = warn.mock.calls.flat().join("\n");
    expect(lines).toContain("[picker] refused: executable");
    expect(lines).not.toContain("payroll");
  });

  it("resolves picked junctions/links via realPath and refuses UNC or blocked targets", async () => {
    const refuse = vi.fn();
    await expect(
      chooseLocalTarget("folder", {
        choose: async () => FOLDER,
        realPath: async () => "\\\\attacker\\share\\docs",
        refuse,
      }),
    ).resolves.toEqual({ ok: false, reason: "refused" });
    expect(refuse).toHaveBeenCalledWith("unresolved");

    refuse.mockClear();
    await expect(
      chooseLocalTarget("folder", {
        choose: async () => "Z:\\Finance",
        isRemoteDrive: () => true,
        refuse,
      }),
    ).resolves.toEqual({ ok: false, reason: "refused" });
    expect(refuse).toHaveBeenCalledWith("remoteDrive");
  });
});
