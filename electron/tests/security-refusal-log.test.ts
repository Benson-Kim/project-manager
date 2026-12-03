import { readFileSync } from "fs";
import path from "path";
import type { IpcMainInvokeEvent } from "electron";
import { describe, expect, it, vi } from "vitest";
import { registerDatabaseIpc } from "../database-ipc";
import { registerLocalPathIpc } from "../local-path";

const APP = "http://127.0.0.1:3001";
const SECRET = "C:\\Users\\alice\\Confidential Client\\plans";

function event(url: string): IpcMainInvokeEvent {
  const frame = { url };
  return { senderFrame: frame, sender: { mainFrame: frame } } as unknown as IpcMainInvokeEvent;
}

function folders(openPath = vi.fn().mockResolvedValue("")) {
  type Invoke = (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<unknown>;
  let invoke!: Invoke;
  let clock = 0;
  const warn = vi.fn();
  registerLocalPathIpc({
    handle: (_channel, handler) => (invoke = handler),
    serverUrl: () => APP,
    isDirectory: () => true,
    openPath,
    now: () => clock,
    log: { warn },
  });
  return { invoke, warn, at: (ms: number) => (clock = ms) };
}

const lines = (warn: ReturnType<typeof vi.fn>) => warn.mock.calls.map(([line]) => String(line));

describe("folder-open refusals are logged by reason only", () => {
  it("a page that is not the app's own", async () => {
    const d = folders();
    await expect(d.invoke(event("https://evil.example/x"), SECRET)).rejects.toThrow();
    expect(lines(d.warn)).toEqual(["[folder] refused: sender"]);
  });

  it("a wrong number of arguments", async () => {
    const d = folders();
    await expect(d.invoke(event(APP), SECRET, SECRET)).rejects.toThrow();
    expect(lines(d.warn)).toEqual(["[folder] refused: arguments"]);
  });

  it("a value that is not a path, and a path that would run a program", async () => {
    const d = folders();
    await d.invoke(event(APP), { path: SECRET });
    await d.invoke(event(APP), `${SECRET}\\setup.exe`);
    expect(lines(d.warn)).toEqual(["[folder] refused: invalid", "[folder] refused: executable"]);
  });

  it("a folder Windows would not open", async () => {
    const d = folders(vi.fn().mockResolvedValue(`cannot open ${SECRET}`));
    expect(await d.invoke(event(APP), SECRET)).toEqual({ ok: false, reason: "refused" });
    expect(lines(d.warn)).toEqual(["[folder] refused: open-failed"]);
  });

  it("a burst of opens", async () => {
    const d = folders();
    for (let i = 0; i < 4; i++) await d.invoke(event(APP), SECRET);
    expect(lines(d.warn)).toEqual(["[folder] refused: rate-limit"]);
  });

  it("the same refusal repeated writes one line", async () => {
    const d = folders();
    for (let i = 0; i < 5; i++) {
      d.at(i * 10_000);
      await d.invoke(event(APP), 42);
    }
    expect(lines(d.warn)).toEqual(["[folder] refused: invalid"]);
  });

  it("never puts the path or the user's text in a logged line", async () => {
    const d = folders(vi.fn().mockResolvedValue(`cannot open ${SECRET}`));
    await d.invoke(event(APP), SECRET);
    await d.invoke(event(APP), `${SECRET}\\setup.exe`);
    await d.invoke(event(APP), SECRET.replace("plans", "<b>note text</b>"));
    await expect(d.invoke(event("https://evil.example/"), SECRET)).rejects.toThrow();
    const logged = lines(d.warn).join("\n");
    expect(logged).not.toMatch(/alice|Confidential|plans|setup|note text|C:/);
  });
});

describe("database readiness refusals are logged by reason only", () => {
  function database() {
    let invoke!: (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<boolean>;
    const warn = vi.fn();
    registerDatabaseIpc({
      handle: (_channel, handler) => (invoke = handler),
      serverUrl: () => APP,
      ensureReady: vi.fn().mockResolvedValue(true),
      log: { warn },
    });
    return { invoke, warn };
  }

  it("names the sender and the arguments as separate reasons, never their content", async () => {
    const d = database();
    await expect(d.invoke(event("https://evil.example/"))).rejects.toThrow();
    await expect(d.invoke(event(APP), SECRET)).rejects.toThrow();
    expect(lines(d.warn)).toEqual(["[database] refused: sender", "[database] refused: arguments"]);
  });

  it("logs nothing when the app's own page asks", async () => {
    const d = database();
    expect(await d.invoke(event(`${APP}/login`))).toBe(true);
    expect(d.warn).not.toHaveBeenCalled();
  });
});

describe("main.ts wires the logger into both handlers", () => {
  const source = readFileSync(path.join(__dirname, "..", "main.ts"), "utf8");

  it.each(["registerDatabaseIpc", "registerLocalPathIpc"])("%s receives the log", (name) => {
    expect(source).toMatch(new RegExp(`${name}\\(\\{[^}]*\\blog,`));
  });
});
