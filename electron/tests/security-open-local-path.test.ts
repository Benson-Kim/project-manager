import fs from "fs";
import path from "path";
import type { IpcMainInvokeEvent } from "electron";
import { describe, expect, it, vi } from "vitest";
import { localPathProblem } from "../../src/lib/rich-text/links";
import { openLocalTarget, registerLocalPathIpc, type OpenLocalPathResult } from "../local-path";
import { previewFileName } from "../print-preview";

const SERVER = "http://127.0.0.1:3001";
const FOLDER = String.raw`C:\Users\maina\Documents\CIUSS Pilot 2025`;

const electronDir = path.join(__dirname, "..");
const source = (file: string) => fs.readFileSync(path.join(electronDir, file), "utf8");
const productionFiles = () =>
  fs
    .readdirSync(electronDir, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".ts") && !f.startsWith("tests") && !f.includes(`tests${path.sep}`));

function setup(serverUrl: () => string | undefined = () => SERVER) {
  let invoke!: (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<OpenLocalPathResult>;
  const kindOf = vi.fn((): "folder" | "file" | null => "folder");
  const openPath = vi.fn<(folder: string) => Promise<string>>(async () => "");
  registerLocalPathIpc({
    handle: (_channel, handler) => {
      invoke = handler;
    },
    serverUrl,
    kindOf,
    openPath,
  });
  return { invoke, kindOf, openPath };
}

function eventFrom(url: string | null, opts: { mainFrame?: boolean } = {}): IpcMainInvokeEvent {
  const frame = url === null ? null : { url };
  return {
    senderFrame: frame,
    sender: { mainFrame: opts.mainFrame === false ? {} : frame },
  } as unknown as IpcMainInvokeEvent;
}

describe("the sender gate of the folder-open IPC", () => {
  const hostile = [
    "http://127.0.0.1:3001.evil.example/",
    "http://127.0.0.1:3001@evil.example/",
    "http://evil.example/http://127.0.0.1:3001/",
    "http://127.0.0.1:30011/",
    "http://127.0.0.1:3002/",
    "http://localhost:3001/",
    "https://127.0.0.1:3001/",
    "about:blank",
    "file:///C:/Users/maina/index.html",
    "data:text/html,<p>x</p>",
    "javascript:alert(1)",
    "not a url",
    "",
  ];

  it("refuses every origin that is not the loopback server, however it is spelled", async () => {
    for (const url of hostile) {
      const s = setup();
      await expect(s.invoke(eventFrom(url), FOLDER)).rejects.toThrow();
      expect(s.kindOf).not.toHaveBeenCalled();
      expect(s.openPath).not.toHaveBeenCalled();
    }
  });

  it("refuses a call whose sender frame is gone", async () => {
    const s = setup();
    await expect(s.invoke(eventFrom(null), FOLDER)).rejects.toThrow();
    expect(s.openPath).not.toHaveBeenCalled();
  });

  it("refuses a sub-frame of the app's own origin", async () => {
    const s = setup();
    await expect(
      s.invoke(eventFrom(`${SERVER}/x`, { mainFrame: false }), FOLDER),
    ).rejects.toThrow();
    expect(s.openPath).not.toHaveBeenCalled();
  });

  it("refuses while the server is down or restarting on another port", async () => {
    const down = setup(() => undefined);
    await expect(down.invoke(eventFrom(`${SERVER}/x`), FOLDER)).rejects.toThrow();
    const moved = setup(() => "http://127.0.0.1:4111");
    await expect(moved.invoke(eventFrom(`${SERVER}/x`), FOLDER)).rejects.toThrow();
    expect(down.openPath).not.toHaveBeenCalled();
    expect(moved.openPath).not.toHaveBeenCalled();
  });

  it("refuses anything but exactly one argument", async () => {
    for (const args of [[], [FOLDER, FOLDER], [FOLDER, { extra: true }]]) {
      const s = setup();
      await expect(s.invoke(eventFrom(`${SERVER}/x`), ...args)).rejects.toThrow();
      expect(s.openPath).not.toHaveBeenCalled();
    }
  });

  it("bounds how many folders one burst may open", async () => {
    const s = setup();
    const results = await Promise.all(
      Array.from({ length: 50 }, () => s.invoke(eventFrom(`${SERVER}/x`), FOLDER)),
    );
    expect(results.length).toBe(50);
    expect(s.openPath.mock.calls.length).toBeLessThanOrEqual(3);
  });
});

describe("what reaches the shell", () => {
  const refused = [
    String.raw`\\attacker\share\folder`,
    String.raw`\\?\C:\Users\maina`,
    String.raw`\\?\UNC\attacker\share`,
    String.raw`\\.\C:\Users`,
    String.raw`//attacker/share`,
    "C:",
    String.raw`C:folder`,
    String.raw`C:\Users\maina\..\..\Windows`,
    String.raw`C:\Users\maina\.\x`,
    "C:/Users/maina/../../Windows",
    String.raw`C:\Users\maina\file.txt:stream`,
    String.raw`C:\Users\maina\x*`,
    String.raw`C:\Users\maina\x?`,
    String.raw`C:\Users\maina\x|y`,
    String.raw`C:\Users\maina\Folder.{ED7BA470-8E54-465E-825C-99712043E01C}`,
    String.raw`C:\{20D04FE0-3AEA-1069-A2D8-08002B30309D}`,
    "C:\\Users\\maina\\x\u0000.txt",
    "C:\\Users\\maina\\x\t\\y",
    "C:\\Users\\maina\\x\r\\y",
    "C:\\Users\\maina\\x\n\\y",
    String.raw`C:\Tools\run.exe`,
    String.raw`C:\Tools\run.exe. .`,
    String.raw`C:\Tools\RUN.EXE`,
    String.raw`C:\Tools\a.lnk`,
    String.raw`C:\Tools\a.ps1`,
    String.raw`C:\Tools\a.hta`,
    String.raw`C:\Tools\a.msi`,
    "C:\\" + "a".repeat(300),
    "file:///C:/Users",
    "https://example.com/",
    "mailto:a@b.example",
    "javascript:alert(1)",
    "",
    "   ",
  ];

  it("refuses every shape that could reach another host or a program before touching the disk", async () => {
    for (const input of refused) {
      const kindOf = vi.fn((): "folder" | "file" | null => "folder");
      const openPath = vi.fn(async () => "");
      await expect(openLocalTarget(input, { kindOf, openPath })).resolves.toEqual({
        ok: false,
        reason: "refused",
      });
      expect(kindOf).not.toHaveBeenCalled();
      expect(openPath).not.toHaveBeenCalled();
    }
  });

  it("refuses payloads that are not a plain string", async () => {
    for (const input of [
      undefined,
      null,
      0,
      true,
      [FOLDER],
      { toString: () => FOLDER },
      Symbol.iterator,
    ]) {
      const kindOf = vi.fn((): "folder" | "file" | null => "folder");
      const openPath = vi.fn(async () => "");
      await expect(openLocalTarget(input, { kindOf, openPath })).resolves.toEqual({
        ok: false,
        reason: "refused",
      });
      expect(kindOf).not.toHaveBeenCalled();
    }
  });

  it("hands the shell a local, normalised folder with exactly one trailing separator", async () => {
    const accepted = [
      FOLDER,
      `${FOLDER}\\`,
      `${FOLDER}\\\\`,
      " C:/Users/maina/Documents/CIUSS Pilot 2025/ ",
      String.raw`C:\\Users\\maina`,
      String.raw`C://host/share`,
      "C:\\",
      "c:/",
    ];
    for (const input of accepted) {
      const kindOf = vi.fn<(target: string) => "folder" | "file" | null>(() => "folder");
      const openPath = vi.fn<(folder: string) => Promise<string>>(async () => "");
      await expect(openLocalTarget(input, { kindOf, openPath })).resolves.toEqual({
        ok: true,
      });
      const opened = openPath.mock.calls[0]![0];
      expect(opened).toMatch(/^[A-Za-z]:\\/);
      expect(opened.startsWith("\\\\")).toBe(false);
      expect(opened).not.toMatch(/\\\\/);
      expect(opened.endsWith("\\")).toBe(true);
      expect(opened.split("\\").filter((s) => s === ".." || s === ".")).toEqual([]);
      expect(kindOf.mock.calls[0]![0]).toMatch(/^[A-Za-z]:\\(?!\\)/);
    }
  });

  it("opens a file as itself, and a folder with a separator so a program beside it never runs", async () => {
    const openPath = vi.fn(async () => "");
    await expect(
      openLocalTarget(String.raw`C:\Tools\report.docx`, { kindOf: () => "file", openPath }),
    ).resolves.toEqual({ ok: true });
    expect(openPath).toHaveBeenCalledWith(String.raw`C:\Tools\report.docx`);
    const folderOnly = vi.fn(async () => "");
    await openLocalTarget(String.raw`C:\Tools\setup`, {
      kindOf: () => "folder",
      openPath: folderOnly,
    });
    expect(folderOnly).toHaveBeenCalledWith("C:\\Tools\\setup\\");
  });

  it("says not found when nothing is at the path", async () => {
    const openPath = vi.fn(async () => "");
    await expect(
      openLocalTarget(String.raw`C:\Tools\setup`, { kindOf: () => null, openPath }),
    ).resolves.toEqual({ ok: false, reason: "notFound" });
    expect(openPath).not.toHaveBeenCalled();
  });

  it("still refuses a program, a script or a macro document before anything is touched", async () => {
    for (const input of [
      String.raw`C:\Tools\setup.exe`,
      String.raw`C:\Tools\run.ps1`,
      String.raw`C:\a\macro.docm`,
    ]) {
      const openPath = vi.fn(async () => "");
      const kindOf = vi.fn((): "folder" | "file" | null => "file");
      await expect(openLocalTarget(input, { kindOf, openPath })).resolves.toEqual({
        ok: false,
        reason: "refused",
      });
      expect(kindOf).not.toHaveBeenCalled();
      expect(openPath).not.toHaveBeenCalled();
    }
  });

  it("accepts nothing that normalises to a network path, a relative path or a parent step (exhaustive over short strings)", () => {
    const tokens = ["C:", "\\", "/", ".", "..", " ", "a", "\\\\", "a.exe"];
    let accepted = 0;
    const walk = (prefix: string, depth: number) => {
      if (prefix !== "" && localPathProblem(prefix) === null) {
        accepted++;
        const normalised = path.win32.normalize(prefix.trim());
        expect(localPathProblem(normalised)).toBeNull();
        expect(normalised.startsWith("\\\\")).toBe(false);
        expect(normalised).toMatch(/^[A-Za-z]:\\/);
        expect(normalised.split("\\").some((s) => s === "..")).toBe(false);
      }
      if (depth === 0) return;
      for (const token of tokens) walk(prefix + token, depth - 1);
    };
    walk("", 6);
    expect(accepted).toBeGreaterThan(100);
  });

  it("the main-process rule is the renderer's function, not a second copy", () => {
    const main = source("local-path.ts");
    expect(
      /import\s*\{[^}]*localPathProblem[^}]*\}\s*from\s*"\.\.\/src\/lib\/rich-text\/links"/.test(
        main,
      ),
    ).toBe(true);
    expect(/BLOCKED_LOCAL_EXTENSIONS|DRIVE_PATH|UNSAFE_IN_PATH/.test(main)).toBe(false);
  });
});

describe("structure of the desktop shell (source guardrails)", () => {
  it("does not stat the folder on the main thread", () => {
    expect(/kindOf:[^\n]*statSync/.test(source("main.ts"))).toBe(false);
  });

  it("every web preference block is sandboxed, isolated and without node", () => {
    for (const file of productionFiles()) {
      const text = fs.readFileSync(path.join(electronDir, file), "utf8");
      for (const block of text.match(/webPreferences:\s*\{[^}]*\}/g) ?? []) {
        expect(/sandbox:\s*true/.test(block), `${file}: sandbox`).toBe(true);
        expect(/contextIsolation:\s*true/.test(block), `${file}: contextIsolation`).toBe(true);
        expect(/nodeIntegration:\s*false/.test(block), `${file}: nodeIntegration`).toBe(true);
      }
      const unsafe =
        /webSecurity:\s*false|allowRunningInsecureContent|webviewTag:\s*true|nodeIntegrationInSubFrames|enableRemoteModule|contextIsolation:\s*false|sandbox:\s*false|nodeIntegration:\s*true|experimentalFeatures/;
      expect(unsafe.test(text), file).toBe(false);
    }
  });

  it("the preload exposes functions only and never the IPC object or an event", () => {
    const preload = source("preload.ts");
    const mentions = preload.match(/ipcRenderer(?!\.(?:invoke|on|removeListener)\()/g) ?? [];
    expect(mentions.length).toBe(1);
    expect(/const handler = \(\) => listener\(\)/.test(preload)).toBe(true);
    const exposed = preload.slice(preload.indexOf("exposeInMainWorld"));
    expect(/ipcRenderer\s*[,}:]/.test(exposed)).toBe(false);
  });

  it("only known channels are handled, each by `handle`, never `on`", () => {
    const handled = new Set<string>();
    for (const file of productionFiles()) {
      const text = fs.readFileSync(path.join(electronDir, file), "utf8");
      expect(/ipcMain\.(on|once)\(/.test(text), file).toBe(false);
      for (const m of text.matchAll(/ipcMain\.handle\(\s*([A-Za-z_.]+)/g))
        handled.add(`${file}:${m[1]}`);
      for (const m of text.matchAll(/deps\.handle\(\s*([A-Za-z_.]+)/g))
        handled.add(`${file}:${m[1]}`);
    }
    expect([...handled].sort()).toEqual(
      [
        "admin-recovery.ts:ADMIN_RECOVERY_CHANNEL",
        "database-ipc.ts:DATABASE_READY_CHANNEL",
        "local-path.ts:OPEN_LOCAL_PATH_CHANNEL",
        "local-path.ts:PICK_LOCAL_PATH_CHANNEL",
        "main.ts:PRINT_PREVIEW_CHANNEL",
        "main.ts:channel",
        `${path.join("licence", "app-ipc.ts")}:channel`,
        `${path.join("licence", "ipc.ts")}:LICENCE_CHANNELS.state`,
        `${path.join("licence", "ipc.ts")}:channel`,
      ].sort(),
    );
  });

  it("opens only http, https and mailto outside the app, from one place", () => {
    const main = source("main.ts");
    expect(main.match(/shell\.openExternal\(/g)?.length).toBe(1);
    expect(main.includes(String.raw`/^https?:\/\//i`)).toBe(true);
    expect(main.includes("/^mailto:/i")).toBe(true);
  });

  it("keeps navigations and redirects of the main window on the app's own origin", () => {
    const main = source("main.ts");
    expect(/contents\.on\("will-navigate"/.test(main)).toBe(true);
    expect(/contents\.on\("will-redirect"/.test(main)).toBe(true);
  });

  it("the print preview gate is the same as the other two (main frame, exact origin)", () => {
    const main = source("main.ts");
    const block = main.slice(main.indexOf("ipcMain.handle(PRINT_PREVIEW_CHANNEL"));
    expect(/mainFrame/.test(block.slice(0, 600))).toBe(true);
  });

  it("names a preview file so Windows cannot read it as a device", () => {
    for (const title of ["CON", "nul", "Com1", "LPT9", "aux.", "PRN "]) {
      expect(previewFileName(title)).not.toMatch(/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i);
    }
  });
});
