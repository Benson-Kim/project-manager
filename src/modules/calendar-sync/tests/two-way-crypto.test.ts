import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  openPending,
  PENDING_TTL_MS,
  PendingAuthorizationError,
  sealPending,
} from "../two-way/pending-authorization";
import { createPkcePair, pkceChallenge, sameToken } from "../two-way/pkce";
import { providerReady, readCalendarSyncConfig } from "../two-way/sync-config";
import {
  createTokenCipher,
  parseTokenKey,
  SEALED_MIN_BYTES,
  SealedValueError,
} from "../two-way/token-crypto";

const freshKey = () => randomBytes(32);
const owner = { userId: 7, purpose: "refresh:google" };

describe("calendar token sealing", () => {
  it("hashes a value the same way under one key, and another way under any other", () => {
    const key = freshKey();
    const hash = createTokenCipher(key).fingerprint("pat@example.com");
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(createTokenCipher(key).fingerprint("pat@example.com")).toBe(hash);
    expect(createTokenCipher(key).fingerprint("sam@example.com")).not.toBe(hash);
    expect(createTokenCipher(freshKey()).fingerprint("pat@example.com")).not.toBe(hash);
  });

  it("round-trips and never stores the plain value", () => {
    const cipher = createTokenCipher(freshKey());
    const plain = randomBytes(24).toString("hex");
    const sealed = cipher.seal(plain, owner);
    expect(sealed.length).toBeGreaterThanOrEqual(SEALED_MIN_BYTES);
    expect(sealed.includes(Buffer.from(plain))).toBe(false);
    expect(cipher.open(sealed, owner)).toBe(plain);
  });

  it("uses a fresh nonce each time", () => {
    const cipher = createTokenCipher(freshKey());
    const plain = randomBytes(8).toString("hex");
    expect(cipher.seal(plain, owner).equals(cipher.seal(plain, owner))).toBe(false);
  });

  it("refuses another person's row, another purpose, a tampered byte or another key", () => {
    const key = freshKey();
    const cipher = createTokenCipher(key);
    const sealed = cipher.seal(randomBytes(8).toString("hex"), owner);
    expect(() => cipher.open(sealed, { ...owner, userId: 8 })).toThrow(SealedValueError);
    expect(() => cipher.open(sealed, { ...owner, purpose: "refresh:microsoft" })).toThrow(
      SealedValueError,
    );
    const tampered = Buffer.from(sealed);
    tampered[tampered.length - 1] ^= 1;
    expect(() => cipher.open(tampered, owner)).toThrow(SealedValueError);
    expect(() => createTokenCipher(freshKey()).open(sealed, owner)).toThrow(SealedValueError);
    expect(() => cipher.open(sealed.subarray(0, SEALED_MIN_BYTES - 1), owner)).toThrow(
      SealedValueError,
    );
  });

  it("accepts only a 32-byte base64 key", () => {
    expect(parseTokenKey(undefined)).toBeNull();
    expect(parseTokenKey("   ")).toBeNull();
    expect(parseTokenKey(randomBytes(16).toString("base64"))).toBeNull();
    expect(parseTokenKey(randomBytes(32).toString("base64"))?.length).toBe(32);
    expect(() => createTokenCipher(randomBytes(16))).toThrow();
  });
});

describe("PKCE and the pending sign-in", () => {
  it("builds an S256 challenge from a high-entropy verifier", () => {
    const pair = createPkcePair();
    expect(pair.method).toBe("S256");
    expect(pair.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(pair.challenge).toBe(pkceChallenge(pair.verifier));
    expect(pair.challenge).not.toBe(pair.verifier);
    expect(createPkcePair().verifier).not.toBe(pair.verifier);
  });

  it("matches the RFC 7636 example", () => {
    expect(pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe(
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    );
  });

  it("compares tokens without accepting empty or different values", () => {
    expect(sameToken("abc", "abc")).toBe(true);
    expect(sameToken("abc", "abd")).toBe(false);
    expect(sameToken("", "")).toBe(false);
    expect(sameToken("abc", "abcd")).toBe(false);
  });

  const cipher = createTokenCipher(freshKey());
  const now = Date.UTC(2026, 11, 11, 9, 0, 0);
  const pending = {
    provider: "google" as const,
    state: "s".repeat(43),
    verifier: createPkcePair().verifier,
    redirectUri: "http://127.0.0.1:41234/callback",
    expiresAt: now + PENDING_TTL_MS,
  };
  const cookie = sealPending(cipher, 7, pending);

  it("opens only for the same person, the same state and before it expires", () => {
    expect(openPending(cipher, 7, cookie, { state: pending.state, now })).toEqual(pending);
    for (const bad of [
      () => openPending(cipher, 8, cookie, { state: pending.state, now }),
      () => openPending(cipher, 7, cookie, { state: "t".repeat(43), now }),
      () => openPending(cipher, 7, cookie, { state: null, now }),
      () => openPending(cipher, 7, undefined, { state: pending.state, now }),
      () => openPending(cipher, 7, cookie, { state: pending.state, now: now + PENDING_TTL_MS + 1 }),
      () => openPending(cipher, 7, "x" + cookie, { state: pending.state, now }),
    ]) {
      expect(bad).toThrow(PendingAuthorizationError);
    }
  });
});

describe("calendar sync configuration", () => {
  const key = randomBytes(32).toString("base64");

  it("is not ready without a key or a client", () => {
    const empty = readCalendarSyncConfig({});
    expect(providerReady(empty, "google")).toBe(false);
    expect(providerReady(empty, "icloud")).toBe(false);
    const keyOnly = readCalendarSyncConfig({
      CALENDAR_TOKEN_KEY: key,
      CALENDAR_LOOPBACK_PORT: "5000",
    });
    expect(providerReady(keyOnly, "google")).toBe(false);
    expect(providerReady(keyOnly, "icloud")).toBe(true);
  });

  it("uses each provider's loopback address on the desktop and the server address otherwise", () => {
    const desktop = readCalendarSyncConfig({
      CALENDAR_TOKEN_KEY: key,
      CALENDAR_LOOPBACK_PORT: "41234",
      CALENDAR_MICROSOFT_CLIENT_ID: "client-a",
    });
    expect(desktop.redirectUris).toEqual({
      google: "http://127.0.0.1:41234/callback",
      microsoft: "http://localhost:41234/callback",
    });
    expect(providerReady(desktop, "microsoft")).toBe(true);
    expect(desktop.clients.microsoft).toEqual({ clientId: "client-a", clientSecret: null });

    const server = readCalendarSyncConfig({ AUTH_URL: "https://pm.example.org/app" });
    const callback = "https://pm.example.org/api/calendar-sync/callback";
    expect(server.redirectUris).toEqual({ google: callback, microsoft: callback });
    const local = readCalendarSyncConfig({ AUTH_URL: "http://localhost:3000" });
    const localCallback = "http://localhost:3000/api/calendar-sync/callback";
    expect(local.redirectUris).toEqual({ google: localCallback, microsoft: localCallback });
    const none = { google: null, microsoft: null };
    expect(readCalendarSyncConfig({ AUTH_URL: "http://pm.example.org" }).redirectUris).toEqual(
      none,
    );
    expect(readCalendarSyncConfig({ CALENDAR_LOOPBACK_PORT: "70000" }).redirectUris).toEqual(none);
  });
});
