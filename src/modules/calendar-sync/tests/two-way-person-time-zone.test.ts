import { beforeEach, describe, expect, it, vi } from "vitest";

const cookieStore = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      cookieStore.has(name) ? { name, value: cookieStore.get(name)! } : undefined,
  }),
}));

import { resolveTimeZone } from "@/lib/local-time";
import { personTimeZone, reportedTimeZone } from "../two-way/person-time-zone";

const ZONES = Intl.supportedValuesOf("timeZone");

describe("the time zone stored with a calendar connection", () => {
  beforeEach(() => cookieStore.clear());

  it("is the browser's own zone, wherever in the world it is", async () => {
    expect(ZONES.length).toBeGreaterThan(300);
    for (const zone of ZONES) {
      cookieStore.set("viewer-tz", encodeURIComponent(zone));
      expect(await personTimeZone()).toBe(zone);
      expect(await reportedTimeZone()).toBe(zone);
    }
  });

  it("falls back to this computer's zone when the browser has not reported one", async () => {
    expect(await personTimeZone()).toBe(resolveTimeZone());
    expect(await reportedTimeZone()).toBeNull();
  });

  it("ignores a value that is not a zone and never throws", async () => {
    for (const raw of ["Mars/Olympus_Mons", "%E0%A4%A", "UTC'; DROP TABLE x;--", "a".repeat(200)]) {
      cookieStore.set("viewer-tz", raw);
      expect(await personTimeZone()).toBe(resolveTimeZone());
      expect(await reportedTimeZone()).toBeNull();
    }
  });
});
