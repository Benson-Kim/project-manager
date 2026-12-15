import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  nextDecision,
  startEditSession,
  type PageEvents,
} from "../components/edit-session-controller";
import { HEARTBEAT_MS, type EditMode, type PresenceUser } from "../schemas/edit-session";

function pageEvents() {
  const target = new EventTarget();
  const events: PageEvents = {
    addEventListener: (type, listener) => target.addEventListener(type, listener),
    removeEventListener: (type, listener) => target.removeEventListener(type, listener),
  };
  const fire = (type: "pagehide" | "pageshow") => target.dispatchEvent(new Event(type));
  return { events, fire };
}

const ann: PresenceUser = { userId: 4, name: "Ann Lee", mode: "edit" };

function setUp(answer: PresenceUser[] | null = [ann]) {
  const beat = vi.fn<(mode: EditMode) => Promise<PresenceUser[] | null>>(() =>
    Promise.resolve(answer),
  );
  const release = vi.fn();
  const onPresence = vi.fn();
  const { events, fire } = pageEvents();
  let mode: EditMode = "edit";
  const handle = startEditSession({
    transport: { beat, release },
    mode: () => mode,
    onPresence,
    events,
  });
  return { beat, release, onPresence, fire, handle, setMode: (next: EditMode) => (mode = next) };
}

describe("an open editor's heartbeat", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("beats at once, then every 15 seconds", async () => {
    const { beat, handle } = setUp();
    expect(HEARTBEAT_MS).toBe(15_000);
    expect(beat).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(HEARTBEAT_MS - 1);
    expect(beat).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(beat).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(HEARTBEAT_MS * 2);
    expect(beat).toHaveBeenCalledTimes(4);
    handle.stop();
  });

  it("reports the mode as it is when each beat goes", async () => {
    const { beat, handle, setMode } = setUp();
    setMode("view");
    await vi.advanceTimersByTimeAsync(HEARTBEAT_MS);
    expect(beat.mock.calls.map(([mode]) => mode)).toEqual(["edit", "view"]);
    handle.stop();
  });

  it("passes on who else is there, and keeps quiet when a beat did not get through", async () => {
    const { onPresence, handle } = setUp();
    await vi.advanceTimersByTimeAsync(0);
    expect(onPresence).toHaveBeenCalledWith([ann]);
    handle.stop();

    const failing = setUp(null);
    await vi.advanceTimersByTimeAsync(0);
    expect(failing.onPresence).not.toHaveBeenCalled();
    failing.handle.stop();
  });

  it("releases as the page goes, stays quiet while it is away, and beats again when it returns", async () => {
    const { beat, release, fire, handle } = setUp();
    fire("pagehide");
    expect(release).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(HEARTBEAT_MS * 3);
    expect(beat).toHaveBeenCalledTimes(1);
    fire("pageshow");
    expect(beat).toHaveBeenCalledTimes(2);
    handle.stop();
  });

  it("stops on unmount: released once, no more beats, the page's events let go", async () => {
    const { beat, release, fire, onPresence, handle } = setUp();
    handle.stop();
    expect(release).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(HEARTBEAT_MS * 4);
    expect(beat).toHaveBeenCalledTimes(1);
    fire("pagehide");
    fire("pageshow");
    handle.stop();
    expect(release).toHaveBeenCalledTimes(1);
    expect(beat).toHaveBeenCalledTimes(1);
    expect(onPresence).not.toHaveBeenCalled();
  });

  it("does not release twice when the page went first", () => {
    const { release, fire, handle } = setUp();
    fire("pagehide");
    handle.stop();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("drops an answer that arrives after it stopped", async () => {
    let answer: (others: PresenceUser[]) => void = () => undefined;
    const onPresence = vi.fn();
    const { events } = pageEvents();
    const handle = startEditSession({
      transport: {
        beat: () => new Promise((resolve) => (answer = resolve)),
        release: vi.fn(),
      },
      mode: () => "edit",
      onPresence,
      events,
    });
    handle.stop();
    answer([ann]);
    await vi.advanceTimersByTimeAsync(0);
    expect(onPresence).not.toHaveBeenCalled();
  });

  it("beats at once on request without moving the regular beat", async () => {
    const { beat, handle } = setUp();
    await vi.advanceTimersByTimeAsync(5_000);
    handle.beatNow();
    expect(beat).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(HEARTBEAT_MS - 5_000);
    expect(beat).toHaveBeenCalledTimes(3);
    handle.stop();
  });
});

describe("whether the editor opens for editing", () => {
  const viewer: PresenceUser = { userId: 5, name: "Bo", mode: "view" };

  it("edits when nobody else is editing as it opens", () => {
    expect(nextDecision("pending", [])).toBe("edit");
    expect(nextDecision("pending", [viewer])).toBe("edit");
  });

  it("advises viewing when someone else is already editing", () => {
    expect(nextDecision("pending", [viewer, ann])).toBe("advised");
  });

  it("lifts the advice once they leave", () => {
    expect(nextDecision("advised", [ann])).toBe("advised");
    expect(nextDecision("advised", [viewer])).toBe("edit");
  });

  it("never takes the editor from someone already editing when another arrives", () => {
    expect(nextDecision("edit", [ann])).toBe("edit");
  });
});
