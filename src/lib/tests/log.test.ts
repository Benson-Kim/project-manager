import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  createThrottledLogger,
  redactSecrets,
  safeErrorMeta,
  sanitizeUrlForLog,
  singleLine,
} from "../log";

describe("singleLine", () => {
  it("neutralizes newlines, Unicode separators, and ANSI escape sequences", () => {
    const raw = "ok\r\nfake INFO forged\u2028next\u001b[31mRED\u001b[0m\u001b]0;title\u0007";
    const out = singleLine(raw);
    expect(out).not.toMatch(/[\r\n\u2028\u2029\u001b\u0007]/);
    expect(out).toContain("ok\\r\\nfake INFO forged\\u2028next RED");
  });

  it("caps output length", () => {
    expect(singleLine("a".repeat(600), 50).length).toBe(50);
  });
});

describe("redactSecrets", () => {
  it("masks Bearer headers, URL credentials, connection-string passwords, and tokens", () => {
    expect(redactSecrets("Authorization: Bearer top.secret.token")).toBe(
      "Authorization: Bearer [REDACTED]",
    );
    expect(redactSecrets("sqlserver://sa:P@ssw0rd!@127.0.0.1:1433")).toBe(
      "sqlserver://[REDACTED]:[REDACTED]@127.0.0.1:1433",
    );
    expect(redactSecrets("Server=db;Password=hunter2;User Id=sa")).toBe(
      "Server=db;Password=[REDACTED];User Id=sa",
    );
    expect(redactSecrets("eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signature123")).toBe(
      "[REDACTED_JWT]",
    );
  });

  it("masks OAuth tokens and codes in form bodies, query strings and JSON, and keeps the rest", () => {
    const value = randomBytes(16).toString("hex");
    const out = redactSecrets(
      `code=${value}&grant_type=authorization_code&code_verifier=${value}&client_secret=${value} ` +
        `{"access_token":"${value}","refresh_token": "${value}","id_token":"${value}","token_type":"Bearer","expires_in":3599} ` +
        `/callback?state=s&code=${value}`,
    );
    expect(out).not.toContain(value);
    expect(out).toContain("grant_type=authorization_code");
    expect(out).toContain('"token_type":"Bearer","expires_in":3599');
    expect(out).toContain('"refresh_token":[REDACTED]');
    expect(redactSecrets("connect failed with code=ECONNRESET")).toBe(
      "connect failed with code=ECONNRESET",
    );
  });
});

describe("sanitizeUrlForLog", () => {
  it("strips userinfo, query parameters, and fragments", () => {
    expect(sanitizeUrlForLog("https://user:pass@example.com/push/sub?token=abc#frag")).toBe(
      "https://example.com/push/sub",
    );
    expect(sanitizeUrlForLog("not a url?secret=123\nforged")).toBe("not a url");
  });
});

describe("safeErrorMeta", () => {
  it("returns redacted single-line metadata without leaking stacks", () => {
    const err = Object.assign(
      new Error("connect failed Bearer secret123\nline2 Password=topsecret"),
      { code: "ECONNREFUSED" },
    );
    const meta = safeErrorMeta(err);
    expect(meta.name).toBe("Error");
    expect(meta.code).toBe("ECONNREFUSED");
    expect(meta.message).toContain("Bearer [REDACTED]");
    expect(meta.message).toContain("Password=[REDACTED]");
    expect(meta.message).not.toContain("\n");
    expect("stack" in meta).toBe(false);
  });
});

describe("createThrottledLogger", () => {
  it("rate-limits duplicate keys within the interval and bounds map size", () => {
    let clock = 1_000;
    const throttle = createThrottledLogger({ intervalMs: 5_000, maxKeys: 2, now: () => clock });
    expect(throttle.shouldLog("a")).toBe(true);
    expect(throttle.shouldLog("a")).toBe(false);
    clock += 5_000;
    expect(throttle.shouldLog("a")).toBe(true);

    expect(throttle.shouldLog("b")).toBe(true);
    expect(throttle.shouldLog("c")).toBe(true);
    // "a" was evicted when "c" entered maxKeys=2.
    expect(throttle.shouldLog("a")).toBe(true);
  });
});
