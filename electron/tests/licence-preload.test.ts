import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LICENCE_CHANNELS } from "../ipc-channels";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("electron", () => ({ ipcRenderer: { invoke } }));

type Listener = (event: { preventDefault(): void }) => void;

/** As much of an element as the Licence window's script touches. */
class FakeElement {
  hidden = false;
  disabled = false;
  textContent = "";
  fields: Record<string, string> = {};
  button: FakeElement | null = null;
  parent: FakeElement | null = null;
  readonly listeners: Record<string, Listener> = {};
  private readonly attributes = new Map<string, string>();

  constructor(private readonly page: { activeElement: FakeElement | null }) {}

  addEventListener(type: string, listener: Listener) {
    this.listeners[type] = listener;
  }
  querySelector() {
    return this.button;
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }
  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }
  removeAttribute(name: string) {
    this.attributes.delete(name);
  }
  closest(): FakeElement | null {
    return this.hidden ? this : (this.parent?.closest() ?? null);
  }
  focus() {
    this.page.activeElement = this;
  }
  fire(type: string) {
    this.listeners[type]?.({ preventDefault: () => undefined });
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

let view: Record<string, unknown>;

async function open() {
  const elements = new Map<string, FakeElement>();
  const page = {
    activeElement: null as FakeElement | null,
    getElementById: (id: string) => {
      if (!elements.has(id)) elements.set(id, new FakeElement(page));
      return elements.get(id)!;
    },
  };
  let loaded: () => void = () => undefined;
  vi.stubGlobal("document", page);
  vi.stubGlobal("location", { search: "" });
  vi.stubGlobal("window", { addEventListener: (_: string, run: () => void) => (loaded = run) });
  vi.stubGlobal(
    "FormData",
    class {
      constructor(private readonly form: FakeElement) {}
      get(name: string) {
        return this.form.fields[name] ?? null;
      }
    },
  );
  const byId = (id: string) => page.getElementById(id);
  for (const id of ["trial-email", "trial-code", "redeem"]) byId(id).button = new FakeElement(page);
  vi.resetModules();
  await import("../licence/licence-preload.js");
  loaded();
  await settle();
  return { page, byId };
}

beforeEach(() => {
  view = {
    ok: true,
    status: "unlicensed",
    kind: null,
    expiresAt: null,
    updatesUntil: null,
    now: 0,
  };
  invoke.mockReset();
  invoke.mockImplementation(async (channel: string) =>
    channel === LICENCE_CHANNELS.state ? view : { ok: true },
  );
});

describe("the Licence window", () => {
  it("sends pasted codes without their spaces and line breaks", async () => {
    const { byId } = await open();
    byId("redeem").fields = { code: `  ${"R".repeat(11)} ${"R".repeat(11)}\r\n` };
    byId("redeem").fire("submit");
    await settle();
    expect(invoke).toHaveBeenCalledWith(LICENCE_CHANNELS.redeem, { code: "R".repeat(22) });
    byId("trial-email").fields = { email: "a@b.co" };
    byId("trial-code").fields = { code: " 123 456 " };
    byId("trial-code").fire("submit");
    await settle();
    expect(invoke).toHaveBeenCalledWith(LICENCE_CHANNELS.trialVerify, {
      email: "a@b.co",
      code: "123456",
    });
  });

  it("marks a busy button without disabling it, and sends once", async () => {
    const { byId } = await open();
    const button = byId("redeem").button!;
    byId("redeem").fire("submit");
    byId("redeem").fire("submit");
    expect([button.disabled, button.getAttribute("aria-disabled")]).toEqual([false, "true"]);
    await settle();
    expect(button.getAttribute("aria-disabled")).toBeNull();
    expect(invoke.mock.calls.filter(([c]) => c === LICENCE_CHANNELS.redeem)).toHaveLength(1);
  });

  it("offers Try again on an ended trial and moves focus when it goes away", async () => {
    view = { ...view, status: "expired", kind: "trial" };
    const { page, byId } = await open();
    expect(byId("reconnect").hidden).toBe(false);
    view = { ...view, status: "active", kind: "full" };
    byId("reconnect").focus();
    byId("reconnect").fire("click");
    await settle();
    expect(byId("reconnect").hidden).toBe(true);
    expect(page.activeElement).toBe(byId("status"));
  });

  it("moves focus out of a section that goes away", async () => {
    const { page, byId } = await open();
    byId("trial-code-input").parent = byId("start");
    byId("trial-code-input").focus();
    view = { ...view, status: "active", kind: "trial" };
    byId("trial-email").fields = { email: "a@b.co" };
    byId("trial-code").fields = { code: "123456" };
    byId("trial-code").fire("submit");
    await settle();
    expect(page.activeElement).toBe(byId("status"));
  });

  it("does not say nothing changed when the licence turns out to have ended", async () => {
    view = { ...view, status: "reconnect", kind: "full" };
    invoke.mockImplementation(async (channel: string) => {
      if (channel === LICENCE_CHANNELS.state) return view;
      view = { ...view, status: "expired" };
      return { ok: true, status: "expired" };
    });
    const { byId } = await open();
    byId("reconnect").fire("click");
    await settle();
    expect(byId("status").textContent).toContain("has ended");
    expect(byId("message").textContent).toBe("");
  });

  it("asks once when Try again is pressed twice", async () => {
    view = { ...view, status: "expired", kind: "full" };
    const { byId } = await open();
    byId("reconnect").fire("click");
    byId("reconnect").fire("click");
    expect(byId("reconnect").getAttribute("aria-disabled")).toBe("true");
    await settle();
    expect(byId("reconnect").getAttribute("aria-disabled")).toBeNull();
    expect(invoke.mock.calls.filter(([c]) => c === LICENCE_CHANNELS.reconnect)).toHaveLength(1);
  });

  it.each(["expired", "reconnect"])("says so when Try again leaves it %s", async (status) => {
    view = { ...view, status, kind: "full" };
    invoke.mockImplementation(async (channel: string) =>
      channel === LICENCE_CHANNELS.state ? view : { ok: true, status },
    );
    const { byId } = await open();
    byId("reconnect").fire("click");
    await settle();
    expect(byId("message").textContent).toBe("Checked just now. Nothing has changed.");
  });

  it.each([
    [{ ok: false, reason: "offline" }, "Couldn't reach the licence service."],
    [{ ok: false, reason: "failed" }, "That didn't work."],
  ])("blames the connection only when there was no answer: %j", async (reply, said) => {
    view = { ...view, status: "expired", kind: "full" };
    invoke.mockImplementation(async (channel: string) =>
      channel === LICENCE_CHANNELS.state ? view : reply,
    );
    const { byId } = await open();
    byId("reconnect").fire("click");
    await settle();
    expect(byId("message").textContent.startsWith(said)).toBe(true);
  });

  it("does not cut a pasted code short before it is tidied", () => {
    const html = readFileSync(path.join(__dirname, "..", "licence", "licence.html"), "utf8");
    for (const id of ["trial-code-input", "redeem-code"]) {
      const input = new RegExp(`<input[^>]*id="${id}"[^>]*>`).exec(html)?.[0] ?? "";
      expect(input).toContain('maxlength="64"');
      expect(input).not.toContain("pattern=");
    }
  });
});
