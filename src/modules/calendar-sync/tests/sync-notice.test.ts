import { describe, expect, it } from "vitest";
import { messages } from "@/lib/messages";
import { calendarConnect, calendarSyncFaults } from "@/lib/messages/calendar";
import { connectionLine, connectNotice, syncNotice } from "../components/sync-notice";
import { CONNECT_OUTCOMES, connectOutcomePath, readConnectOutcome } from "../connect-outcome";

const M = messages.calendarSync.twoWay;
const two = [
  { todoItemId: 4, occursAt: null },
  { todoItemId: 5, occursAt: "2026-12-14T09:00:00" },
];

describe("syncNotice", () => {
  it("counts the to-dos moved back because both sides changed", () => {
    expect(syncNotice({ state: "synced", movedBack: two }, "x")).toEqual({
      tone: "success",
      text: M.synced,
      movedBack: 2,
    });
  });

  it("says a partial sync finishes next time", () => {
    expect(syncNotice({ state: "partial", movedBack: [] }, "x")).toMatchObject({
      text: M.partial,
      movedBack: 0,
    });
  });

  it("asks to connect again in the connection's own words", () => {
    expect(syncNotice({ state: "reconnect" }, "Connect the calendar again.")).toEqual({
      tone: "error",
      text: "Connect the calendar again.",
    });
  });

  it("says sync is not set up rather than failing", () => {
    expect(syncNotice({ state: "not-set-up" }, "x")).toEqual({ tone: "error", text: M.notSetUp });
  });

  it("says a calendar connected on another computer has to be connected again", () => {
    const text = calendarConnect.setUpElsewhere;
    expect(syncNotice({ state: "elsewhere" }, "x")).toEqual({ tone: "error", text });
  });

  it.each([
    ["busy", "Outlook is busy. Sync will try again."],
    ["unreachable", "Could not reach the calendar. Sync will try again."],
    ["setup", "Outlook sync is not working in this version. Your connection is kept."],
    ["refused", "Outlook did not allow this. Your account or organisation may block it."],
  ] as const)("says what stopped a sync: %s", (state, text) => {
    expect(syncNotice({ state, provider: "microsoft" }, "x")).toEqual({ tone: "error", text });
  });

  it("says that some changes were refused, still counting those moved back", () => {
    const left = { why: "someRefused", provider: "google" } as const;
    const result = { state: "partial", movedBack: two, left } as const;
    expect(syncNotice(result, "x")).toEqual({
      tone: "error",
      text: calendarSyncFaults.someRefused("Google Calendar"),
      movedBack: 2,
    });
  });

  it("keeps the both-sides wording", () => {
    expect(M.movedBack).toBe("Moved back: changed in both places");
  });
});

describe("connectionLine", () => {
  const healthy = {
    provider: "google",
    status: "active",
    lastErrorKind: null,
    lastSync: "2026-12-14T09:05:00.000Z",
    reachable: true,
  } as const;

  it("shows when a working calendar last synced", () => {
    expect(connectionLine(healthy, true)).toMatchObject({ tone: "muted" });
    expect(connectionLine(healthy, true).text).toContain("2026-12-14");
    expect(connectionLine({ ...healthy, lastSync: null }, true).text).toBe(M.neverSynced);
  });

  it("says a calendar that keeps failing is failing, and when it last worked", () => {
    const failing = { ...healthy, status: "error" } as const;
    const line = connectionLine(failing, true);
    expect(line.tone).toBe("error");
    expect(line.text).toContain("Sync keeps failing.");
    expect(line.text).toContain("2026-12-14");
    expect(connectionLine({ ...failing, lastSync: null }, true).text).toBe(M.failing(null));
  });

  it("asks to connect again when the sign-in was refused", () => {
    const refused = { ...healthy, status: "reconnect", lastErrorKind: "busy" } as const;
    const asks = { tone: "error", text: M.reconnect, action: "connectAgain" };
    expect(connectionLine(refused, true)).toEqual(asks);
  });

  it("offers the button its own line asks for", () => {
    expect(connectionLine(healthy, true).action).toBe("syncNow");
    expect(connectionLine({ ...healthy, lastErrorKind: "busy" }, true).action).toBe("syncNow");
    expect(connectionLine({ ...healthy, lastErrorKind: "signin" }, true)).toEqual({
      tone: "error",
      text: M.reconnect,
      action: "connectAgain",
    });
  });

  it("asks to connect again for a sign-in saved on another computer", () => {
    for (const status of ["active", "error", "reconnect"] as const) {
      expect(connectionLine({ ...healthy, status, reachable: false }, true)).toEqual({
        tone: "error",
        text: calendarConnect.setUpElsewhere,
        action: "connectAgain",
      });
    }
  });

  it("words the stored kind of fault before saying that sync keeps failing", () => {
    for (const status of ["active", "error"] as const) {
      expect(connectionLine({ ...healthy, status, lastErrorKind: "setup" }, true)).toMatchObject({
        tone: "error",
        text: calendarSyncFaults.setup("Google Calendar"),
      });
    }
    expect(connectionLine({ ...healthy, lastErrorKind: "unreachable" }, true).text).toBe(
      calendarSyncFaults.unreachable,
    );
  });

  it("does not look healthy when this version cannot sync it", () => {
    expect(connectionLine(healthy, false)).toMatchObject({ tone: "error", text: M.notSetUp });
  });
});

describe("connectNotice", () => {
  it("shows success only for a connected calendar", () => {
    expect(connectNotice("connected")).toEqual({ tone: "success", text: M.connected });
    expect(connectNotice("connected-other")).toEqual({
      tone: "success",
      text: calendarConnect.otherAccountConnected,
    });
    for (const outcome of CONNECT_OUTCOMES.filter((o) => !o.startsWith("connected"))) {
      expect(connectNotice(outcome)?.tone).toBe("error");
    }
  });

  it("gives each failed sign-in its own message", () => {
    expect(connectNotice("refused")?.text).toBe(M.connectRefused);
    expect(connectNotice("expired")?.text).toBe(M.connectExpired);
    expect(connectNotice("unavailable")?.text).toBe(M.connectUnavailable);
    expect(connectNotice("not-set-up")?.text).toBe(M.notSetUp);
  });

  it("shows nothing when there is no outcome", () => {
    expect(connectNotice(null)).toBeNull();
  });
});

describe("readConnectOutcome", () => {
  it("reads every outcome the return path can carry", () => {
    for (const outcome of CONNECT_OUTCOMES) {
      const query = new URL(connectOutcomePath(outcome), "http://x").searchParams.get("calendar");
      expect(readConnectOutcome(query)).toBe(outcome);
    }
  });

  it("ignores anything else in the address", () => {
    expect(readConnectOutcome("Connected")).toBeNull();
    expect(readConnectOutcome("<b>connected</b>")).toBeNull();
    expect(readConnectOutcome("")).toBeNull();
    expect(readConnectOutcome(undefined)).toBeNull();
    expect(readConnectOutcome(["connected", "refused"])).toBeNull();
  });
});
