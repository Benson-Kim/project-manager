import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { notifySaved } from "@/lib/cross-window";
import { debounced, watchOwnSaves } from "../section-marker-reload";

describe("menu reload after this window's own save", () => {
  const reload = vi.fn();
  let empty = false;
  let stop: () => void = () => undefined;
  let later: ReturnType<typeof debounced>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "window",
      Object.assign(new EventTarget(), { location: { pathname: "/projects/7/risks-issues" } }),
    );
    reload.mockClear();
    empty = false;
    later = debounced(reload, 300);
    stop = watchOwnSaves({ projectId: 7, openShowsEmpty: () => empty, reload: later.schedule });
  });

  afterEach(() => {
    stop();
    later.cancel();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("reloads once after a burst of its own commits", () => {
    notifySaved();
    notifySaved();
    vi.advanceTimersByTime(300);

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("ignores repeated autosaves while the open page has content", () => {
    for (let typed = 0; typed < 5; typed += 1) {
      notifySaved(undefined, "autosave");
      vi.advanceTimersByTime(800);
    }

    expect(reload).not.toHaveBeenCalled();
  });

  it("reloads for an autosave while the open page shows as empty", () => {
    empty = true;
    notifySaved(undefined, "autosave");
    vi.advanceTimersByTime(300);

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("ignores another project's save", () => {
    notifySaved({ projectId: 8 });
    vi.advanceTimersByTime(300);

    expect(reload).not.toHaveBeenCalled();
  });
});
