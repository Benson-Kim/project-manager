import type { IpcMainInvokeEvent } from "electron";
import { describe, expect, it, vi } from "vitest";
import { LICENCE_APP_CHANNELS } from "../ipc-channels";
import { registerLicenceAppIpc } from "../licence/app-ipc";
import type { LicenceProblem } from "../licence/licence-text";
import type { LicenceSource } from "../licence/view";

const APP = "http://127.0.0.1:4100";
const DAY = 86_400_000;
const NOW = 1_800_000_000_000;

function from(url: string): IpcMainInvokeEvent {
  const frame = { url };
  return { senderFrame: frame, sender: { mainFrame: frame } } as unknown as IpcMainInvokeEvent;
}

function setup(manager: LicenceSource | null, problem: LicenceProblem | null = null) {
  const handlers = new Map<string, (event: IpcMainInvokeEvent) => unknown>();
  const openWindow = vi.fn();
  registerLicenceAppIpc({
    handle: (channel, handler) => void handlers.set(channel, handler),
    serverUrl: () => APP,
    manager: () => manager,
    problem: () => problem,
    appVersion: () => "1.0.40",
    openWindow,
  });
  return { openWindow, call: (channel: string, url = APP) => handlers.get(channel)!(from(url)) };
}

const trial: LicenceSource = {
  status: () => "active",
  now: () => NOW,
  allowance: () => null,
  reference: () => ({ licence: "abcd1234", pc: "9f8e7d6c" }),
  licence: () => ({
    licenceId: "l",
    kind: "trial",
    machineHash: "m",
    startsAt: NOW - DAY,
    expiresAt: NOW + 5 * DAY,
    updatesUntil: null,
  }),
};

describe("the licence shown in the app", () => {
  it("gives the app's pages the days left and no licence details", () => {
    expect(setup(trial).call(LICENCE_APP_CHANNELS.summary)).toEqual({
      text: expect.stringMatching(/^Trial: 5 days left\. Ends \d{4}-\d\d-\d\d \d\d:\d\d\.$/),
      badge: "Trial: 5 days left",
      badgeName: "Trial: 5 days left. Open licence",
      help: null,
      support: "Support: licence abcd1234, PC 9f8e7d6c, version 1.0.40",
    });
  });

  it("opens the licence window", () => {
    const { call, openWindow } = setup(trial);
    call(LICENCE_APP_CHANNELS.open);
    expect(openWindow).toHaveBeenCalledOnce();
  });

  it("refuses other pages", () => {
    const { call, openWindow } = setup(trial);
    for (const channel of [LICENCE_APP_CHANNELS.summary, LICENCE_APP_CHANNELS.open]) {
      expect(() => call(channel, "https://example.com")).toThrow();
    }
    expect(openWindow).not.toHaveBeenCalled();
  });

  it("explains paused changes when licensing could not start, and opens the window", () => {
    const { call, openWindow } = setup(null, "noMachine");
    expect(call(LICENCE_APP_CHANNELS.summary)).toMatchObject({
      text: "This PC could not be identified, so changes are paused. Restart Modulus.",
      badge: "Licence problem",
    });
    call(LICENCE_APP_CHANNELS.open);
    expect(openWindow).toHaveBeenCalledOnce();
  });

  it("shows and opens nothing in a build without licensing", () => {
    const { call, openWindow } = setup(null);
    expect(call(LICENCE_APP_CHANNELS.summary)).toBeNull();
    call(LICENCE_APP_CHANNELS.open);
    expect(openWindow).not.toHaveBeenCalled();
  });
});
