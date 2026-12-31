import { createHash } from "node:crypto";
import type { CalendarProvider } from "./providers";
import type { TokenCipher } from "./token-crypto";

/** `subject` is the provider's own lasting name for the account, where it gives one. */
export type SignedInAccount = { email: string; subject: string | null };

/**
 * What tells one account from another once its address is no longer stored. Keyed with the sealing
 * key, so the database alone cannot confirm a guessed address.
 */
export function accountHashes(
  cipher: TokenCipher,
  provider: CalendarProvider,
  { email, subject }: SignedInAccount,
) {
  const hash = (kind: string, value: string) =>
    cipher.fingerprint(JSON.stringify([provider, kind, value]));
  return {
    emailHash: hash("email", email.toLowerCase()),
    subjectHash: subject ? hash("subject", subject) : null,
  };
}

/** A refresh token works only with the registration it was made with. */
export const clientIdHash = (clientId: string) =>
  createHash("sha256").update(clientId).digest("hex");
