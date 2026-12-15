import { describe, expect, it } from "vitest";
import { emptyReply, retryAfter } from "../http-replies";

describe("shared replies", () => {
  it("is never cached and has no body", async () => {
    const reply = emptyReply(404);
    expect(reply.status).toBe(404);
    expect(reply.headers.get("Cache-Control")).toBe("no-store");
    expect(await reply.text()).toBe("");
  });

  it("says when to try again", () => {
    const reply = emptyReply(429, retryAfter({ retryAfterSeconds: 12 }));
    expect(reply.headers.get("Retry-After")).toBe("12");
    expect(reply.headers.get("Cache-Control")).toBe("no-store");
  });

  it("lets a route keep its own cache rule", () => {
    const reply = emptyReply(429, {
      ...retryAfter({ retryAfterSeconds: 1 }),
      "Cache-Control": "private, no-store",
    });
    expect(reply.headers.get("Cache-Control")).toBe("private, no-store");
  });
});
