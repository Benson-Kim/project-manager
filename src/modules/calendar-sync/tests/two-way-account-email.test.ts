import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { accountEmail } from "../two-way/account-email";
import { OAuthError, type FetchLike } from "../two-way/oauth-client";

const client = { clientId: "client-a", clientSecret: null };
const issued = () => randomBytes(12).toString("hex");
const segment = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
const idToken = (claims: Record<string, unknown>) =>
  [segment({ alg: "RS256" }), segment(claims), issued()].join(".");
const googleClaims = {
  aud: "client-a",
  iss: "https://accounts.google.com",
  email: "Ann@Example.com",
  email_verified: true,
};
const grant = (extra: { idToken?: string } = {}) => ({
  accessToken: issued(),
  refreshToken: issued(),
  expiresInSeconds: 3600,
  ...extra,
});
const noFetch: FetchLike = () => Promise.reject(new Error("no call expected"));
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("the account a calendar sign-in belongs to", () => {
  it("reads Google's verified address from the ID token, without another call", async () => {
    const result = await accountEmail(
      noFetch,
      "google",
      client,
      grant({ idToken: idToken(googleClaims) }),
    );
    expect(result).toBe("ann@example.com");
  });

  it.each([
    ["no ID token", undefined],
    ["a token for another app", idToken({ ...googleClaims, aud: "client-b" })],
    ["a token from another issuer", idToken({ ...googleClaims, iss: "https://evil.example" })],
    ["an unverified address", idToken({ ...googleClaims, email_verified: false })],
    ["no address", idToken({ ...googleClaims, email: undefined })],
    ["an unreadable token", "not.a-token.at-all"],
  ])("refuses Google sign-in with %s", async (_label, token) => {
    const run = accountEmail(noFetch, "google", client, grant(token ? { idToken: token } : {}));
    await expect(run).rejects.toMatchObject({ kind: "rejected" });
  });

  it("reads the Outlook calendar's owner with the access token, a timeout and no redirects", async () => {
    const access = grant();
    const fetchImpl = vi
      .fn<FetchLike>()
      .mockResolvedValue(reply(200, { owner: { address: "Bo@Example.org" } }));
    expect(await accountEmail(fetchImpl, "microsoft", client, access)).toBe("bo@example.org");
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe("https://graph.microsoft.com/v1.0/me/calendar?$select=owner");
    expect(init.headers).toMatchObject({ authorization: `Bearer ${access.accessToken}` });
    expect(init.redirect).toBe("error");
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("tells a busy or unreachable Outlook from a refused one", async () => {
    const busy = vi.fn<FetchLike>().mockResolvedValue(reply(503, {}));
    const down = vi.fn<FetchLike>().mockRejectedValue(new TypeError("fetch failed"));
    const refused = vi.fn<FetchLike>().mockResolvedValue(reply(401, {}));
    const noOwner = vi.fn<FetchLike>().mockResolvedValue(reply(200, { owner: {} }));
    await expect(accountEmail(busy, "microsoft", client, grant())).rejects.toMatchObject({
      kind: "unavailable",
    });
    await expect(accountEmail(down, "microsoft", client, grant())).rejects.toMatchObject({
      kind: "unavailable",
    });
    await expect(accountEmail(refused, "microsoft", client, grant())).rejects.toBeInstanceOf(
      OAuthError,
    );
    await expect(accountEmail(noOwner, "microsoft", client, grant())).rejects.toMatchObject({
      kind: "rejected",
    });
  });
});
