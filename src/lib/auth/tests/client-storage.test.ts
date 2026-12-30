import { afterEach, describe, expect, it, vi } from "vitest";
import { clearClientSessionState } from "../client-storage";

function createMemoryStorage(initial: Record<string, string>): Storage {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

describe("clearClientSessionState", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("clears cross-link, canvas history, and all session-bound storage keys while keeping unrelated prefs", () => {
    const posted: Array<{ channel: string; msg: unknown }> = [];
    class FakeBroadcastChannel {
      constructor(public readonly name: string) {}
      postMessage(msg: unknown) {
        posted.push({ channel: this.name, msg });
      }
      close() {}
    }

    const sessionStorage = createMemoryStorage({
      "pm:pending-cross-link:v1": '{"moduleKey":"notes"}',
      "pm:cross-link-return:v1": "/projects/1",
      "pm:canvas-history:v1:1:2": '{"undos":[]}',
      "todo-alarms-announced": '["1"]',
      "pm.quickCalculator": "42",
      "wbs-collapsed:12": "true",
      "wbs-chart:12": '{"zoom":1}',
      "unrelated-session-key": "keep",
    });
    const localStorage = createMemoryStorage({
      "pm.quickCalculator": "99",
      "pm:lastActivity": "1700000000000",
      "wbs-collapsed:99": "false",
      "wbs-chart:99": '{"pan":0}',
      theme: "dark",
      "pm:section-seen": '{"users":{}}',
    });

    vi.stubGlobal("BroadcastChannel", FakeBroadcastChannel);
    vi.stubGlobal("window", { sessionStorage, localStorage });

    clearClientSessionState();

    expect(posted).toEqual([{ channel: "pm-pending-cross-link", msg: { type: "clear" } }]);

    expect(sessionStorage.getItem("pm:pending-cross-link:v1")).toBeNull();
    expect(sessionStorage.getItem("pm:cross-link-return:v1")).toBeNull();
    expect(sessionStorage.getItem("pm:canvas-history:v1:1:2")).toBeNull();
    expect(sessionStorage.getItem("todo-alarms-announced")).toBeNull();
    expect(sessionStorage.getItem("pm.quickCalculator")).toBeNull();
    expect(sessionStorage.getItem("wbs-collapsed:12")).toBeNull();
    expect(sessionStorage.getItem("wbs-chart:12")).toBeNull();
    expect(sessionStorage.getItem("unrelated-session-key")).toBe("keep");

    expect(localStorage.getItem("pm.quickCalculator")).toBeNull();
    expect(localStorage.getItem("pm:lastActivity")).toBeNull();
    expect(localStorage.getItem("wbs-collapsed:99")).toBeNull();
    expect(localStorage.getItem("wbs-chart:99")).toBeNull();
    expect(localStorage.getItem("theme")).toBe("dark");
    expect(localStorage.getItem("pm:section-seen")).toBe('{"users":{}}');
  });

  it("continues clearing remaining keys if one storage backend throws", () => {
    const localStorage = createMemoryStorage({
      "pm:lastActivity": "1700000000000",
      "wbs-collapsed:1": "true",
    });
    vi.stubGlobal("window", {
      get sessionStorage() {
        throw new Error("blocked");
      },
      localStorage,
    });

    expect(() => clearClientSessionState()).not.toThrow();
    expect(localStorage.getItem("pm:lastActivity")).toBeNull();
    expect(localStorage.getItem("wbs-collapsed:1")).toBeNull();
  });
});
