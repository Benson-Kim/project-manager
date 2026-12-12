import { z } from "zod";
import { type FetchLike, OAuthError, OUTBOUND_TIMEOUT_MS, type TokenGrant } from "./oauth-client";
import type { OAuthProvider, ProviderClient } from "./sync-config";

const GOOGLE_ISSUERS = new Set(["accounts.google.com", "https://accounts.google.com"]);
const GRAPH_CALENDAR_OWNER = "https://graph.microsoft.com/v1.0/me/calendar?$select=owner";
const emailSchema = z.string().trim().toLowerCase().email().max(254);

function unreadable(): never {
  throw new OAuthError("rejected", "The calendar account could not be read.");
}

function unavailable(): never {
  throw new OAuthError("unavailable", "The calendar service could not be reached.");
}

function checkedEmail(value: unknown): string {
  const parsed = emailSchema.safeParse(value);
  return parsed.success ? parsed.data : unreadable();
}

/**
 * The ID token came straight from Google's token endpoint over TLS, in exchange for this sign-in's
 * code and verifier, so its signature adds nothing; its audience, issuer and verified flag still
 * must match.
 */
function googleEmail(grant: TokenGrant, client: ProviderClient): string {
  const payload = grant.idToken?.split(".")[1];
  if (!payload) unreadable();
  let claims: unknown;
  try {
    claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    unreadable();
  }
  if (typeof claims !== "object" || claims === null) unreadable();
  const { aud, iss, email, email_verified: verified } = claims as Record<string, unknown>;
  if (aud !== client.clientId || !GOOGLE_ISSUERS.has(String(iss)) || verified !== true) {
    unreadable();
  }
  return checkedEmail(email);
}

async function microsoftEmail(fetchImpl: FetchLike, grant: TokenGrant): Promise<string> {
  let response: Response;
  try {
    response = await fetchImpl(GRAPH_CALENDAR_OWNER, {
      method: "GET",
      headers: { authorization: `Bearer ${grant.accessToken}`, accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
    });
  } catch {
    unavailable();
  }
  if (response.status >= 500 || response.status === 429) unavailable();
  if (!response.ok) unreadable();
  const json = (await response.json().catch(() => null)) as {
    owner?: { address?: unknown };
  } | null;
  return checkedEmail(json?.owner?.address);
}

/** The address of the account that just signed in, shown beside the connection. */
export async function accountEmail(
  fetchImpl: FetchLike,
  provider: OAuthProvider,
  client: ProviderClient,
  grant: TokenGrant,
): Promise<string> {
  return provider === "google" ? googleEmail(grant, client) : microsoftEmail(fetchImpl, grant);
}
