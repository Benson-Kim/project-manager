import { describe, expect, it, vi } from "vitest";
import { LICENCE_APP_CHANNELS } from "../ipc-channels";
import { reminderAfter, viewChooser, type LicencePrompt } from "../licence/window-rules";

const none = { exists: false, atWork: false };
const open = { exists: true, atWork: true };
const inTray = { exists: true, atWork: false };

describe("the licence reminder", () => {
  it("is taken back when the check-in clears it before the main window exists", () => {
    const due = reminderAfter("reconnect", "starting", none);
    expect(due).toEqual({ prompt: "due", notice: false });
    expect(reminderAfter("active", due.prompt, none)).toEqual({
      prompt: "starting",
      notice: false,
    });
  });

  it.each([
    ["expired", "live", open, "live", true],
    ["expired", "live", inTray, "due", false],
    ["reconnect", "due", open, "due", false],
    ["active", "due", inTray, "live", false],
    ["active", "live", open, "live", false],
    ["active", "starting", none, "starting", false],
  ] as const)("on %s while %s", (status, before: LicencePrompt, main, prompt, notice) => {
    expect(reminderAfter(status, before, main)).toEqual({ prompt, notice });
  });
});

describe("choosing the Licence window's form", () => {
  function page() {
    let loading = false;
    let loaded = () => {};
    const send = vi.fn();
    const choose = viewChooser({
      isLoading: () => loading,
      on: (_event, listener) => (loaded = listener),
      send,
    });
    return {
      choose,
      send,
      startLoading: () => void (loading = true),
      finishLoading: () => {
        loading = false;
        loaded();
      },
    };
  }

  it("tells a loaded page at once", () => {
    const { choose, send } = page();
    choose(true);
    expect(send.mock.calls).toEqual([[LICENCE_APP_CHANNELS.view, true]]);
  });

  it("waits for a loading page, and sends only the last choice, once", () => {
    const { choose, send, startLoading, finishLoading } = page();
    startLoading();
    choose(true);
    choose(false);
    expect(send).not.toHaveBeenCalled();
    finishLoading();
    finishLoading();
    expect(send.mock.calls).toEqual([[LICENCE_APP_CHANNELS.view, false]]);
  });
});
