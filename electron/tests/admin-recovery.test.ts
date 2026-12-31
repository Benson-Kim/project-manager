import type { IpcMainInvokeEvent } from "electron";
import { describe, expect, it, vi } from "vitest";
import { recoverAdminPassword, registerAdminRecoveryIpc } from "../admin-recovery";

function steps() {
  return {
    confirm: vi.fn(async () => true),
    databaseReady: vi.fn(async () => true),
    approve: vi.fn(async () => 0),
    reset: vi.fn(async () => "new-password"),
    show: vi.fn(async () => undefined),
  };
}

describe("recoverAdminPassword", () => {
  it("shows the new password after an administrator approves", async () => {
    const s = steps();
    await recoverAdminPassword(s);
    expect(s.show).toHaveBeenCalledExactlyOnceWith("new-password");
  });

  it("changes nothing when the person cancels", async () => {
    const s = { ...steps(), confirm: vi.fn(async () => false) };
    await recoverAdminPassword(s);
    expect(s.approve).not.toHaveBeenCalled();
    expect(s.reset).not.toHaveBeenCalled();
  });

  it("does not ask for approval while the data cannot be reached", async () => {
    const s = { ...steps(), databaseReady: vi.fn(async () => false) };
    await recoverAdminPassword(s);
    expect(s.approve).not.toHaveBeenCalled();
  });

  it.each([
    ["is declined", vi.fn(async () => Promise.reject(new Error("declined")))],
    ["fails", vi.fn(async () => 10)],
  ])("changes nothing when approval %s", async (_name, approve) => {
    const s = { ...steps(), approve };
    await expect(recoverAdminPassword(s)).rejects.toThrow();
    expect(s.reset).not.toHaveBeenCalled();
  });
});

describe("the sign-in page's request", () => {
  function setup() {
    let invoke!: (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<void>;
    let finish!: () => void;
    const recover = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    registerAdminRecoveryIpc({
      handle: (_channel, handler) => {
        invoke = handler;
      },
      serverUrl: () => "http://127.0.0.1:3001",
      recover,
      log: { warn: vi.fn() },
    });
    return { invoke, recover, finish: () => finish() };
  }
  const event = (url: string) => {
    const frame = { url };
    return { senderFrame: frame, sender: { mainFrame: frame } } as unknown as IpcMainInvokeEvent;
  };

  it("opens one box however often the link is pressed", async () => {
    const s = setup();
    const presses = [1, 2, 3].map(() => s.invoke(event("http://127.0.0.1:3001/login")));
    s.finish();
    await Promise.all(presses);
    expect(s.recover).toHaveBeenCalledOnce();
  });

  it("refuses other sites, and any choice of account", async () => {
    const s = setup();
    await expect(s.invoke(event("https://example.com/login"))).rejects.toThrow();
    await expect(s.invoke(event("http://127.0.0.1:3001/login"), "burton")).rejects.toThrow();
    expect(s.recover).not.toHaveBeenCalled();
  });
});
