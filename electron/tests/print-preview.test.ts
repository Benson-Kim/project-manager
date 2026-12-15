import type { BrowserWindowConstructorOptions } from "electron";
import { describe, expect, it, vi } from "vitest";
import {
  createPrintPreview,
  previewFileName,
  type PreviewSource,
  type PreviewWindow,
} from "../print-preview";

type Cancellable = { preventDefault(): void };

function harness(answer: boolean | Promise<boolean> = true) {
  let onClosed: (() => void) | undefined;
  const listeners = new Map<
    string,
    (e: Cancellable, input?: { type: string; key: string }) => void
  >();
  let windowOpenHandler: (() => { action: "deny" }) | undefined;
  let destroyed = false;
  const fire = (event: string, input?: { type: string; key: string }) => {
    const preventDefault = vi.fn();
    listeners.get(event)?.({ preventDefault }, input);
    return preventDefault;
  };
  const win = {
    loadFile: vi.fn(async () => undefined),
    once: vi.fn((_event: "closed", listener: () => void) => {
      onClosed = listener;
    }),
    close: vi.fn(() => {
      fire("will-prevent-unload");
    }),
    destroy: vi.fn(() => {
      destroyed = true;
      onClosed?.();
    }),
    isDestroyed: () => destroyed,
    webContents: {
      on: vi.fn(
        (
          event: string,
          listener: (e: Cancellable, input?: { type: string; key: string }) => void,
        ) => {
          listeners.set(event, listener);
        },
      ),
      setWindowOpenHandler: vi.fn((handler: () => { action: "deny" }) => {
        windowOpenHandler = handler;
      }),
    },
  };
  const deps = {
    writePdf: vi.fn(async (fileName: string) => `C:/tmp/print-preview-x/${fileName}`),
    removePdf: vi.fn(async () => undefined),
    openWindow: vi.fn((options: BrowserWindowConstructorOptions) => {
      void options;
      return win;
    }),
    confirmClose: vi.fn(async () => answer),
    closingWithoutAsking: vi.fn(() => false),
  };
  return {
    deps,
    win,
    close: () => onClosed?.(),
    preventUnload: () => fire("will-prevent-unload"),
    press: (key: string, type = "keyDown") => fire("before-input-event", { type, key }),
    triggerNavigate: () => fire("will-navigate"),
    triggerRedirect: () => fire("will-redirect"),
    openWindowResult: () => windowOpenHandler?.(),
  };
}

function source(overrides: Partial<PreviewSource> = {}): PreviewSource {
  return {
    id: 7,
    getTitle: () => "Meeting minutes",
    printToPDF: vi.fn(async () => Buffer.from("%PDF")),
    ...overrides,
  };
}

describe("previewFileName", () => {
  it("strips characters a file name cannot hold", () => {
    expect(previewFileName('Q3: plan / "draft" <v2>?')).toBe("Q3 plan draft v2.pdf");
  });

  it("falls back to Print when nothing is left", () => {
    expect(previewFileName("  /:*  ")).toBe("Print.pdf");
  });

  it("keeps long titles to 80 characters", () => {
    expect(previewFileName("a".repeat(200))).toBe(`${"a".repeat(80)}.pdf`);
  });
});

describe("createPrintPreview", () => {
  it("renders the page to a PDF and opens it in a sandboxed window of its own", async () => {
    const { deps, win } = harness();
    const page = source();

    await createPrintPreview(deps)(page);

    expect(page.printToPDF).toHaveBeenCalledWith({
      printBackground: true,
      preferCSSPageSize: true,
    });
    expect(deps.writePdf).toHaveBeenCalledWith("Meeting minutes.pdf", Buffer.from("%PDF"));
    expect(deps.openWindow).toHaveBeenCalledWith(
      expect.objectContaining({
        webPreferences: {
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          plugins: true,
        },
      }),
    );
    expect(deps.openWindow.mock.calls[0]?.[0]).not.toHaveProperty("parent");
    expect(win.loadFile).toHaveBeenCalledWith("C:/tmp/print-preview-x/Meeting minutes.pdf");
  });

  it("removes the PDF when the preview window closes", async () => {
    const { deps, close } = harness();
    await createPrintPreview(deps)(source());

    expect(deps.removePdf).not.toHaveBeenCalled();
    close();
    expect(deps.removePdf).toHaveBeenCalledWith("C:/tmp/print-preview-x/Meeting minutes.pdf");
  });

  it("ignores a second request from the same page while the first is still rendering", async () => {
    const { deps } = harness();
    let finish: (pdf: Buffer) => void = () => undefined;
    const page = source({
      printToPDF: vi.fn(() => new Promise<Buffer>((resolve) => (finish = resolve))),
    });
    const show = createPrintPreview(deps);

    const first = show(page);
    await show(page);
    finish(Buffer.from("%PDF"));
    await first;

    expect(page.printToPDF).toHaveBeenCalledTimes(1);
    expect(deps.openWindow).toHaveBeenCalledTimes(1);
  });

  it("lets the page try again after a failed render", async () => {
    const { deps } = harness();
    const printToPDF = vi
      .fn<PreviewSource["printToPDF"]>()
      .mockRejectedValueOnce(new Error("render failed"))
      .mockResolvedValueOnce(Buffer.from("%PDF"));
    const page = source({ printToPDF });
    const show = createPrintPreview(deps);

    await expect(show(page)).rejects.toThrow("render failed");
    await show(page);

    expect(deps.openWindow).toHaveBeenCalledTimes(1);
  });

  it("blocks navigation, redirects, and new windows in the preview window", async () => {
    const h = harness();
    await createPrintPreview(h.deps)(source());

    expect(h.triggerNavigate()).toHaveBeenCalledOnce();
    expect(h.triggerRedirect()).toHaveBeenCalledOnce();
    expect(h.openWindowResult()).toEqual({ action: "deny" });
  });

  it("caps open preview windows and enforces per-source cooldown", async () => {
    let clock = 10_000;
    const closeHandlers: Array<() => void> = [];
    const deps = {
      writePdf: vi.fn(async (fileName: string) => `C:/tmp/p/${fileName}`),
      removePdf: vi.fn(async () => undefined),
      openWindow: vi.fn(() => ({
        loadFile: vi.fn(async () => undefined),
        once: vi.fn((_event: "closed", cb: () => void) => {
          closeHandlers.push(cb);
        }),
      })),
      confirmClose: vi.fn(async () => true),
      now: () => clock,
      maxWindows: 2,
      cooldownMs: 2_000,
    };
    const show = createPrintPreview(deps);

    await show(source({ id: 1 }));
    await show(source({ id: 1 }));
    expect(deps.openWindow).toHaveBeenCalledTimes(1);

    // Distinct source allowed up to maxWindows (2), 3rd blocked until one closes.
    await show(source({ id: 2 }));
    await show(source({ id: 3 }));
    expect(deps.openWindow).toHaveBeenCalledTimes(2);

    closeHandlers.shift()?.();
    await show(source({ id: 3 }));
    expect(deps.openWindow).toHaveBeenCalledTimes(3);

    // After cooldown expires for id=1, another window would exceed maxWindows (2 & 3 still open).
    clock += 3_000;
    await show(source({ id: 1 }));
    expect(deps.openWindow).toHaveBeenCalledTimes(3);
  });

  it("does not double-decrement openWindows if loadFile rejects and closed also fires", async () => {
    const closeHandlers: Array<() => void> = [];
    const closeWin = vi.fn(() => {
      closeHandlers.shift()?.();
    });
    const deps = {
      writePdf: vi.fn(async (fileName: string) => `C:/tmp/p/${fileName}`),
      removePdf: vi.fn(async () => undefined),
      openWindow: vi.fn((): PreviewWindow => ({
        loadFile: vi.fn(async () => {
          closeHandlers.shift()?.();
          throw new Error("aborted load");
        }),
        once: vi.fn((_event: "closed", cb: () => void) => {
          closeHandlers.push(cb);
        }),
        close: closeWin,
      })),
      confirmClose: vi.fn(async () => true),
      maxWindows: 1,
      cooldownMs: 0,
    };
    const show = createPrintPreview(deps);

    await expect(show(source({ id: 10 }))).rejects.toThrow("aborted load");

    // Slot was freed exactly once: a new preview (id=11) succeeds up to maxWindows=1, then 2nd is blocked.
    const holdHandlers: Array<() => void> = [];
    deps.openWindow.mockImplementationOnce(() => ({
      loadFile: vi.fn(async () => undefined),
      once: vi.fn((_event: "closed", cb: () => void) => {
        holdHandlers.push(cb);
      }),
      close: vi.fn(),
    }));
    await show(source({ id: 11 }));
    await show(source({ id: 12 }));
    expect(deps.openWindow).toHaveBeenCalledTimes(2);
  });
});

describe("closing a preview that has marks drawn on it", () => {
  it("asks, and closes the window when the answer is Close", async () => {
    const h = harness(true);
    await createPrintPreview(h.deps)(source());

    h.preventUnload();
    await vi.waitFor(() => expect(h.win.destroy).toHaveBeenCalledOnce());

    expect(h.deps.confirmClose).toHaveBeenCalledWith(h.win);
    expect(h.deps.removePdf).toHaveBeenCalledWith("C:/tmp/print-preview-x/Meeting minutes.pdf");
  });

  it("keeps the window and its marks when the answer is Keep editing", async () => {
    const h = harness(false);
    await createPrintPreview(h.deps)(source());

    h.preventUnload();
    await vi.waitFor(() => expect(h.deps.confirmClose).toHaveBeenCalledOnce());
    await Promise.resolve();

    expect(h.win.destroy).not.toHaveBeenCalled();
    expect(h.deps.removePdf).not.toHaveBeenCalled();
  });

  it("asks once while the question is open", async () => {
    let answer: (close: boolean) => void = () => undefined;
    const h = harness(new Promise<boolean>((resolve) => (answer = resolve)));
    await createPrintPreview(h.deps)(source());

    h.preventUnload();
    h.preventUnload();
    expect(h.deps.confirmClose).toHaveBeenCalledOnce();

    answer(true);
    await vi.waitFor(() => expect(h.win.destroy).toHaveBeenCalledOnce());
  });

  it("asks again after Keep editing", async () => {
    const h = harness(false);
    await createPrintPreview(h.deps)(source());

    h.preventUnload();
    await vi.waitFor(() => expect(h.deps.confirmClose).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    h.preventUnload();

    expect(h.deps.confirmClose).toHaveBeenCalledTimes(2);
  });

  it("closes without asking while the app quits", async () => {
    const h = harness(false);
    h.deps.closingWithoutAsking.mockReturnValue(true);
    await createPrintPreview(h.deps)(source());

    expect(h.preventUnload()).toHaveBeenCalledOnce();
    expect(h.deps.confirmClose).not.toHaveBeenCalled();
  });

  it("leaves the close alone when the question fails", async () => {
    const h = harness(Promise.reject(new Error("no dialog")));
    await createPrintPreview(h.deps)(source());

    h.preventUnload();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(h.win.destroy).not.toHaveBeenCalled();
  });
});

describe("Escape in the preview", () => {
  it("closes the window, through the same question", async () => {
    const h = harness(true);
    await createPrintPreview(h.deps)(source());

    expect(h.press("Escape")).toHaveBeenCalledOnce();
    expect(h.win.close).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(h.win.destroy).toHaveBeenCalledOnce());
  });

  it("ignores other keys and the key coming back up", async () => {
    const h = harness(true);
    await createPrintPreview(h.deps)(source());

    expect(h.press("Enter")).not.toHaveBeenCalled();
    expect(h.press("Escape", "keyUp")).not.toHaveBeenCalled();
    expect(h.win.close).not.toHaveBeenCalled();
  });
});
