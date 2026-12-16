import { afterEach, describe, expect, it, vi } from "vitest";
import {
  limitFor,
  MAX_TRACKED,
  resetRateLimits,
  takeSlot,
  takeUserSlot,
  trackedWindowCount,
} from "../rate-limit";

describe("rate limits (ADR-0031 sliding window + O(1) LRU)", () => {
  const configured = process.env.RATE_LIMIT_EXPORTS_PER_MINUTE;
  const configuredPasswordChanges = process.env.RATE_LIMIT_PASSWORD_CHANGES_PER_MINUTE;
  const configuredUploads = process.env.RATE_LIMIT_UPLOADS_PER_MINUTE;
  const configuredDownloads = process.env.RATE_LIMIT_DOWNLOADS_PER_MINUTE;
  const configuredAuth = process.env.RATE_LIMIT_AUTH_PER_MINUTE;

  afterEach(() => {
    resetRateLimits();
    vi.unstubAllEnvs();
    process.env.RATE_LIMIT_EXPORTS_PER_MINUTE = configured;
    process.env.RATE_LIMIT_PASSWORD_CHANGES_PER_MINUTE = configuredPasswordChanges;
    process.env.RATE_LIMIT_UPLOADS_PER_MINUTE = configuredUploads;
    process.env.RATE_LIMIT_DOWNLOADS_PER_MINUTE = configuredDownloads;
    process.env.RATE_LIMIT_AUTH_PER_MINUTE = configuredAuth;
  });

  it("enforces sliding-window limits and blocks 2x boundary bursts across minute rollovers", () => {
    const start = Math.ceil(1_700_000_000_000 / 60_000) * 60_000;
    expect(takeSlot("k", 2, start)).toEqual({ allowed: true, retryAfterSeconds: 0 });
    expect(takeSlot("k", 2, start + 59_000)).toEqual({ allowed: true, retryAfterSeconds: 0 });

    // Denied requests do not increment currCount and compute accurate Retry-After.
    const third = takeSlot("k", 2, start + 59_500);
    expect(third.allowed).toBe(false);
    expect(third.retryAfterSeconds).toBe(1);

    // At the start of the next minute, prevCount=2 still weighs 1.0, blocking boundary bursts.
    const atBoundary = takeSlot("k", 2, start + 60_000);
    expect(atBoundary.allowed).toBe(false);
    expect(atBoundary.retryAfterSeconds).toBe(30);

    // Halfway through the next minute, prevCount weight decays to 0.5 (2*0.5 = 1), allowing 1 slot.
    expect(takeSlot("k", 2, start + 90_000)).toEqual({ allowed: true, retryAfterSeconds: 0 });
    expect(takeSlot("other", 2, start + 90_000).allowed).toBe(true);

    // After a full quiet minute, the window recovers completely.
    expect(takeSlot("k", 2, start + 180_000)).toEqual({ allowed: true, retryAfterSeconds: 0 });
  });

  it("is off at 0", () => {
    for (let i = 0; i < 5; i++) expect(takeSlot("k", 0).allowed).toBe(true);
  });

  it("reads limits from the environment, falls back on invalid values, and fails closed on 0 in production", () => {
    process.env.RATE_LIMIT_EXPORTS_PER_MINUTE = "0";
    expect(limitFor("exports")).toBe(0);

    vi.stubEnv("NODE_ENV", "production");
    expect(limitFor("exports")).toBe(20);
    vi.stubEnv("ALLOW_UNLIMITED_RATE_LIMITS", "true");
    expect(limitFor("exports")).toBe(0);
    vi.unstubAllEnvs();

    delete process.env.RATE_LIMIT_EXPORTS_PER_MINUTE;
    expect(limitFor("exports")).toBe(20);
    process.env.RATE_LIMIT_EXPORTS_PER_MINUTE = "3";
    expect(limitFor("exports")).toBe(3);
    process.env.RATE_LIMIT_EXPORTS_PER_MINUTE = "many";
    expect(limitFor("exports")).toBe(20);
    process.env.RATE_LIMIT_EXPORTS_PER_MINUTE = "3.5";
    expect(limitFor("exports")).toBe(20);
    process.env.RATE_LIMIT_EXPORTS_PER_MINUTE = "-1";
    expect(limitFor("exports")).toBe(20);
  });

  it("keys a kind by user", () => {
    process.env.RATE_LIMIT_EXPORTS_PER_MINUTE = "1";
    const now = 1_700_000_000_000;
    expect(takeUserSlot("exports", 1, now).allowed).toBe(true);
    expect(takeUserSlot("exports", 1, now).allowed).toBe(false);
    expect(takeUserSlot("exports", 2, now).allowed).toBe(true);
  });

  it("provides defaults for passwordChanges, uploads, downloads, and auth", () => {
    delete process.env.RATE_LIMIT_PASSWORD_CHANGES_PER_MINUTE;
    delete process.env.RATE_LIMIT_UPLOADS_PER_MINUTE;
    delete process.env.RATE_LIMIT_DOWNLOADS_PER_MINUTE;
    delete process.env.RATE_LIMIT_AUTH_PER_MINUTE;
    expect(limitFor("passwordChanges")).toBe(5);
    expect(limitFor("calendarSignIns")).toBe(5);
    expect(limitFor("uploads")).toBe(30);
    expect(limitFor("downloads")).toBe(120);
    expect(limitFor("auth")).toBe(5);

    const now = 1_700_000_000_000;
    for (let i = 0; i < 5; i++) {
      expect(takeUserSlot("passwordChanges", 7, now).allowed).toBe(true);
    }
    expect(takeUserSlot("passwordChanges", 7, now).allowed).toBe(false);
  });

  it("bounds tracked keys at MAX_TRACKED in O(1) via LRU eviction", () => {
    const now = 1_700_000_000_000;
    for (let i = 0; i < MAX_TRACKED + 50; i++) {
      takeSlot(`lru:${i}`, 5, now);
    }
    expect(trackedWindowCount()).toBe(MAX_TRACKED);
  });
});
