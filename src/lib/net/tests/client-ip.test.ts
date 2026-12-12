import { describe, expect, it } from "vitest";
import { getTrustedIp, MAX_IP_LENGTH, normalizeIp, resolveTrustedIp } from "../client-ip";

describe("normalizeIp", () => {
  it("accepts IPv4, IPv6, strips valid ports, lowercases IPv6, and canonicalizes IPv4-mapped IPv6", () => {
    expect(normalizeIp("203.0.113.5")).toBe("203.0.113.5");
    expect(normalizeIp("203.0.113.5:54321")).toBe("203.0.113.5");
    expect(normalizeIp("2001:DB8::1")).toBe("2001:db8::1");
    expect(normalizeIp("2001:0db8:0000:0000:0000:0000:0000:0001")).toBe("2001:db8::1");
    expect(normalizeIp("0:0:0:0:0:ffff:127.0.0.1")).toBe("127.0.0.1");
    expect(normalizeIp("[2001:DB8::1]:8443")).toBe("2001:db8::1");
    expect(normalizeIp("[2001:DB8::1]")).toBe("2001:db8::1");
    expect(normalizeIp("::ffff:192.0.2.10")).toBe("192.0.2.10");
    expect(normalizeIp("::FFFF:192.0.2.10")).toBe("192.0.2.10");
    expect(normalizeIp("::ffff:c000:020a")).toBe("192.0.2.10");
  });

  it("rejects non-IPs, invalid ports, zone IDs, whitespace/control chars, and >45-char values", () => {
    expect(normalizeIp("")).toBeNull();
    expect(normalizeIp("evil.1.2.3")).toBeNull();
    expect(normalizeIp("203.0.113.5:0")).toBeNull();
    expect(normalizeIp("203.0.113.5:65536")).toBeNull();
    expect(normalizeIp("[2001:db8::1]:99999")).toBeNull();
    expect(normalizeIp("fe80::1%eth0")).toBeNull();
    expect(normalizeIp("203.0.113.5\n")).toBeNull();
    expect(normalizeIp("203.0.113.5\t")).toBeNull();
    expect(normalizeIp("1".repeat(MAX_IP_LENGTH + 1))).toBeNull();
    expect(normalizeIp("1234:5678:9abc:def0:1234:5678:9abc:def0:1111")).toBeNull();
  });
});

describe("resolveTrustedIp", () => {
  it("ignores XFF when trustedProxyCount <= 0 and flags unexpected-xff anomaly", () => {
    expect(resolveTrustedIp(new Headers(), 0)).toEqual({ ip: "unknown" });
    expect(resolveTrustedIp(new Headers({ "x-forwarded-for": "1.2.3.4" }), 0)).toEqual({
      ip: "unknown",
      anomaly: "unexpected-xff",
    });
    expect(resolveTrustedIp(new Headers({ "x-forwarded-for": "1.2.3.4" }), -1)).toEqual({
      ip: "unknown",
      anomaly: "unexpected-xff",
    });
  });

  it("extracts rightmost-N hop (N=1, N=2) and ignores attacker-spoofed prefixes", () => {
    expect(getTrustedIp(new Headers({ "x-forwarded-for": "198.51.100.7" }), 1)).toBe(
      "198.51.100.7",
    );
    expect(getTrustedIp(new Headers({ "x-forwarded-for": "evil.1.2.3, 198.51.100.7" }), 1)).toBe(
      "198.51.100.7",
    );
    expect(getTrustedIp(new Headers({ "x-forwarded-for": "198.51.100.7, 10.0.0.1" }), 2)).toBe(
      "198.51.100.7",
    );
    expect(
      getTrustedIp(new Headers({ "x-forwarded-for": "9.9.9.9, 198.51.100.7, 10.0.0.1" }), 2),
    ).toBe("198.51.100.7");
  });

  it("fails closed on missing, short, empty-segment, or malformed trusted hops", () => {
    expect(resolveTrustedIp(undefined, 1)).toEqual({
      ip: "unknown",
      anomaly: "proxy-chain-short",
    });
    expect(resolveTrustedIp(new Headers(), 1)).toEqual({
      ip: "unknown",
      anomaly: "proxy-chain-short",
    });
    expect(resolveTrustedIp(new Headers({ "x-forwarded-for": "10.0.0.1" }), 2)).toEqual({
      ip: "unknown",
      anomaly: "proxy-chain-short",
    });
    expect(resolveTrustedIp(new Headers({ "x-forwarded-for": "198.51.100.7, " }), 1)).toEqual({
      ip: "unknown",
      anomaly: "invalid-xff-ip",
    });
    expect(
      resolveTrustedIp(new Headers({ "x-forwarded-for": "198.51.100.7, bad-proxy" }), 2),
    ).toEqual({
      ip: "unknown",
      anomaly: "invalid-xff-ip",
    });
    expect(resolveTrustedIp(new Headers({ "x-forwarded-for": "evil.1.2.3" }), 1)).toEqual({
      ip: "unknown",
      anomaly: "invalid-xff-ip",
    });
  });
});
