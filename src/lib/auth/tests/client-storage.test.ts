import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { clearPendingCrossLinkMock, clearCanvasHistoriesMock } = vi.hoisted(() => ({
  clearPendingCrossLinkMock: vi.fn(),
  clearCanvasHistoriesMock: vi.fn(),
}));

vi.mock("@/modules/cross-links/components/pending-link-storage", () => ({
  clearPendingCrossLink: clearPendingCrossLinkMock,
}));

vi.mock("@/modules/requirements/canvas/history-store", () => ({
  clearCanvasHistories: clearCanvasHistoriesMock,
}));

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
  beforeEach(() => {
    clearPendingCrossLinkMock.mockReset();
    clearCanvasHistoriesMock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("clears cross-link, canvas history, and all session-bound storage keys while keeping unrelated prefs", () => {
    const sessionStorage = createMemoryStorage({
      "pm:cross-link-return:v1": "/projects/1",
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
    });

    vi.stubGlobal("window", { sessionStorage, localStorage });

    clearClientSessionState();

    expect(clearPendingCrossLinkMock).toHaveBeenCalledTimes(1);
    expect(clearCanvasHistoriesMock).toHaveBeenCalledTimes(1);

    expect(sessionStorage.getItem("pm:cross-link-return:v1")).toBeNull();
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
  });

  it("continues clearing remaining keys if one storage backend throws", () => {
    const failingSessionStorage = {
      get length() {
        throw new Error("blocked");
      },
      clear: vi.fn(),
      getItem: vi.fn(() => null),
      key: vi.fn(() => null),
      removeItem: vi.fn(() => {
        throw new Error("blocked");
      }),
      setItem: vi.fn(),
    } as unknown as Storage;
    const localStorage = createMemoryStorage({
      "pm:lastActivity": "1700000000000",
      "wbs-chart:5": "{}",
    });

    vi.stubGlobal("window", { sessionStorage: failingSessionStorage, localStorage });

    expect(() => clearClientSessionState()).not.toThrow();
    expect(localStorage.getItem("pm:lastActivity")).toBeNull();
    expect(localStorage.getItem("wbs-chart:5")).toBeNull();
  });
});
