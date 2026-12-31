import { describe, expect, it } from "vitest";
import { badgeFor, badgeText, type LicenceView } from "../licence/licence-text";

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

const used = (hours: number) => ({ usedMs: hours * HOUR, limitMs: 112 * HOUR });

describe("licence badge", () => {
  it.each([
    [view({}), "Trial: 5 days or 112 hours left"],
    [view({ expiresAt: 25 * HOUR }), "Trial: 2 days or 112 hours left"],
    [view({ expiresAt: 3 * HOUR }), "Trial: last day, 3 hours left"],
    [view({ expiresAt: 20 * HOUR, allowance: used(110) }), "Trial: last day, 2 hours left"],
    [view({ expiresAt: HOUR - 1 }), "Trial: last day, under 1 hour left"],
    [view({ allowance: used(103) }), "Trial: 5 days or 9 hours left"],
    [view({ allowance: used(104) }), "Trial: 8 hours of use left"],
    [view({ allowance: used(111) }), "Trial: 1 hour of use left"],
    [view({ allowance: used(111.5) }), "Trial: under 1 hour of use left"],
    [view({ allowance: null }), "Trial: 5 days left"],
    [view({ kind: "full", expiresAt: null, allowance: null }), null],
    [view({ kind: "free", expiresAt: null, allowance: null }), null],
    [view({ kind: "full", expiresAt: 7 * 24 * HOUR, allowance: null }), null],
    [view({ kind: "full", expiresAt: 5 * 24 * HOUR, allowance: null }), "5 days left"],
    [view({ kind: "full", expiresAt: HOUR, allowance: null }), "1 day left"],
    [view({ status: "expired" }), "Trial ended"],
    [view({ status: "expired", kind: "full" }), "Licence ended"],
    [view({ status: "reconnect" }), "Connect to the internet"],
    [view({ status: "unlicensed", kind: null }), "Enter licence"],
    [view({ status: "off", kind: null }), null],
  ])("case %#", (input, text) => expect(badgeText(input)).toBe(text));

  it.each([view({}), view({ allowance: used(111) }), view({ status: "expired" })])(
    "is read out as what it shows, then what it opens %#",
    (input) => {
      expect(badgeFor(input)?.badgeName).toBe(`${badgeText(input)}. Open licence`);
    },
  );
});
