import { describe, expect, it } from "vitest";
import { badgeText, type LicenceView } from "../licence/licence-text";

const HOUR = 3_600_000;
const view = (over: Partial<LicenceView>): LicenceView => ({
  ok: true,
  status: "active",
  kind: "trial",
  now: 0,
  expiresAt: 5 * 24 * HOUR,
  updatesUntil: null,
  allowance: { usedMs: 0, limitMs: 112 * HOUR },
  ...over,
});

describe("licence badge", () => {
  it.each([
    [view({}), "5 days left"],
    [view({ expiresAt: HOUR }), "1 day left"],
    [view({ allowance: { usedMs: 104 * HOUR, limitMs: 112 * HOUR } }), "8 hours of use left"],
    [view({ allowance: { usedMs: 111 * HOUR, limitMs: 112 * HOUR } }), "1 hour of use left"],
    [view({ kind: "full", expiresAt: null, allowance: null }), null],
    [view({ kind: "full", expiresAt: 7 * 24 * HOUR, allowance: null }), null],
    [view({ kind: "full", expiresAt: 5 * 24 * HOUR, allowance: null }), "5 days left"],
    [view({ kind: "full", expiresAt: HOUR, allowance: null }), "1 day left"],
    [view({ status: "expired" }), "Trial ended"],
    [view({ status: "reconnect" }), "Connect to the internet"],
    [view({ status: "unlicensed", kind: null }), "Enter licence"],
    [view({ status: "off", kind: null }), null],
  ])("case %#", (input, text) => expect(badgeText(input)).toBe(text));
});
