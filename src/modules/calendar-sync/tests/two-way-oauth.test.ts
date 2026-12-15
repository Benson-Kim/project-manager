import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  authorizeUrl,
  exchangeCode,
  OAUTH_ENDPOINTS,
  OAuthError,
  refreshAccess,
  revokeAtProvider,
  type FetchLike,
} from "../two-way/oauth-client";
import { createPkcePair } from "../two-way/pkce";

const client = { clientId: "client-a", clientSecret: null };
const redirectUri = "http://127.0.0.1:41234/callback";
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("calendar sign-in requests", () => {
  it("asks only for the agreed scopes, with S256 PKCE and the state", () => {
    const pair = createPkcePair();
    for (const provider of ["google", "microsoft"] as const) {
      const url = new URL(
        authorizeUrl(provider, client, { redirectUri, state: "st", challenge: pair.challenge }),
      );
      expect(url.origin + url.pathname).toBe(OAUTH_ENDPOINTS[provider].authorize);
      expect(url.searchParams.get("code_challenge_method")).toBe("S256");
      expect(url.searchParams.get("code_challenge")).toBe(pair.challenge);
      expect(url.searchParams.get("state")).toBe("st");
      expect(url.searchParams.get("redirect_uri")).toBe(redirectUri);
      expect(url.searchParams.get("response_type")).toBe("code");
      expect(url.searchParams.has("code_verifier")).toBe(false);
      expect(url.searchParams.has("client_secret")).toBe(false);
    }
    expect(OAUTH_ENDPOINTS.google.scopes).toEqual([
      "https://www.googleapis.com/auth/calendar.app.created",
      "https://www.googleapis.com/auth/calendar.freebusy",
      "openid",
      "email",
    ]);
    expect(OAUTH_ENDPOINTS.microsoft.scopes).toEqual([
      "https://graph.microsoft.com/Calendars.ReadWrite",
      "offline_access",
    ]);
    const all = Object.values(OAUTH_ENDPOINTS).flatMap((e) => e.scopes);
    expect(all.some((s) => /calendar$|\.readonly|Mail|User\.|Contacts|\.All/.test(s))).toBe(false);
  });

  it("sends the verifier and redirect address on exchange, with a timeout and no redirects", async () => {
    const issued = randomBytes(12).toString("hex");
    const fetchImpl = vi.fn<FetchLike>(async () =>
      reply(200, { access_token: issued, refresh_token: issued + "r", expires_in: 3599 }),
    );
    const pair = createPkcePair();
    const result = await exchangeCode(fetchImpl, "microsoft", client, {
      code: "c1",
      verifier: pair.verifier,
      redirectUri,
    });
    expect(result).toEqual({
      accessToken: issued,
      refreshToken: issued + "r",
      expiresInSeconds: 3599,
    });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(OAUTH_ENDPOINTS.microsoft.token);
    expect(init.redirect).toBe("error");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const form = new URLSearchParams(String(init.body));
    expect(form.get("code_verifier")).toBe(pair.verifier);
    expect(form.get("redirect_uri")).toBe(redirectUri);
    expect(form.has("client_secret")).toBe(false);
  });

  it("adds the client secret only when one is configured", async () => {
    const configured = randomBytes(12).toString("hex");
    const fetchImpl = vi.fn<FetchLike>(async () => reply(200, { access_token: "a" }));
    await refreshAccess(fetchImpl, "google", { clientId: "c", clientSecret: configured }, "r");
    const form = new URLSearchParams(String(fetchImpl.mock.calls[0]![1].body));
    expect(form.get("client_secret")).toBe(configured);
    expect(form.get("grant_type")).toBe("refresh_token");
  });

  it("tells a refused grant from an unreachable service", async () => {
    const refused = vi.fn<FetchLike>(async () => reply(400, { error: "invalid_grant" }));
    await expect(refreshAccess(refused, "google", client, "r")).rejects.toMatchObject({
      kind: "rejected",
    });
    const down = vi.fn<FetchLike>(async () => reply(503, {}));
    await expect(refreshAccess(down, "google", client, "r")).rejects.toMatchObject({
      kind: "unavailable",
    });
    const offline = vi.fn<FetchLike>(async () => {
      throw new TypeError("network");
    });
    await expect(refreshAccess(offline, "google", client, "r")).rejects.toBeInstanceOf(OAuthError);
  });

  it("revokes at Google and reports that Microsoft offers no single revoke", async () => {
    const fetchImpl = vi.fn<FetchLike>(async () => reply(200, {}));
    expect(await revokeAtProvider(fetchImpl, "google", "r")).toBe("revoked");
    expect(fetchImpl.mock.calls[0]![0]).toBe(OAUTH_ENDPOINTS.google.revoke);
    expect(await revokeAtProvider(fetchImpl, "microsoft", "r")).toBe("not-offered");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
