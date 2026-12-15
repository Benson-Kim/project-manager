import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const resolveFeedTokenHash = vi.hoisted(() => vi.fn());
vi.mock("../repository/project-calendar", () => ({ resolveFeedTokenHash }));

import {
  hashCalendarFeedToken,
  isCalendarFeedTokenShape,
  newCalendarFeedToken,
  resolveCalendarFeedToken,
} from "../feed-token";

describe("calendar link secrets", () => {
  beforeEach(() => resolveFeedTokenHash.mockReset());

  it("makes a 43-character link secret whose stored hash is 32 bytes and never the secret", () => {
    const { token, hash } = newCalendarFeedToken();
    expect(isCalendarFeedTokenShape(token)).toBe(true);
    expect(hash.length).toBe(32);
    expect(hash.equals(Buffer.from(token, "utf8"))).toBe(false);
    expect(hash.toString("base64url")).not.toBe(token);
    expect(hash.toString("hex")).not.toContain(token);
    expect(hash.equals(hashCalendarFeedToken(token))).toBe(true);
  });

  it("makes a different secret every time", () => {
    expect(newCalendarFeedToken().token).not.toBe(newCalendarFeedToken().token);
  });

  it("refuses a malformed link without asking the database", async () => {
    const valid = randomBytes(32).toString("base64url");
    for (const bad of ["", "short", `${valid}x`, `${valid.slice(0, 42)}=`, "../../etc/passwd"]) {
      expect(await resolveCalendarFeedToken(bad)).toBeNull();
    }
    expect(resolveFeedTokenHash).not.toHaveBeenCalled();
  });

  it("looks a well-formed link up by its hash only", async () => {
    const token = randomBytes(32).toString("base64url");
    resolveFeedTokenHash.mockResolvedValue({ userId: 4, projectId: 9 });
    expect(await resolveCalendarFeedToken(token)).toEqual({ userId: 4, projectId: 9 });
    const [sent] = resolveFeedTokenHash.mock.calls[0]!;
    expect(Buffer.isBuffer(sent)).toBe(true);
    expect((sent as Buffer).equals(hashCalendarFeedToken(token))).toBe(true);
  });
});
