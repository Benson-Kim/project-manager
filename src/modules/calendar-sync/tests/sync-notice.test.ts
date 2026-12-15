import { describe, expect, it } from "vitest";
import { messages } from "@/lib/messages";
import { connectNotice, syncNotice } from "../components/sync-notice";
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

  it("says a calendar connected on another computer syncs from there", () => {
    expect(syncNotice({ state: "elsewhere" }, "x")).toEqual({ tone: "error", text: M.elsewhere });
  });

  it("keeps the both-sides wording", () => {
    expect(M.movedBack).toBe("Moved back: changed in both places");
  });
});

describe("connectNotice", () => {
  it("shows success only for a connected calendar", () => {
    expect(connectNotice("connected")).toEqual({ tone: "success", text: M.connected });
    for (const outcome of CONNECT_OUTCOMES.filter((o) => o !== "connected")) {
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
