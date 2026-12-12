import type { ConnectOutcome } from "./connect-outcome";
import { saveCalendarConnection } from "./repository/calendar-connection";
import { calendarSyncRuntime } from "./sync-runtime";
import { accountEmail } from "./two-way/account-email";
import { exchangeCode, type FetchLike, OAuthError } from "./two-way/oauth-client";
import { openPending, type PendingAuthorization } from "./two-way/pending-authorization";
import { personTimeZone } from "./two-way/person-time-zone";
import { providerReady } from "./two-way/sync-config";

const MAX_CODE_LENGTH = 4096;

export type ProviderReturn = {
  cookie: string | undefined;
  state: string | null;
  code: string | null;
  error: string | null;
};

/**
 * Finishes a Google or Outlook sign-in for the signed-in person: the returned state must match the
 * sign-in they started, within its time limit, before the code is exchanged.
 */
export async function finishCalendarConnect(
  userId: number,
  returned: ProviderReturn,
  deps: { fetch: FetchLike; now: number },
): Promise<ConnectOutcome> {
  const { config, cipher } = calendarSyncRuntime();
  if (!cipher) return "not-set-up";
  let pending: PendingAuthorization;
  try {
    pending = openPending(cipher, userId, returned.cookie, {
      state: returned.state,
      now: deps.now,
    });
  } catch {
    return "expired";
  }
  if (returned.error) return "refused";
  const provider = pending.provider;
  const client = config.clients[provider];
  if (!client || !providerReady(config, provider)) return "not-set-up";
  const code = returned.code;
  if (!code || code.length > MAX_CODE_LENGTH) return "refused";
  try {
    const grant = await exchangeCode(deps.fetch, provider, client, {
      code,
      verifier: pending.verifier,
      redirectUri: pending.redirectUri,
    });
    if (!grant.refreshToken) return "refused";
    const email = await accountEmail(deps.fetch, provider, client, grant);
    await saveCalendarConnection(userId, {
      provider,
      accountEmail: email,
      sealedRefreshToken: cipher.seal(grant.refreshToken, { userId, purpose: provider }),
      calendarId: null,
      timeZone: await personTimeZone(),
    });
    return "connected";
  } catch (err) {
    if (err instanceof OAuthError) return err.kind === "rejected" ? "refused" : "unavailable";
    throw err;
  }
}
