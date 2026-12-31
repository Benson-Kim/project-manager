import { describe, expect, it } from "vitest";
import { consentChoices, nameAllowed } from "../licence/consent";
import {
  helpText,
  reasonText,
  statusText,
  supportText,
  updateNotIncludedText,
  type LicenceView,
} from "../licence/licence-text";

/** A local time, so the dates read the same in every time zone. */
const local = (y: number, m: number, d: number, h = 12, min = 0) =>
  new Date(y, m - 1, d, h, min).getTime();

describe("updateNotIncludedText", () => {
  it("names the version and the last day of included updates", () => {
    expect(updateNotIncludedText("1.0.30", local(2027, 11, 17, 0, 30))).toBe(
      "Modulus 1.0.30 is not in your licence, which covers updates released until 2027-11-17.",
    );
  });
});

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = local(2026, 11, 17);
const view = (over: Partial<LicenceView>): LicenceView => ({
  ok: true,
  status: "active",
  kind: "trial",
  expiresAt: null,
  updatesUntil: null,
  now: NOW,
  ...over,
});
const used = (hours: number) => ({ usedMs: hours * HOUR, limitMs: 112 * HOUR });
const ENDS = local(2026, 12, 1, 16, 30);
const trial = (left: number, hoursUsed = 0) =>
  view({ expiresAt: ENDS, now: ENDS - left, allowance: used(hoursUsed) });

describe("licence status text", () => {
  it.each([
    [
      trial(14 * DAY),
      "Trial: 14 days or 112 hours of use left, whichever ends first. Ends 2026-12-01 16:30.",
    ],
    [
      trial(13 * DAY + 1, 111),
      "Trial: 14 days or 1 hour of use left, whichever ends first. Ends 2026-12-01 16:30.",
    ],
    [
      trial(2 * DAY, 111.5),
      "Trial: 2 days or under 1 hour of use left, whichever ends first. Ends 2026-12-01 16:30.",
    ],
    [trial(DAY, 100), "Trial: last day, with 12 hours of use left. Ends 2026-12-01 16:30."],
    [view({ expiresAt: ENDS, now: ENDS - 3 * DAY }), "Trial: 3 days left. Ends 2026-12-01 16:30."],
  ])("counts a trial down %#", (state, text) => {
    expect(statusText(state)).toBe(text);
  });

  it("ignores the PC clock", () => {
    const state = view({ expiresAt: Date.now() + 2 * DAY, now: Date.now() - 30 * DAY });
    expect(statusText(state)).toContain("Trial: 32 days left.");
  });

  it("says which of the two limits ended a trial", () => {
    const ended = { status: "expired", expiresAt: ENDS } as const;
    expect(statusText(view({ ...ended, now: ENDS, allowance: used(10) }))).toBe(
      "Your trial ended on 2026-12-01 16:30. You can still view and export your work.",
    );
    expect(statusText(view({ ...ended, now: ENDS - DAY, allowance: used(112) }))).toBe(
      "Your trial's hours of use are used up. You can still view and export your work.",
    );
  });

  it.each([
    [
      view({ kind: "full", updatesUntil: local(2027, 11, 17) }),
      "Licensed. Updates until 2027-11-17.",
    ],
    [
      view({ kind: "free", updatesUntil: local(2027, 11, 17) }),
      "Free licence. Updates until 2027-11-17.",
    ],
    [view({ kind: "full" }), "Licensed."],
    [
      view({ kind: "full", expiresAt: local(2027, 1, 23) }),
      "Subscription active. This PC must go online by 2027-01-23 to renew it.",
    ],
    [
      view({ kind: "full", expiresAt: NOW + 5 * DAY }),
      "Subscription: 5 days left. This PC must go online by 2026-11-22 to renew it.",
    ],
    [
      view({ status: "expired", kind: "full" }),
      "Your licence has ended. You can still view and export your work.",
    ],
    [view({ status: "unlicensed", kind: null }), "Start a trial, or enter a licence code."],
    [view({ status: "off", kind: null }), ""],
  ])("describes %j", (state, text) => {
    expect(statusText(state)).toBe(text);
  });

  it("keeps view and export in the reconnect text", () => {
    expect(statusText(view({ status: "reconnect" }))).toContain("view and export");
  });

  it("says whom to ask only when a trial or licence has ended or never started", () => {
    const ask = "Ask the person who looks after Modulus for a licence code.";
    expect(helpText(view({ status: "expired" }))).toBe(ask);
    expect(helpText(view({ status: "unlicensed", kind: null }))).toBe(ask);
    expect(helpText(view({ status: "reconnect" }))).toBeNull();
    expect(helpText(view({ expiresAt: NOW + DAY }))).toBeNull();
  });

  it("gives support the start of the two ids and the version", () => {
    expect(supportText("1.0.40", { licence: "abcd1234", pc: "9f8e7d6c" })).toBe(
      "Support: licence abcd1234, PC 9f8e7d6c, version 1.0.40",
    );
    expect(supportText("1.0.40", { licence: null, pc: "9f8e7d6c" })).toBe(
      "Support: PC 9f8e7d6c, version 1.0.40",
    );
    expect(supportText("1.0.40")).toBe("Support: version 1.0.40");
  });
});

describe("licence reason text", () => {
  it.each([
    ["offline", "Couldn't reach the licence service. Check the connection and try again."],
    ["failed", "That didn't work. Try again in a moment."],
    ["invalid_code", "That code didn't work."],
    ["invalid_input", "That code didn't work."],
    ["invalid_email", "Enter a full email address."],
    ["rate_limited", "Too many tries. Wait a few minutes."],
    ["too_soon", "Wait a moment, then try again."],
    ["already_licensed", "This PC already has a licence."],
    ["unknown_licence", "The licence service does not recognise this licence. Contact support."],
    [
      "trial_used",
      "A trial has already been used with this email or this PC. Enter a licence code instead.",
    ],
    ["mail_unavailable", "The email could not be sent. Try again in a few minutes."],
    ["noMachine", "This PC could not be identified, so changes are paused. Restart Modulus."],
    ["startFailed", "The licence could not be read, so changes are paused. Restart Modulus."],
    ["forbidden", "Something went wrong."],
    ["anything-else", "Something went wrong."],
  ])("maps %s", (reason, text) => {
    expect(reasonText(reason)).toBe(text);
  });
});

describe("feedback consent", () => {
  const form = { testimonial: false, named: false, quote: "", displayName: "" };

  it("allows the name tick only with a ticked, non-empty quote", () => {
    expect(nameAllowed({ testimonial: false, quote: "Great" })).toBe(false);
    expect(nameAllowed({ testimonial: true, quote: "   " })).toBe(false);
    expect(nameAllowed({ testimonial: true, quote: "Great" })).toBe(true);
  });

  it("withdraws both consents when both are unticked", () => {
    expect(consentChoices({ ...form, quote: "old", displayName: "Old" })).toEqual({
      choices: [
        { kind: "testimonial", granted: false, quote: "", displayName: null },
        { kind: "name", granted: false, quote: "", displayName: null },
      ],
    });
  });

  it("grants the two consents separately", () => {
    expect(
      consentChoices({ testimonial: true, named: false, quote: " Great ", displayName: "Ann" }),
    ).toEqual({
      choices: [
        { kind: "testimonial", granted: true, quote: "Great", displayName: null },
        { kind: "name", granted: false, quote: "", displayName: null },
      ],
    });
    expect(
      consentChoices({ testimonial: true, named: true, quote: "Great", displayName: " Ann " }),
    ).toEqual({
      choices: [
        { kind: "testimonial", granted: true, quote: "Great", displayName: null },
        { kind: "name", granted: true, quote: "", displayName: "Ann" },
      ],
    });
  });

  it("never grants the name without a quote", () => {
    const result = consentChoices({
      testimonial: false,
      named: true,
      quote: "",
      displayName: "Ann",
    });
    expect(result).toEqual({
      choices: [
        { kind: "testimonial", granted: false, quote: "", displayName: null },
        { kind: "name", granted: false, quote: "", displayName: null },
      ],
    });
  });

  it.each([
    [{ ...form, testimonial: true }, "Write the words you're happy for us to quote."],
    [{ ...form, testimonial: true, quote: "Great", named: true }, "Enter the name to show."],
  ])("refuses an incomplete form %j", (input, error) => {
    expect(consentChoices(input)).toEqual({ error });
  });
});
