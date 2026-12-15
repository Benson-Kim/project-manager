import { describe, expect, it } from "vitest";
import { describeError, errorMessage } from "../describe-error";

/** What node-mssql throws when a batch produces several messages. */
function sqlFailure(summary: string, preceding: string[]): Error {
  const err = new Error(summary);
  Object.assign(err, { precedingErrors: preceding.map((m) => new Error(m)) });
  return err;
}

describe("describeError", () => {
  it("keeps the stack of a plain error", () => {
    const err = new Error("boom");
    expect(describeError(err)).toBe(err.stack);
  });

  it("names the reason SQL Server sent before the summary", () => {
    const err = sqlFailure("VERIFY DATABASE is terminating abnormally.", [
      "Cannot open backup device. Operating system error 5(Access is denied.).",
    ]);
    expect(describeError(err)).toContain("VERIFY DATABASE is terminating abnormally.");
    expect(describeError(err)).toContain("Operating system error 5(Access is denied.)");
  });

  it("follows a cause chain and survives a cycle", () => {
    const inner = new Error("disk full");
    const outer = new Error("write failed", { cause: inner });
    Object.assign(inner, { cause: outer });
    expect(describeError(outer)).toContain("disk full");
  });

  it("says the same message once", () => {
    const err = sqlFailure("same", ["same"]);
    expect(describeError(err).match(/same/g)).toHaveLength(1);
  });

  it("describes a non-error", () => {
    expect(describeError("plain string")).toBe("plain string");
    expect(describeError(undefined)).toBe("undefined");
  });
});

describe("errorMessage", () => {
  it("leads with the reason and carries no stack", () => {
    const err = sqlFailure("VERIFY DATABASE is terminating abnormally.", [
      "Cannot open backup device. Operating system error 5(Access is denied.).",
    ]);
    const text = errorMessage(err);
    expect(text).toBe(
      "VERIFY DATABASE is terminating abnormally.\n\n" +
        "Cannot open backup device. Operating system error 5(Access is denied.).",
    );
    expect(text).not.toContain("at ");
  });

  it("is just the message when there is nothing behind it", () => {
    expect(errorMessage(new Error("nothing else"))).toBe("nothing else");
  });

  it("scrubs secrets and command passwords, and keeps a path the user can open", () => {
    const err = Object.assign(
      new Error("failed Bearer tok_abc C:\\Users\\alice\\AppData\\file.bak"),
      { cmd: "sqlcmd -S 127.0.0.1 -P SuperSecret123 --password=hidden" },
    );
    const logged = describeError(err);
    expect(logged).toContain("Bearer [REDACTED]");
    expect(logged).toContain("-P [REDACTED]");
    expect(logged).toContain("--password=[REDACTED]");
    expect(logged).not.toContain("SuperSecret123");
    expect(logged).not.toContain("tok_abc");

    const shown = errorMessage(err);
    expect(shown).toContain("Bearer [REDACTED]");
    expect(shown).toContain("C:\\Users\\alice\\AppData\\file.bak");
    expect(shown).not.toContain("tok_abc");
  });
});
