import { describe, expect, it } from "vitest";
import { CalendarError } from "../two-way/calendar-port";
import { instantToWall, knownTimeZone, wallToInstant } from "../two-way/wall-clock";

const MINUTE = 60_000;
const WEEK = 7 * 86_400_000;
const YEAR_START = Date.parse("2026-01-01T00:00:00Z");
const zones = Intl.supportedValuesOf("timeZone");

const wallOf = (at: number, zone: string) => instantToWall(new Date(at).toISOString(), zone);
const offsetAt = (at: number, zone: string) => Date.parse(`${wallOf(at, zone)}:00Z`) - at;
const toWall = (ms: number) => new Date(ms).toISOString().slice(0, 16);

function transitions(zone: string): number[] {
  const found: number[] = [];
  for (let week = 0; week < 53; week += 1) {
    let low = YEAR_START + week * WEEK;
    let high = low + WEEK;
    if (offsetAt(low, zone) === offsetAt(high, zone)) continue;
    while (high - low > MINUTE) {
      const mid = low + Math.floor((high - low) / 2 / MINUTE) * MINUTE;
      if (offsetAt(mid, zone) === offsetAt(low, zone)) low = mid;
      else high = mid;
    }
    found.push(high);
  }
  return found;
}

describe("wall clock in every time zone", () => {
  it("places a to-do time correctly in zones with unusual offsets", () => {
    const cases: Array<[string, string, string]> = [
      ["Africa/Nairobi", "2026-12-14T09:00", "2026-12-14T06:00:00.000Z"],
      ["Asia/Kolkata", "2026-07-01T09:00", "2026-07-01T03:30:00.000Z"],
      ["Asia/Kathmandu", "2026-07-01T09:00", "2026-07-01T03:15:00.000Z"],
      ["America/St_Johns", "2026-01-15T09:00", "2026-01-15T12:30:00.000Z"],
      ["Pacific/Chatham", "2026-01-15T09:00", "2026-01-14T19:15:00.000Z"],
      ["Australia/Lord_Howe", "2026-01-15T09:00", "2026-01-14T22:00:00.000Z"],
      ["Australia/Lord_Howe", "2026-07-01T09:00", "2026-06-30T22:30:00.000Z"],
      ["Pacific/Kiritimati", "2026-07-01T09:00", "2026-06-30T19:00:00.000Z"],
      ["Pacific/Pago_Pago", "2026-07-01T09:00", "2026-07-01T20:00:00.000Z"],
      ["America/Los_Angeles", "2026-07-01T09:00", "2026-07-01T16:00:00.000Z"],
      ["America/Sao_Paulo", "2026-01-15T09:00", "2026-01-15T12:00:00.000Z"],
      ["Europe/London", "2026-03-29T01:30", "2026-03-29T01:30:00.000Z"],
    ];
    for (const [zone, wall, instant] of cases) {
      expect(wallToInstant(wall, zone), zone).toBe(instant);
      if (wall !== "2026-03-29T01:30") expect(instantToWall(instant, zone), zone).toBe(wall);
    }
  });

  it("handles every clock change of 2026 in every zone the runtime knows", () => {
    expect(zones.length).toBeGreaterThan(300);
    const failures: string[] = [];
    let changes = 0;
    for (const zone of zones) {
      for (const at of transitions(zone)) {
        changes += 1;
        const before = offsetAt(at - MINUTE, zone);
        const after = offsetAt(at, zone);
        const low = at + Math.min(before, after);
        const high = at + Math.max(before, after);
        for (
          let wall = low - MINUTE;
          wall <= high;
          wall += Math.max(1, Math.floor((high - low) / MINUTE / 4)) * MINUTE
        ) {
          const expected = new Date(wall - before).toISOString();
          const actual = wallToInstant(toWall(wall), zone);
          if (actual !== expected)
            failures.push(`${zone} ${toWall(wall)}: ${actual} not ${expected}`);
        }
      }
    }
    expect(changes).toBeGreaterThan(100);
    expect(failures).toEqual([]);
  }, 60_000);

  it("round-trips any minute of the year in every zone", () => {
    const failures: string[] = [];
    let seed = 20261211;
    for (const zone of zones) {
      for (let sample = 0; sample < 24; sample += 1) {
        seed = (seed * 1103515245 + 12345) % 2147483648;
        const at = YEAR_START + (seed % (365 * 24 * 60)) * MINUTE;
        const wall = wallOf(at, zone);
        const back = Date.parse(wallToInstant(wall, zone));
        if (back > at || wallOf(back, zone) !== wall) failures.push(`${zone} ${wall}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it("finds the zone a calendar names, with or without a path in front", () => {
    expect(knownTimeZone("Asia/Kathmandu")).toBe("Asia/Kathmandu");
    expect(knownTimeZone("/vendor/20050126_1/America/New_York")).toBe("America/New_York");
    expect(knownTimeZone("Nowhere Standard Time")).toBeNull();
  });

  it("refuses an unknown zone and an impossible time", () => {
    expect(() => wallToInstant("2026-12-14T09:00", "Not/AZone")).toThrow(CalendarError);
    expect(() => wallToInstant("2026-02-30T09:00", "Africa/Nairobi")).toThrow(CalendarError);
    expect(() => wallToInstant("tomorrow", "Africa/Nairobi")).toThrow(CalendarError);
  });
});
