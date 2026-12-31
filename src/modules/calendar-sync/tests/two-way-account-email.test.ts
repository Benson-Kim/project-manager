import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { signedInAccount } from "../two-way/account-email";
import { accountHashes } from "../two-way/account-identity";
import { OAuthError, type FetchLike } from "../two-way/oauth-client";
import { createTokenCipher } from "../two-way/token-crypto";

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
    const result = await signedInAccount(
      noFetch,
      "google",
      client,
      grant({ idToken: idToken(googleClaims) }),
    );
    expect(result).toEqual({ email: "ann@example.com", subject: null });
    const named = grant({ idToken: idToken({ ...googleClaims, sub: "1042" }) });
    expect(await signedInAccount(noFetch, "google", client, named)).toEqual({
      email: "ann@example.com",
      subject: "1042",
    });
  });

  it.each([
    ["no ID token", undefined],
    ["a token for another app", idToken({ ...googleClaims, aud: "client-b" })],
    ["a token from another issuer", idToken({ ...googleClaims, iss: "https://evil.example" })],
    ["an unverified address", idToken({ ...googleClaims, email_verified: false })],
    ["no address", idToken({ ...googleClaims, email: undefined })],
    ["an unreadable token", "not.a-token.at-all"],
  ])("refuses Google sign-in with %s", async (_label, token) => {
    const run = signedInAccount(noFetch, "google", client, grant(token ? { idToken: token } : {}));
    await expect(run).rejects.toMatchObject({ kind: "refused" });
  });

  it("reads the Outlook calendar's owner with the access token, a timeout and no redirects", async () => {
    const access = grant();
    const fetchImpl = vi
      .fn<FetchLike>()
      .mockResolvedValue(reply(200, { owner: { address: "Bo@Example.org" } }));
    expect(await signedInAccount(fetchImpl, "microsoft", client, access)).toEqual({
      email: "bo@example.org",
      subject: null,
    });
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
    await expect(signedInAccount(busy, "microsoft", client, grant())).rejects.toMatchObject({
      kind: "busy",
    });
    await expect(signedInAccount(down, "microsoft", client, grant())).rejects.toMatchObject({
      kind: "unreachable",
    });
    await expect(signedInAccount(refused, "microsoft", client, grant())).rejects.toBeInstanceOf(
      OAuthError,
    );
    await expect(signedInAccount(noOwner, "microsoft", client, grant())).rejects.toMatchObject({
      kind: "refused",
    });
  });
});

describe("telling one account from another", () => {
  it("goes by the address however it is written, and by the subject where there is one", () => {
    const cipher = createTokenCipher(randomBytes(32));
    const of = (email: string, subject: string | null) =>
      accountHashes(cipher, "google", { email, subject });

    expect(of("Ann@Example.com", "1").emailHash).toBe(of("ann@example.com", "2").emailHash);
    expect(of("ann@example.com", "1").subjectHash).not.toBe(of("ann@example.com", "2").subjectHash);
    expect(of("ann@example.com", null).subjectHash).toBeNull();
  });
});
