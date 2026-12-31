import { hmacSha256Base64Url, toBase64Url, type Signer } from "./crypto";
import type { LicenceRecord } from "./ports";

export const MIN_PROOF_KEY = 32;

export type ProofKey = (
  record: Pick<LicenceRecord, "licenceId" | "machineHash">,
) => Promise<string>;

const encoder = new TextEncoder();

/**
 * The keys a PC may prove it holds its licence with; the first is the one put into new licences.
 * A secret of its own survives a change of signing key. The keys made with the current and the
 * retired signers stay accepted, so a PC holding an older licence checks in and gets the new one.
 */
export function proofKeys(
  signer: Signer,
  secret?: string,
  retired: readonly Signer[] = [],
): [ProofKey, ...ProofKey[]] {
  const subject: (...args: Parameters<ProofKey>) => string = ({ licenceId, machineHash }) =>
    `modulus-pop:${licenceId}:${machineHash ?? ""}`;
  const fromSigner =
    (key: Signer): ProofKey =>
    async (record) =>
      toBase64Url(await key.sign(encoder.encode(subject(record))));
  const older = retired.map(fromSigner);
  if (!secret) return [fromSigner(signer), ...older];
  const own: ProofKey = (record) => hmacSha256Base64Url(secret, subject(record));
  return [own, fromSigner(signer), ...older];
}
