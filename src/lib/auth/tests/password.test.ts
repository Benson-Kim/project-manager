import { describe, expect, it } from "vitest";
import {
  createConcurrencySemaphore,
  hashPassword,
  MAX_ARGON2_CONCURRENCY,
  MAX_ARGON2_QUEUE,
  MAX_PASSWORD_BYTES,
  verifyPassword,
} from "../password";
import { containsAccountIdentifier, passwordSchema } from "../password-policy";

describe("argon2id concurrency semaphore", () => {
  it("bounds active slots and queues overflow up to maxQueue before failing fast", async () => {
    expect(MAX_ARGON2_CONCURRENCY).toBeGreaterThanOrEqual(1);
    expect(MAX_ARGON2_CONCURRENCY).toBeLessThanOrEqual(3);
    expect(MAX_ARGON2_QUEUE).toBe(32);

    const sem = createConcurrencySemaphore(2, 1);
    let maxSeen = 0;
    const releases: Array<() => void> = [];
    const start = () =>
      sem.run(
        () =>
          new Promise<string>((resolve) => {
            maxSeen = Math.max(maxSeen, sem.active);
            releases.push(() => resolve("ok"));
          }),
      );

    const p1 = start();
    const p2 = start();
    const p3 = start();
    expect(sem.active).toBe(2);
    expect(sem.queued).toBe(1);

    await expect(sem.run(async () => "rejected")).rejects.toMatchObject({ code: "RATE_LIMITED" });

    releases.shift()!();
    await expect(p1).resolves.toBe("ok");
    await Promise.resolve();
    expect(sem.active).toBe(2);
    expect(sem.queued).toBe(0);

    while (releases.length > 0) releases.shift()!();
    await expect(Promise.all([p2, p3])).resolves.toEqual(["ok", "ok"]);
    expect(maxSeen).toBe(2);
    expect(sem.active).toBe(0);
  });
});

describe("argon2id hashing (STANDARDS §4)", () => {
  it("roundtrips: hash then verify", async () => {
    const hash = await hashPassword("correct horse battery staple");
    expect(hash).toMatch(/^\$argon2id\$/);
    // OWASP baseline parameters are encoded in the hash string.
    expect(hash).toContain("m=19456,t=2,p=1");
    await expect(verifyPassword(hash, "correct horse battery staple")).resolves.toBe(true);
  });

  it("rejects a wrong password", async () => {
    const hash = await hashPassword("correct horse battery staple");
    await expect(verifyPassword(hash, "wrong horse battery staple")).resolves.toBe(false);
  });

  it("returns false (not throw) on a malformed hash", async () => {
    await expect(verifyPassword("not-a-hash", "whatever")).resolves.toBe(false);
  });

  it("enforces MAX_PASSWORD_BYTES in hashPassword and verifyPassword", async () => {
    const oversized = "a".repeat(MAX_PASSWORD_BYTES + 1);
    await expect(hashPassword(oversized)).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(verifyPassword("$argon2id$stub", oversized)).resolves.toBe(false);

    // Multi-byte UTF-8 characters respect byte limits, not just string length.
    const multiByteOver = "é".repeat(MAX_PASSWORD_BYTES / 2 + 1);
    await expect(verifyPassword("$argon2id$stub", multiByteOver)).resolves.toBe(false);
  });
});

describe("password policy (min 12, no composition rules, denylist)", () => {
  it("accepts a 12+ character passphrase without special characters", () => {
    expect(passwordSchema.safeParse("just twelve chars").success).toBe(true);
  });

  it("rejects fewer than 12 characters or fewer than 12 non-space characters", () => {
    expect(passwordSchema.safeParse("elevenchars").success).toBe(false);
    expect(passwordSchema.safeParse("            ").success).toBe(false);
    expect(passwordSchema.safeParse("   short   ").success).toBe(false);
  });

  it("rejects denylisted passwords case-insensitively and after trimming", () => {
    expect(passwordSchema.safeParse("Password12345").success).toBe(false);
    expect(passwordSchema.safeParse("password12345").success).toBe(false);
    expect(passwordSchema.safeParse(" password12345 ").success).toBe(false);
  });

  it("rejects repeated and sequential patterns", () => {
    expect(passwordSchema.safeParse("aaaaaaaaaaaa").success).toBe(false);
    expect(passwordSchema.safeParse("abababababab").success).toBe(false);
    expect(passwordSchema.safeParse("123412341234").success).toBe(false);
    expect(passwordSchema.safeParse("abcdefghijkl").success).toBe(false);
    expect(passwordSchema.safeParse("zyxwvutsrqpo").success).toBe(false);
  });

  it("rejects more than 128 characters", () => {
    expect(passwordSchema.safeParse("a".repeat(129)).success).toBe(false);
  });

  it("detects account identifier tokens of length >= 3", () => {
    expect(containsAccountIdentifier("My-Alice-Passphrase-9", ["alice.smith", "Alice"])).toBe(true);
    expect(containsAccountIdentifier("harbour-lantern-quietly", ["alice.smith", "Alice"])).toBe(
      false,
    );
    // Two-character tokens are ignored to prevent noisy false positives.
    expect(containsAccountIdentifier("harbour-lantern-pm-9", ["pm", "PM"])).toBe(false);
  });
});

describe("createConcurrencySemaphore", () => {
  it("never oversubscribes maxActive across queued microtask wakeups", async () => {
    const sem = createConcurrencySemaphore(2, 10);
    let inFlight = 0;
    let peak = 0;
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((r) => {
      releaseFirst = r;
    });

    const p1 = sem.run(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await firstGate;
      inFlight -= 1;
    });
    const p2 = sem.run(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await Promise.resolve();
      inFlight -= 1;
    });
    const p3 = sem.run(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await Promise.resolve();
      inFlight -= 1;
    });

    // Schedule another synchronous runner in the same tick right as p1 resolves.
    releaseFirst();
    const p4 = sem.run(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await Promise.resolve();
      inFlight -= 1;
    });

    await Promise.all([p1, p2, p3, p4]);
    expect(peak).toBeLessThanOrEqual(2);
    expect(sem.active).toBe(0);
    expect(sem.queued).toBe(0);
  });
});
