import { describe, expect, it, vi } from "vitest";
import { LICENCE_CHANNELS } from "../ipc-channels";
import { registerLicenceIpc, registerLicenceProblemIpc } from "../licence/ipc";

const WINDOW = { id: "licence-window" };
const done = { ok: true, status: "active" } as const;

function setup(
  overrides: Record<string, unknown> = {},
  onChanged = vi.fn(),
  opts: { cooldownMs?: number; now?: () => number; openBuyPage?: () => Promise<void> } = {},
) {
  const handlers = new Map<
    string,
    (event: { sender: unknown }, input?: unknown) => Promise<unknown>
  >();
  const manager = {
    status: vi.fn(() => "unlicensed" as const),
    licence: vi.fn(() => null),
    now: vi.fn(() => 1_800_000_000_000),
    allowance: vi.fn(() => null),
    reference: vi.fn(() => ({ licence: null, pc: "9f8e7d6c" })),
    requestTrial: vi.fn(async () => done),
    verifyTrial: vi.fn(async () => done),
    redeem: vi.fn(async () => done),
    checkIn: vi.fn(async () => "active" as const),
    sendFeedback: vi.fn(async () => done),
    setConsent: vi.fn(async () => done),
    ...overrides,
  };
  const logError = vi.fn();
  const onRechecked = vi.fn();
  const notice = { accepted: vi.fn(() => false), accept: vi.fn() };
  registerLicenceIpc({
    handle: (channel, handler) => handlers.set(channel, handler),
    manager,
    isLicenceWindow: (sender) => sender === WINDOW,
    notice,
    appVersion: "1.2.3",
    logError,
    onChanged,
    onRechecked,
    cooldownMs: opts.cooldownMs ?? 0,
    now: opts.now,
    openBuyPage: opts.openBuyPage,
  });
  const call = (channel: string, input?: unknown, sender: unknown = WINDOW) =>
    handlers.get(channel)!({ sender }, input);
  return { handlers, manager, notice, logError, onChanged, onRechecked, call };
}

const verify = { email: "a@b.co", code: "123456" };
const redeem = { code: "R".repeat(22) };

const invalid = { ok: false, reason: "invalid_input" };

describe("licence IPC", () => {
  it("registers every licence channel", () => {
    expect([...setup().handlers.keys()].sort()).toEqual(Object.values(LICENCE_CHANNELS).sort());
  });

  it.each(Object.values(LICENCE_CHANNELS))(
    "refuses %s from any other window without calling the manager",
    async (channel) => {
      const { call, manager, notice, onChanged } = setup();
      expect(
        await call(channel, { email: "a@b.co", code: "R".repeat(22), body: "x" }, { id: "main" }),
      ).toEqual({
        ok: false,
        reason: "forbidden",
      });
      for (const fn of Object.values(manager)) expect(fn).not.toHaveBeenCalled();
      for (const fn of Object.values(notice)) expect(fn).not.toHaveBeenCalled();
      expect(onChanged).not.toHaveBeenCalled();
    },
  );

  it("announces the new status once a trial verify or a redeem installs a licence", async () => {
    const { call, onChanged } = setup({
      redeem: vi.fn(async () => ({ ok: true, status: "licensed" })),
    });
    expect(await call(LICENCE_CHANNELS.trialVerify, verify)).toEqual(done);
    expect(onChanged).toHaveBeenLastCalledWith("active");
    expect(await call(LICENCE_CHANNELS.redeem, redeem)).toEqual({ ok: true, status: "licensed" });
    expect(onChanged).toHaveBeenLastCalledWith("licensed");
    expect(onChanged).toHaveBeenCalledTimes(2);
  });

  it("announces nothing when the service refuses, the input is invalid or the call fails", async () => {
    const refused = { ok: false, reason: "already_licensed" };
    const { call, onChanged } = setup({
      verifyTrial: vi.fn(async () => refused),
      redeem: vi.fn(async () => Promise.reject(new Error("offline"))),
      checkIn: vi.fn(async () => "reconnect"),
    });
    expect(await call(LICENCE_CHANNELS.trialVerify, verify)).toEqual(refused);
    expect(await call(LICENCE_CHANNELS.trialVerify, { ...verify, code: "12345a" })).toEqual(
      invalid,
    );
    expect(await call(LICENCE_CHANNELS.redeem, { code: "short" })).toEqual(invalid);
    expect(await call(LICENCE_CHANNELS.redeem, redeem)).toEqual({ ok: false, reason: "failed" });
    expect(await call(LICENCE_CHANNELS.trialRequest, { email: "a@b.co" })).toEqual(done);
    expect(await call(LICENCE_CHANNELS.feedbackSend, { body: "Works" })).toEqual(done);
    expect(await call(LICENCE_CHANNELS.reconnect)).toEqual({ ok: true, status: "reconnect" });
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("still reports an installed licence when the change notice throws", async () => {
    const boom = new Error("tray gone");
    const { call, logError } = setup(
      {},
      vi.fn(() => {
        throw boom;
      }),
    );
    expect(await call(LICENCE_CHANNELS.redeem, redeem)).toEqual(done);
    expect(logError).toHaveBeenCalledWith("licence change notice failed", boom);
  });

  it.each([
    undefined,
    "a@b.co",
    { email: "no-at-sign" },
    { email: `${"a".repeat(250)}@b.co` },
    { email: 7 },
  ])("refuses trial request input %j", async (input) => {
    const { call, manager } = setup();
    expect(await call(LICENCE_CHANNELS.trialRequest, input)).toEqual(invalid);
    expect(manager.requestTrial).not.toHaveBeenCalled();
  });

  it("trims and passes a valid email and code", async () => {
    const { call, manager } = setup();
    expect(
      await call(LICENCE_CHANNELS.trialVerify, { email: " a@b.co ", code: " 123456 " }),
    ).toEqual(done);
    expect(manager.verifyTrial).toHaveBeenCalledWith("a@b.co", "123456");
    expect(await call(LICENCE_CHANNELS.trialVerify, { email: "a@b.co", code: "12345a" })).toEqual(
      invalid,
    );
    expect(await call(LICENCE_CHANNELS.redeem, { code: "short" })).toEqual(invalid);
    expect(await call(LICENCE_CHANNELS.redeem, { code: "R".repeat(22) })).toEqual(done);
    expect(manager.redeem).toHaveBeenCalledWith("R".repeat(22));
  });

  it("sends feedback of 1 to 5000 characters with the app version", async () => {
    const { call, manager } = setup();
    expect(await call(LICENCE_CHANNELS.feedbackSend, { body: "   " })).toEqual(invalid);
    expect(await call(LICENCE_CHANNELS.feedbackSend, { body: "x".repeat(5001) })).toEqual(invalid);
    expect(await call(LICENCE_CHANNELS.feedbackSend, { body: " Works well " })).toEqual(done);
    expect(manager.sendFeedback).toHaveBeenCalledWith("Works well", "1.2.3");
  });

  it("passes only the checked consent fields", async () => {
    const { call, manager } = setup();
    const good = {
      kind: "name",
      granted: true,
      quote: "Great",
      displayName: "Pat",
      licenceId: "X",
      machineHash: "b",
    };
    expect(await call(LICENCE_CHANNELS.feedbackConsent, good)).toEqual(done);
    expect(manager.setConsent).toHaveBeenCalledWith({
      kind: "name",
      granted: true,
      quote: "Great",
      displayName: "Pat",
    });
    for (const bad of [
      { ...good, kind: "email" },
      { ...good, granted: "yes" },
      { ...good, quote: "q".repeat(2001) },
      { ...good, displayName: "n".repeat(121) },
    ])
      expect(await call(LICENCE_CHANNELS.feedbackConsent, bad)).toEqual(invalid);
    expect(manager.setConsent).toHaveBeenCalledTimes(1);
  });

  it("opens the buy page only when there is one, and never takes an address from the window", async () => {
    expect(await setup().call(LICENCE_CHANNELS.buy)).toEqual({ ok: false, reason: "offline" });
    const openBuyPage = vi.fn(async () => undefined);
    const { call } = setup({}, vi.fn(), { openBuyPage });
    expect(await call(LICENCE_CHANNELS.state)).toMatchObject({ canBuy: true });
    expect(await call(LICENCE_CHANNELS.buy, { url: "https://evil.test" })).toEqual({ ok: true });
    expect(openBuyPage).toHaveBeenCalledExactlyOnceWith();
  });

  it("tells only the Licence window why licensing did not start", async () => {
    const handlers = new Map<string, (event: { sender: unknown }) => Promise<unknown>>();
    registerLicenceProblemIpc({
      handle: (channel, handler) => handlers.set(channel, handler),
      isLicenceWindow: (sender) => sender === WINDOW,
      appVersion: "1.2.3",
      problem: "noMachine",
    });
    expect([...handlers.keys()]).toEqual([LICENCE_CHANNELS.state]);
    const state = handlers.get(LICENCE_CHANNELS.state)!;
    expect(await state({ sender: WINDOW })).toEqual({
      ok: true,
      problem: "noMachine",
      version: "1.2.3",
    });
    expect(await state({ sender: {} })).toEqual({ ok: false, reason: "forbidden" });
  });

  it("reports state and reconnect results", async () => {
    const { call } = setup();
    expect(await call(LICENCE_CHANNELS.state)).toEqual({
      ok: true,
      status: "unlicensed",
      kind: null,
      expiresAt: null,
      updatesUntil: null,
      now: 1_800_000_000_000,
      allowance: null,
      support: { licence: null, pc: "9f8e7d6c" },
      version: "1.2.3",
      canBuy: false,
      internetNoticeAccepted: false,
    });
    expect(await call(LICENCE_CHANNELS.reconnect)).toEqual({ ok: true, status: "active" });
  });

  it.each([
    ["active", 1],
    ["expired", 0],
  ] as const)(
    "announces a reconnect that leaves the licence %s %i times",
    async (status, times) => {
      const { call, onChanged } = setup({ checkIn: vi.fn(async () => status) });
      await call(LICENCE_CHANNELS.reconnect);
      expect(onChanged).toHaveBeenCalledTimes(times);
    },
  );

  it.each(["expired", "reconnect"] as const)(
    "has the app read the licence again when Try again leaves it %s",
    async (status) => {
      const { call, onRechecked } = setup({ checkIn: vi.fn(async () => status) });
      await call(LICENCE_CHANNELS.reconnect);
      expect(onRechecked).toHaveBeenCalledExactlyOnceWith(status);
    },
  );

  it("says why a reconnect got no answer, rather than that it went through", async () => {
    const checkIn = vi.fn(async (failed?: (reason: string) => void) => {
      failed?.("unknown_licence");
      return "expired" as const;
    });
    expect(await setup({ checkIn }).call(LICENCE_CHANNELS.reconnect)).toEqual({
      ok: false,
      reason: "unknown_licence",
    });
  });

  it("records the internet notice without taking anything from the window", async () => {
    const { call, notice } = setup();
    notice.accepted.mockReturnValue(true);
    expect(await call(LICENCE_CHANNELS.state)).toMatchObject({ internetNoticeAccepted: true });
    expect(await call(LICENCE_CHANNELS.noticeAccepted, { on: "1999-01-01" })).toEqual({ ok: true });
    expect(notice.accept).toHaveBeenCalledExactlyOnceWith();
  });

  it("still activates when the internet notice cannot be saved", async () => {
    const boom = new Error("disk full");
    const { call, notice, logError } = setup();
    notice.accept.mockImplementation(() => {
      throw boom;
    });
    expect(await call(LICENCE_CHANNELS.noticeAccepted)).toEqual({ ok: false, reason: "failed" });
    expect(logError).toHaveBeenCalledWith("licence:notice-accepted failed", boom);
    expect(await call(LICENCE_CHANNELS.redeem, redeem)).toEqual(done);
  });

  it("logs an unexpected error and replies failed", async () => {
    const boom = new Error("boom");
    const { call, logError } = setup({ checkIn: vi.fn(async () => Promise.reject(boom)) });
    expect(await call(LICENCE_CHANNELS.reconnect)).toEqual({ ok: false, reason: "failed" });
    expect(logError).toHaveBeenCalledWith("licence:reconnect failed", boom);
  });

  it("enforces per-channel cooldown and serializes concurrent mutations", async () => {
    let clock = 5_000;
    const order: string[] = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const { call } = setup(
      {
        requestTrial: vi.fn(async () => {
          order.push("trial:start");
          await firstGate;
          order.push("trial:end");
          return done;
        }),
        redeem: vi.fn(async () => {
          order.push("redeem");
          return done;
        }),
      },
      vi.fn(),
      { cooldownMs: 1_000, now: () => clock },
    );

    const p1 = call(LICENCE_CHANNELS.trialRequest, { email: "a@b.co" });
    expect(await call(LICENCE_CHANNELS.trialRequest, { email: "a@b.co" })).toEqual({
      ok: false,
      reason: "too_soon",
    });
    // Concurrent call on another mutating channel queues behind p1.
    const p2 = call(LICENCE_CHANNELS.redeem, redeem);
    await Promise.resolve();
    expect(order).toEqual(["trial:start"]);

    releaseFirst();
    await Promise.all([p1, p2]);
    expect(order).toEqual(["trial:start", "trial:end", "redeem"]);

    clock += 1_000;
    expect(await call(LICENCE_CHANNELS.redeem, redeem)).toEqual(done);
  });
});
