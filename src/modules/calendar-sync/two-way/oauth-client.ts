import { FAULT_DETAIL, type ProviderFault, retryAfterMs } from "./fault";
import type { OAuthProvider, ProviderClient } from "./sync-config";

export const OUTBOUND_TIMEOUT_MS = 15_000;

const GOOGLE_CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.app.created";

type ProviderEndpoints = {
  authorize: string;
  token: string;
  revoke: string | null;
  scopes: readonly string[];
  extraAuthorizeParams: Readonly<Record<string, string>>;
};

export const OAUTH_ENDPOINTS: Readonly<Record<OAuthProvider, ProviderEndpoints>> = {
  google: {
    authorize: "https://accounts.google.com/o/oauth2/v2/auth",
    token: "https://oauth2.googleapis.com/token",
    revoke: "https://oauth2.googleapis.com/revoke",
    scopes: [GOOGLE_CALENDAR_SCOPE, "openid", "email"],
    extraAuthorizeParams: { access_type: "offline", prompt: "consent select_account" },
  },
  microsoft: {
    authorize: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    token: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    revoke: null,
    scopes: ["https://graph.microsoft.com/Calendars.ReadWrite", "offline_access"],
    extraAuthorizeParams: { prompt: "select_account" },
  },
};

export type TokenGrant = {
  accessToken: string;
  refreshToken: string | null;
  expiresInSeconds: number;
  idToken?: string;
  /** What was allowed, space-separated; absent when it is what was asked for. */
  scope?: string;
};

/** A person can leave the calendar permission off and still finish signing in. */
export const allowsCalendar = (provider: OAuthProvider, { scope }: TokenGrant) =>
  provider !== "google" || scope === undefined || scope.split(" ").includes(GOOGLE_CALENDAR_SCOPE);

export class OAuthError extends Error {
  constructor(
    readonly kind: ProviderFault,
    message: string,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "OAuthError";
  }
}

export const oauthError = (kind: ProviderFault, waitMs?: number) =>
  new OAuthError(kind, FAULT_DETAIL[kind], waitMs);

/** The token endpoint's error codes. One not listed is taken as passing trouble, never a sign-out. */
const TOKEN_FAULTS: ReadonlyMap<string, ProviderFault> = new Map<string, ProviderFault>([
  ["invalid_grant", "signin"],
  ["interaction_required", "signin"],
  ["consent_required", "signin"],
  ["login_required", "signin"],
  ["invalid_client", "setup"],
  ["unauthorized_client", "setup"],
  ["deleted_client", "setup"],
  ["invalid_scope", "setup"],
  ["invalid_request", "setup"],
  ["redirect_uri_mismatch", "setup"],
  ["unsupported_grant_type", "setup"],
  ["admin_policy_enforced", "refused"],
  ["temporarily_unavailable", "busy"],
]);

function tokenFault(status: number, code: unknown): ProviderFault {
  if (status === 429 || status === 503) return "busy";
  if (status >= 500) return "unreachable";
  return TOKEN_FAULTS.get(String(code)) ?? "unreachable";
}

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export function authorizeUrl(
  provider: OAuthProvider,
  client: ProviderClient,
  request: { redirectUri: string; state: string; challenge: string; loginHint?: string },
): string {
  const endpoints = OAUTH_ENDPOINTS[provider];
  const url = new URL(endpoints.authorize);
  const params: Record<string, string> = {
    client_id: client.clientId,
    response_type: "code",
    redirect_uri: request.redirectUri,
    scope: endpoints.scopes.join(" "),
    state: request.state,
    code_challenge: request.challenge,
    code_challenge_method: "S256",
    ...endpoints.extraAuthorizeParams,
    ...(request.loginHint ? { login_hint: request.loginHint } : {}),
  };
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  return url.toString();
}

async function postForm(fetchImpl: FetchLike, url: string, form: Record<string, string>) {
  try {
    return await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams(form).toString(),
      redirect: "error",
      signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
    });
  } catch {
    throw oauthError("unreachable");
  }
}

async function grant(
  fetchImpl: FetchLike,
  provider: OAuthProvider,
  client: ProviderClient,
  form: Record<string, string>,
): Promise<TokenGrant> {
  const body: Record<string, string> = { client_id: client.clientId, ...form };
  if (client.clientSecret) body.client_secret = client.clientSecret;
  const response = await postForm(fetchImpl, OAUTH_ENDPOINTS[provider].token, body);
  const json = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok || !json || typeof json.access_token !== "string") {
    throw oauthError(
      tokenFault(response.status, json?.error),
      retryAfterMs(response.headers.get("retry-after")),
    );
  }
  return {
    accessToken: json.access_token,
    refreshToken: typeof json.refresh_token === "string" ? json.refresh_token : null,
    expiresInSeconds: typeof json.expires_in === "number" ? json.expires_in : 3600,
    idToken: typeof json.id_token === "string" ? json.id_token : undefined,
    scope: typeof json.scope === "string" ? json.scope : undefined,
  };
}

export function exchangeCode(
  fetchImpl: FetchLike,
  provider: OAuthProvider,
  client: ProviderClient,
  request: { code: string; verifier: string; redirectUri: string },
): Promise<TokenGrant> {
  return grant(fetchImpl, provider, client, {
    grant_type: "authorization_code",
    code: request.code,
    code_verifier: request.verifier,
    redirect_uri: request.redirectUri,
  });
}

export function refreshAccess(
  fetchImpl: FetchLike,
  provider: OAuthProvider,
  client: ProviderClient,
  refreshToken: string,
): Promise<TokenGrant> {
  return grant(fetchImpl, provider, client, {
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    scope: OAUTH_ENDPOINTS[provider].scopes.join(" "),
  });
}

export async function revokeAtProvider(
  fetchImpl: FetchLike,
  provider: OAuthProvider,
  refreshToken: string,
): Promise<"revoked" | "not-offered"> {
  const url = OAUTH_ENDPOINTS[provider].revoke;
  if (!url) return "not-offered";
  const response = await postForm(fetchImpl, url, { token: refreshToken });
  if (response.ok || response.status === 400) return "revoked";
  throw oauthError("unreachable");
}
