import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LICENCE_APP_CHANNELS, LICENCE_CHANNELS } from "../ipc-channels";

const { invoke, on } = vi.hoisted(() => ({ invoke: vi.fn(), on: vi.fn() }));
vi.mock("electron", () => ({ ipcRenderer: { invoke, on } }));

type Listener = (event: { preventDefault(): void }) => void;

/** As much of an element as the Licence window's script touches. */
class FakeElement {
  hidden = false;
  checked = false;
  disabled = false;
  textContent = "";
  fields: Record<string, string> = {};
  button: FakeElement | null = null;
  parent: FakeElement | null = null;
  readonly listeners: Record<string, Listener> = {};
  readonly elements = { namedItem: () => new FakeElement(this.page) };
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

const listener = (channel: string) =>
  on.mock.calls.find(([name]) => name === channel)![1] as (...args: unknown[]) => void;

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
  for (const id of ["trial-email", "trial-code", "redeem", "feedback-form"])
    byId(id).button = new FakeElement(page);
  for (const id of ["notice", "notice-error"]) byId(id).hidden = true;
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
    internetNoticeAccepted: true,
  };
  invoke.mockReset();
  on.mockReset();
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

  it.each([
    ["expired", "Checked just now. Nothing has changed."],
    ["reconnect", "The licence was checked. Check the date and time on this PC."],
  ])("says so when Try again leaves it %s", async (status, said) => {
    view = { ...view, status, kind: "full" };
    invoke.mockImplementation(async (channel: string) =>
      channel === LICENCE_CHANNELS.state ? view : { ok: true, status },
    );
    const { byId } = await open();
    byId("reconnect").fire("click");
    await settle();
    expect(byId("message").textContent).toBe(said);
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

  it("refreshes when the licence changes, without clearing what is typed", async () => {
    view = { ...view, status: "active", kind: "full" };
    const { byId } = await open();
    byId("redeem").fields = { code: "half" };
    view = { ...view, status: "expired" };
    listener(LICENCE_APP_CHANNELS.changed)();
    await settle();
    expect(byId("status").textContent).toContain("has ended");
    expect(byId("redeem").fields).toEqual({ code: "half" });
  });

  it("switches to feedback and back without wiping what is typed", async () => {
    const { byId } = await open();
    byId("redeem").fields = { code: "half" };
    listener(LICENCE_APP_CHANNELS.view)({}, true);
    expect([byId("activation").hidden, byId("feedback").hidden]).toEqual([true, false]);
    listener(LICENCE_APP_CHANNELS.view)({}, false);
    expect([byId("activation").hidden, byId("feedback").hidden]).toEqual([false, true]);
    expect(byId("redeem").fields).toEqual({ code: "half" });
  });

  it("does not call empty feedback a bad code", async () => {
    const { byId } = await open();
    invoke.mockImplementation(async () => ({ ok: false, reason: "invalid_input" }));
    byId("feedback-form").fire("submit");
    await settle();
    expect(byId("message").textContent).toBe("Write your feedback first.");
  });

  it("blames the address, not a six-digit code, for input refused at the trial", async () => {
    const { byId } = await open();
    invoke.mockImplementation(async (channel: string) =>
      channel === LICENCE_CHANNELS.state ? view : { ok: false, reason: "invalid_input" },
    );
    byId("trial-code").fields = { code: "123456" };
    byId("trial-code").fire("submit");
    await settle();
    expect(byId("message").textContent).toBe("Enter a full email address.");
  });

  it("ties a refused code to its field until it is sent again", async () => {
    const { byId } = await open();
    invoke.mockImplementation(async (channel: string) =>
      channel === LICENCE_CHANNELS.state ? view : { ok: false, reason: "invalid_code" },
    );
    byId("redeem").fire("submit");
    await settle();
    const field = byId("redeem-code");
    expect(byId("message").textContent).toBe("That code didn't work.");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(field.getAttribute("aria-describedby")).toBe("message");
    invoke.mockImplementation(async (channel: string) =>
      channel === LICENCE_CHANNELS.state ? view : { ok: true },
    );
    byId("redeem").fire("submit");
    await settle();
    expect(field.getAttribute("aria-invalid")).toBeNull();
    expect(field.getAttribute("aria-describedby")).toBeNull();
  });

  it("calls a refused email an email, not a code", async () => {
    const { byId } = await open();
    invoke.mockImplementation(async (channel: string) =>
      channel === LICENCE_CHANNELS.state ? view : { ok: false, reason: "invalid_input" },
    );
    byId("trial-email").fire("submit");
    await settle();
    expect(byId("message").textContent).toBe("Enter a full email address.");
  });

  it("does not call the app activated by a code whose licence has ended", async () => {
    const { byId } = await open();
    invoke.mockImplementation(async (channel: string) => {
      if (channel === LICENCE_CHANNELS.state) return view;
      view = { ...view, status: "expired", kind: "full" };
      return { ok: true, status: "expired" };
    });
    byId("redeem").fire("submit");
    await settle();
    expect(byId("message").textContent).toBe(
      "Your licence has ended. You can still view and export your work.",
    );
  });

  it("shows why licensing did not start and offers nothing to enter", async () => {
    view = { ok: true, problem: "noMachine", version: "1.0.40" };
    const { byId } = await open();
    expect(byId("status").textContent).toContain("could not be identified");
    expect(byId("support").textContent).toBe("Support: version 1.0.40");
    for (const id of ["start", "code", "reconnect", "buy"]) expect(byId(id).hidden).toBe(true);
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

const sent = () =>
  invoke.mock.calls.map(([channel]) => channel).filter((c) => c !== LICENCE_CHANNELS.state);

const ACTIONS = [
  ["trial-email", "email", "a@b.co", LICENCE_CHANNELS.trialRequest],
  ["trial-code", "code", "123456", LICENCE_CHANNELS.trialVerify],
  ["redeem", "code", "R".repeat(22), LICENCE_CHANNELS.redeem],
] as const;

describe("the internet notice", () => {
  beforeEach(() => {
    view = { ...view, internetNoticeAccepted: false };
  });

  function tick(byId: (id: string) => FakeElement) {
    byId("notice-box").checked = true;
    byId("notice-box").fire("change");
  }

  it.each(ACTIONS)("holds back %s until the box is ticked", async (form, name, typed, channel) => {
    const { page, byId } = await open();
    byId(form).fields = { [name]: typed };
    byId("message").textContent = "That code didn't work.";
    byId(form).fire("submit");
    await settle();
    expect(sent()).toEqual([]);
    expect(byId(form).fields).toEqual({ [name]: typed });
    const box = byId("notice-box");
    expect(page.activeElement).toBe(box);
    expect(box.getAttribute("aria-invalid")).toBe("true");
    expect(box.getAttribute("aria-describedby")).toBe("notice-error");
    expect(byId("notice-error")).toMatchObject({
      hidden: false,
      textContent: "Tick the box to continue.",
    });
    expect(byId("message").textContent).toBe("");

    tick(byId);
    expect(byId("notice-error").hidden).toBe(true);
    expect(box.getAttribute("aria-invalid")).toBeNull();
    expect(box.getAttribute("aria-describedby")).toBeNull();

    byId(form).fire("submit");
    await settle();
    expect(sent()).toEqual([LICENCE_CHANNELS.noticeAccepted, channel]);
  });

  it("is not recorded by the tick alone", async () => {
    const { byId } = await open();
    expect(byId("notice").hidden).toBe(false);
    expect(byId("notice-text").textContent).toContain("needs the internet");
    tick(byId);
    expect(sent()).toEqual([]);
  });

  it("does not wait for the date to be saved", async () => {
    const { byId } = await open();
    invoke.mockImplementation((channel: string) => {
      if (channel === LICENCE_CHANNELS.noticeAccepted) return new Promise(() => undefined);
      return Promise.resolve(channel === LICENCE_CHANNELS.state ? view : { ok: true });
    });
    tick(byId);
    byId("redeem").fire("submit");
    await settle();
    expect(sent()).toEqual([LICENCE_CHANNELS.noticeAccepted, LICENCE_CHANNELS.redeem]);
  });

  it("keeps the box, its tick and the focus when the licence is read again", async () => {
    const { page, byId } = await open();
    tick(byId);
    byId("redeem-code").focus();
    view = { ...view, internetNoticeAccepted: true };
    listener(LICENCE_APP_CHANNELS.changed)();
    listener(LICENCE_APP_CHANNELS.view)({}, true);
    listener(LICENCE_APP_CHANNELS.view)({}, false);
    await settle();
    expect(byId("notice").hidden).toBe(false);
    expect(byId("notice-box").checked).toBe(true);
    expect(page.activeElement).toBe(byId("redeem-code"));
  });

  it("goes away once a licence is held, without leaving the focus on it", async () => {
    const { page, byId } = await open();
    expect(byId("notice").hidden).toBe(false);
    byId("notice-box").parent = byId("notice");
    byId("notice-box").focus();
    view = { ...view, status: "active", kind: "trial" };
    listener(LICENCE_APP_CHANNELS.changed)();
    await settle();
    expect(byId("notice").hidden).toBe(true);
    expect(page.activeElement).toBe(byId("status"));
  });

  it.each([
    ["a licence is held", { status: "expired", kind: "trial" }],
    ["it was accepted before", { internetNoticeAccepted: true }],
  ])("is not shown when %s", async (_, change) => {
    view = { ...view, ...change };
    const { byId } = await open();
    expect(byId("notice-text").textContent).toContain("needs the internet");
    expect(byId("notice").hidden).toBe(true);
    byId("redeem").fire("submit");
    await settle();
    expect(sent()).toEqual([LICENCE_CHANNELS.redeem]);
  });

  it("holds back neither Try again, Buy nor feedback", async () => {
    view = { ...view, status: "reconnect", canBuy: true };
    const { byId } = await open();
    expect(byId("notice").hidden).toBe(false);
    byId("reconnect").fire("click");
    byId("buy-button").fire("click");
    byId("feedback-form").fire("submit");
    await settle();
    expect(sent().sort()).toEqual(
      [LICENCE_CHANNELS.reconnect, LICENCE_CHANNELS.buy, LICENCE_CHANNELS.feedbackSend].sort(),
    );
    expect(byId("notice-error").hidden).toBe(true);
  });

  it("starts hidden and comes before every control of the activation view", () => {
    const html = readFileSync(path.join(__dirname, "..", "licence", "licence.html"), "utf8");
    expect(html).toContain('<div id="notice" hidden>');
    for (const id of ["notice-text", "notice-error"]) expect(html).toContain(`id="${id}"`);
    const activation = html.slice(html.indexOf('<section id="activation">'));
    expect(/<(input|button|textarea)[^>]*>/.exec(activation)?.[0]).toContain('id="notice-box"');
  });
});

describe("a kept installation", () => {
  it("is offered no trial, and can still enter a licence code", async () => {
    view = { ...view, status: "active", kept: true };
    const { byId } = await open();
    expect(byId("start").hidden).toBe(true);
    expect(byId("code").hidden).toBe(false);
    expect(byId("status").textContent).toBe(
      "This copy was in use before trials started and keeps full use.",
    );
  });
});
