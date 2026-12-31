import { releaseHold } from "./holds";
import {
  listMyCalendarConnections,
  saveCalendarConnection,
} from "./repository/calendar-connection";
import { accountHashes, clientIdHash, type SignedInAccount } from "./two-way/account-identity";
import type { CalendarProvider } from "./two-way/providers";
import type { TokenCipher } from "./two-way/token-crypto";

/** The account connected now: signing in with another one puts its row away. */
async function connectedAccount(userId: number, cipher: TokenCipher, provider: CalendarProvider) {
  const connected = (await listMyCalendarConnections(userId)).find(
    (connection) => connection.provider === provider,
  );
  if (!connected) return null;
  const { accountEmail } = connected;
  const account = { email: accountEmail, subject: null };
  return {
    calendarConnectionId: connected.calendarConnectionId,
    replaced: { accountEmail, emailHash: accountHashes(cipher, provider, account).emailHash },
  };
}

/**
 * Keeps the sign-in a person has just made; `clientId` is null where no registration is used.
 * `anotherAccount` says it took the place of a different account that was connected until now.
 */
export async function saveConnectedAccount(
  userId: number,
  cipher: TokenCipher,
  signIn: {
    provider: CalendarProvider;
    account: SignedInAccount;
    secret: string;
    clientId: string | null;
    calendarId: string | null;
    timeZone: string;
  },
) {
  const { provider, account, secret, clientId, calendarId, timeZone } = signIn;
  const before = await connectedAccount(userId, cipher, provider);
  const connection = await saveCalendarConnection(userId, {
    provider,
    accountEmail: account.email,
    ...accountHashes(cipher, provider, account),
    sealedRefreshToken: cipher.seal(secret, { userId, purpose: provider }),
    clientIdHash: clientId ? clientIdHash(clientId) : null,
    calendarId,
    timeZone,
    replaced: before?.replaced ?? null,
  });
  releaseHold(connection.calendarConnectionId);
  // The same account keeps its row, so another row means another account.
  const anotherAccount =
    before !== null && before.calendarConnectionId !== connection.calendarConnectionId;
  return { connection, anotherAccount };
}
