import { sameToken } from "./pkce";
import type { OAuthProvider } from "./sync-config";
import type { TokenCipher } from "./token-crypto";

export const PENDING_COOKIE = "pm_calendar_connect";
export const PENDING_TTL_MS = 10 * 60 * 1000;
const PURPOSE = "calendar-connect";

export type PendingAuthorization = {
  provider: OAuthProvider;
  state: string;
  verifier: string;
  redirectUri: string;
  expiresAt: number;
};

export class PendingAuthorizationError extends Error {
  constructor() {
    super("The calendar sign-in could not be matched. Start again from Settings.");
    this.name = "PendingAuthorizationError";
  }
}

export function sealPending(
  cipher: TokenCipher,
  userId: number,
  pending: PendingAuthorization,
): string {
  return cipher.seal(JSON.stringify(pending), { userId, purpose: PURPOSE }).toString("base64url");
}

export function openPending(
  cipher: TokenCipher,
  userId: number,
  cookieValue: string | undefined,
  returned: { state: string | null; now: number },
): PendingAuthorization {
  if (!cookieValue || !returned.state) throw new PendingAuthorizationError();
  let pending: PendingAuthorization;
  try {
    pending = JSON.parse(
      cipher.open(Buffer.from(cookieValue, "base64url"), { userId, purpose: PURPOSE }),
    ) as PendingAuthorization;
  } catch {
    throw new PendingAuthorizationError();
  }
  if (!sameToken(pending.state, returned.state) || returned.now > pending.expiresAt) {
    throw new PendingAuthorizationError();
  }
  return pending;
}
