import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { badTokenBucket, hasDispatchToken } from "../dispatch-auth";

const expected = randomBytes(24).toString("hex");

function withAuthorization(value: string | null, headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/internal/x", {
    method: "POST",
    headers: value === null ? headers : { ...headers, authorization: value },
  });
}

describe("hasDispatchToken", () => {
  it("accepts the exact bearer token", () => {
    expect(hasDispatchToken(withAuthorization(`Bearer ${expected}`), expected)).toBe(true);
  });

  it.each([
    ["no header", null],
    ["another scheme", `Basic ${expected}`],
    ["a lower-case scheme", `bearer ${expected}`],
    ["the token alone", expected],
    ["an empty bearer", "Bearer "],
    ["a prefix of the token", `Bearer ${expected.slice(0, -1)}`],
    ["the token with more after it", `Bearer ${expected}x`],
    ["a token of the same length", `Bearer ${randomBytes(24).toString("hex")}`],
  ])("refuses %s", (_name, value) => {
    expect(hasDispatchToken(withAuthorization(value), expected)).toBe(false);
  });
});

describe("badTokenBucket", () => {
  it("keeps each caller's wrong guesses in its own named bucket", () => {
    const bucket = badTokenBucket("calendar-sync-run", withAuthorization(null));
    expect(bucket.startsWith("calendar-sync-run:auth:")).toBe(true);
    expect(badTokenBucket("dispatch", withAuthorization(null))).not.toBe(bucket);
  });
});
