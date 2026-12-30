import { describe, expect, it, vi } from "vitest";
import { RUN_COOKIE as PAGE_COOKIE } from "../../src/components/shell/section-markers";
import { RUN_COOKIE, endRun, nothingOpen } from "../run-marker";

const window = (state: { visible?: boolean; minimized?: boolean; destroyed?: boolean }) => ({
  isDestroyed: () => !!state.destroyed,
  isVisible: () => !!state.visible,
  isMinimized: () => !!state.minimized,
});

describe("end of an app run", () => {
  it("uses the cookie name the pages write", () => {
    expect(RUN_COOKIE).toBe(PAGE_COOKIE);
  });

  it("is over only when no window is on screen or on the taskbar", () => {
    expect(nothingOpen([window({}), window({ destroyed: true })])).toBe(true);
    expect(nothingOpen([window({}), window({ visible: true })])).toBe(false);
    expect(nothingOpen([window({ minimized: true })])).toBe(false);
  });

  it("removes the cookie for the app's own address and never throws", async () => {
    const remove = vi.fn().mockRejectedValue(new Error("gone"));
    await endRun({ remove }, "http://127.0.0.1:1");
    expect(remove).toHaveBeenCalledWith("http://127.0.0.1:1", "pm-run");
    remove.mockClear();
    await endRun({ remove }, undefined);
    expect(remove).not.toHaveBeenCalled();
  });
});
