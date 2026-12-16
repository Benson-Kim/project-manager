import { beforeEach, describe, expect, it, vi } from "vitest";
import { execProc } from "@/tests/db-mock";

vi.mock("@/lib/db", () => import("@/tests/db-mock"));

import { hashFeedToken, isFeedTokenShape } from "../feed-token";
import {
  createCalendarFeed,
  getCalendarFeed,
  resolveCalendarFeed,
  revokeCalendarFeed,
} from "../repository/calendar-feed";

const row = {
  CreatedAtUtc: new Date("2026-12-11T08:00:00Z"),
  LastUsedAtUtc: null,
};

const hexHash = (token: string) => hashFeedToken(token).toString("hex");

describe("calendar feed repository", () => {
  beforeEach(() => execProc.mockReset());

  it("creates a link: a 43-character token, and only its hash goes to the database", async () => {
    execProc.mockResolvedValue([row]);
    const { token, feed } = await createCalendarFeed(7, "Africa/Nairobi");
    expect(isFeedTokenShape(token)).toBe(true);
    expect(execProc).toHaveBeenCalledWith("usp_CalendarFeed_Create", {
      ActorUserId: 7,
      TokenHash: hexHash(token),
      TimeZone: "Africa/Nairobi",
    });
    expect(JSON.stringify(execProc.mock.calls)).not.toContain(token);
    expect(feed).toEqual({ createdAt: "2026-12-11T08:00:00.000Z", lastUsedAt: null });
  });

  it("gives a new token each time", async () => {
    execProc.mockResolvedValue([row]);
    const a = await createCalendarFeed(7, "UTC");
    const b = await createCalendarFeed(7, "UTC");
    expect(a.token).not.toBe(b.token);
  });

  it("reads the live link, or none", async () => {
    execProc.mockResolvedValueOnce([row]).mockResolvedValueOnce([]);
    expect(await getCalendarFeed(7)).toEqual({
      createdAt: "2026-12-11T08:00:00.000Z",
      lastUsedAt: null,
    });
    expect(await getCalendarFeed(7)).toBeNull();
  });

  it("turns the link off", async () => {
    execProc.mockResolvedValue([]);
    await revokeCalendarFeed(7);
    expect(execProc).toHaveBeenCalledWith("usp_CalendarFeed_Revoke", { ActorUserId: 7 });
  });

  it("resolves a token by its hash", async () => {
    const token = "A".repeat(43);
    execProc.mockResolvedValue([{ UserId: 7, TimeZone: "Africa/Nairobi" }]);
    expect(await resolveCalendarFeed(token)).toEqual({ userId: 7, timeZone: "Africa/Nairobi" });
    expect(execProc).toHaveBeenCalledWith("usp_CalendarFeed_Resolve", {
      TokenHash: hexHash(token),
    });
  });

  it("answers no one for an unknown token, and never asks the database about a malformed one", async () => {
    execProc.mockResolvedValue([]);
    expect(await resolveCalendarFeed("B".repeat(43))).toBeNull();
    execProc.mockReset();
    for (const bad of ["", "short", "A".repeat(44), "A".repeat(42) + "/", "../" + "A".repeat(40)])
      expect(await resolveCalendarFeed(bad)).toBeNull();
    expect(execProc).not.toHaveBeenCalled();
  });
});
