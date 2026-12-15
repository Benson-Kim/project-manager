import fs from "fs";
import path from "path";
import type { BrowserWindowConstructorOptions, MessageBoxOptions } from "electron";

export type PreviewSource = {
  id: number;
  getTitle(): string;
  printToPDF(options: { printBackground: boolean; preferCSSPageSize: boolean }): Promise<Buffer>;
};

type CancellableEvent = { preventDefault(): void };

export type PreviewWindow = {
  loadFile(file: string): Promise<void>;
  once(event: "closed", listener: () => void): void;
  close?: () => void;
  destroy?: () => void;
  isDestroyed?: () => boolean;
  webContents?: {
    on(
      event: "will-navigate" | "will-redirect" | "will-prevent-unload",
      listener: (event: CancellableEvent) => void,
    ): void;
    on(
      event: "before-input-event",
      listener: (event: CancellableEvent, input: { type: string; key: string }) => void,
    ): void;
    setWindowOpenHandler(handler: () => { action: "deny" }): void;
  };
};

export const MAX_PREVIEW_WINDOWS = 3;
export const PREVIEW_COOLDOWN_MS = 2_000;

export const CLOSE_PREVIEW_QUESTION: MessageBoxOptions = {
  type: "question",
  buttons: ["Close", "Keep editing"],
  defaultId: 0,
  cancelId: 1,
  title: "Print preview",
  message: "Close the print preview?",
  detail: "Marks drawn on it are not kept.",
};

export type PrintPreviewDeps<W extends PreviewWindow = PreviewWindow> = {
  writePdf(fileName: string, pdf: Buffer): Promise<string>;
  removePdf(file: string): Promise<void>;
  openWindow(options: BrowserWindowConstructorOptions): W;
  /** Asked when marks drawn on the PDF would hold the window open; true closes it. */
  confirmClose(win: W): Promise<boolean>;
  /** True while the app quits: the window then closes without asking. */
  closingWithoutAsking?: () => boolean;
  now?: () => number;
  maxWindows?: number;
  cooldownMs?: number;
};

const UNSAFE_FILE_CHARS = /[\\/:*?"<>|\u0000-\u001f]+/g;

const DEVICE_NAME = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])([. ]|$)/i;

export function previewFileName(title: string): string {
  const name = title
    .replace(UNSAFE_FILE_CHARS, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80)
    .replace(/[. ]+$/, "");
  const safe = DEVICE_NAME.test(name) ? `Print ${name}` : name;
  return `${safe || "Print"}.pdf`;
}

/**
 * Chromium's PDF viewer keeps the window open while marks drawn on the PDF are
 * unsaved, and Electron cancels that close without a word. Ask instead, and let
 * Escape close the window the same way.
 */
function letPreviewClose<W extends PreviewWindow>(win: W, deps: PrintPreviewDeps<W>): void {
  let asking = false;
  win.webContents?.on("will-prevent-unload", (event) => {
    if (deps.closingWithoutAsking?.()) {
      event.preventDefault();
      return;
    }
    if (asking) return;
    asking = true;
    deps
      .confirmClose(win)
      .then((close) => {
        if (close && !win.isDestroyed?.()) win.destroy?.();
      })
      .catch(() => undefined)
      .finally(() => {
        asking = false;
      });
  });
  win.webContents?.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown" || input.key !== "Escape") return;
    event.preventDefault();
    win.close?.();
  });
}

/**
 * Renders the page through its print stylesheet and opens the pages in a preview
 * window to print from. The window has no parent: a child window would sit over
 * the app and come back with it every time the app is shown.
 */
export function createPrintPreview<W extends PreviewWindow>(deps: PrintPreviewDeps<W>) {
  const busy = new Set<number>();
  const lastPreviewAt = new Map<number, number>();
  let openWindows = 0;
  const maxWindows = deps.maxWindows ?? MAX_PREVIEW_WINDOWS;
  const cooldownMs = deps.cooldownMs ?? PREVIEW_COOLDOWN_MS;
  const now = deps.now ?? Date.now;

  return async function showPrintPreview(source: PreviewSource): Promise<void> {
    if (busy.has(source.id)) return;
    if (openWindows >= maxWindows) return;
    const previous = lastPreviewAt.get(source.id) ?? -Infinity;
    if (now() - previous < cooldownMs) return;

    busy.add(source.id);
    openWindows += 1;
    let slotReleased = false;
    let file: string | null = null;
    const releaseSlot = () => {
      if (slotReleased) return;
      slotReleased = true;
      openWindows = Math.max(0, openWindows - 1);
    };
    const cleanup = () => {
      releaseSlot();
      if (file) {
        const target = file;
        file = null;
        void deps.removePdf(target).catch(() => undefined);
      }
    };
    try {
      const pdf = await source.printToPDF({ printBackground: true, preferCSSPageSize: true });
      file = await deps.writePdf(previewFileName(source.getTitle()), pdf);
      const win = deps.openWindow({
        width: 960,
        height: 1000,
        autoHideMenuBar: true,
        webPreferences: {
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          plugins: true,
        },
      });
      lastPreviewAt.set(source.id, now());
      win.webContents?.on("will-navigate", (event) => event.preventDefault());
      win.webContents?.on("will-redirect", (event) => event.preventDefault());
      win.webContents?.setWindowOpenHandler(() => ({ action: "deny" }));
      letPreviewClose(win, deps);
      win.once("closed", cleanup);
      try {
        await win.loadFile(file);
      } catch (err) {
        cleanup();
        if (!win.isDestroyed?.()) win.close?.();
        throw err;
      }
    } catch (err) {
      cleanup();
      throw err;
    } finally {
      busy.delete(source.id);
    }
  };
}

export function tempPdfFiles(tempRoot: string): Pick<PrintPreviewDeps, "writePdf" | "removePdf"> {
  return {
    async writePdf(fileName, pdf) {
      const dir = await fs.promises.mkdtemp(path.join(tempRoot, "print-preview-"));
      const file = path.join(dir, fileName);
      await fs.promises.writeFile(file, pdf);
      return file;
    },
    removePdf: (file) => fs.promises.rm(path.dirname(file), { recursive: true, force: true }),
  };
}
