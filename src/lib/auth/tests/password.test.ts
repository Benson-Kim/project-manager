import { describe, expect, it } from "vitest";
import { hashPassword, MAX_PASSWORD_BYTES, verifyPassword } from "../password";
import { containsAccountIdentifier, passwordSchema } from "../password-policy";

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
