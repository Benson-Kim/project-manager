import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  notifySaved,
  onOtherWindowSaved,
  parsePathnameScope,
  saveMessageSchema,
  shouldRefreshForSave,
  type SaveMessage,
} from "../cross-window";

class FakeBroadcastChannel {
  static channels = new Map<string, Set<FakeBroadcastChannel>>();
  private listeners = new Set<(event: MessageEvent) => void>();

  constructor(readonly name: string) {
    const set = FakeBroadcastChannel.channels.get(name) ?? new Set();
    set.add(this);
    FakeBroadcastChannel.channels.set(name, set);
  }

  addEventListener(_type: string, listener: (event: MessageEvent) => void) {
    this.listeners.add(listener);
  }

  removeEventListener(_type: string, listener: (event: MessageEvent) => void) {
    this.listeners.delete(listener);
  }

  postMessage(data: unknown) {
    for (const peer of FakeBroadcastChannel.channels.get(this.name) ?? []) {
      if (peer === this) continue;
      for (const listener of peer.listeners) {
        listener({ data } as MessageEvent);
      }
    }
  }
}

describe("cross-window sync scoping (ARCH-10)", () => {
  it("parses project and top-level route pathnames cleanly", () => {
    expect(parsePathnameScope("/projects/42/whiteboard")).toEqual({
      projectId: 42,
      moduleKey: "whiteboard",
    });
    expect(parsePathnameScope("/projects/42")).toEqual({
      projectId: 42,
      moduleKey: "charter",
    });
    expect(parsePathnameScope("/todo")).toEqual({
      projectId: null,
      moduleKey: "todo",
    });
    expect(parsePathnameScope("/")).toEqual({
      projectId: null,
      moduleKey: null,
    });
  });

  it("ignores autosaves from unrelated modules or projects", () => {
    const whiteboardAutosave = saveMessageSchema.parse({
      type: "saved",
      projectId: 7,
      moduleKey: "whiteboard",
      source: "autosave",
    });
    expect(shouldRefreshForSave(whiteboardAutosave, "/projects/7/whiteboard")).toBe(true);
    expect(shouldRefreshForSave(whiteboardAutosave, "/projects/7/financials/budget")).toBe(false);
    expect(shouldRefreshForSave(whiteboardAutosave, "/projects/8/whiteboard")).toBe(false);
    expect(shouldRefreshForSave(whiteboardAutosave, "/todo")).toBe(false);
  });

  it("refreshes matching project and global views on commit while ignoring other projects", () => {
    const commit = saveMessageSchema.parse({
      type: "saved",
      projectId: 7,
      moduleKey: "risks-issues",
      source: "commit",
    });
    expect(shouldRefreshForSave(commit, "/projects/7/risks-issues")).toBe(true);
    expect(shouldRefreshForSave(commit, "/projects/7/governance/reports")).toBe(true);
    expect(shouldRefreshForSave(commit, "/todo")).toBe(true);
    expect(shouldRefreshForSave(commit, "/projects/9/risks-issues")).toBe(false);
  });

  it("rejects arbitrary extra fields on the save channel", () => {
    expect(
      saveMessageSchema.safeParse({
        type: "saved",
        projectId: 7,
        moduleKey: "notes",
        source: "commit",
        secret: "not-allowed",
      }).success,
    ).toBe(false);
  });
});

describe("cross-window runtime BroadcastChannel messaging (AUD-ARCH-M7)", () => {
  beforeEach(() => {
    FakeBroadcastChannel.channels.clear();
    vi.stubGlobal("BroadcastChannel", FakeBroadcastChannel);
    vi.stubGlobal("window", { location: { pathname: "/projects/12/decisions" } });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("broadcasts scoped save events and validates peer payloads cleanly", () => {
    const received: SaveMessage[] = [];
    const unsubscribe = onOtherWindowSaved((event) => received.push(event));

    // Create a distinct sender peer to verify peer delivery vs same-channel isolation.
    const peerChannel = new FakeBroadcastChannel("pm-changes");
    notifySaved();

    // Wait — same sharedChannel is used by both notifySaved and onOtherWindowSaved in one process;
    // simulate an incoming peer message across BroadcastChannel and verify notifySaved serialization.
    peerChannel.postMessage({
      type: "saved",
      projectId: 12,
      moduleKey: "decisions",
      source: "commit",
    });
    peerChannel.postMessage("saved");
    peerChannel.postMessage({
      type: "saved",
      projectId: 12,
      moduleKey: "BAD KEY!",
      source: "commit",
    });
    peerChannel.postMessage({ unexpected: true });

    expect(received).toEqual([
      { type: "saved", projectId: 12, moduleKey: "decisions", source: "commit" },
      { type: "saved", projectId: null, moduleKey: null, source: "commit" },
    ]);

    unsubscribe();
    peerChannel.postMessage("saved");
    expect(received).toHaveLength(2);
  });

  it("derives scope from window.location.pathname and drops invalid explicit moduleKey", () => {
    const spy = vi.fn();
    const peer = new FakeBroadcastChannel("pm-changes");
    peer.addEventListener("message", (ev) => spy(ev.data));

    notifySaved();
    expect(spy).toHaveBeenCalledWith({
      type: "saved",
      projectId: 12,
      moduleKey: "decisions",
      source: "commit",
    });

    notifySaved({ moduleKey: "invalid module!" });
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
