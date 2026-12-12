import { z } from "zod";
import { PASSWORD_DENYLIST } from "./password-denylist";

const MIN_PASSWORD_LENGTH = 12;
const MAX_PASSWORD_LENGTH = 128;

/**
 * Rejects pure short-cycle repetition ("aaaaaaaaaaaa", "abababababab", "123412341234")
 * and long strictly sequential ASCII runs ("abcdefghijkl", "012345678901", "zyxwvutsrqpo").
 */
export function hasWeakPasswordPattern(password: string): boolean {
  const trimmed = password.trim();
  if (trimmed.length < MIN_PASSWORD_LENGTH) return true;
  const lower = trimmed.toLowerCase();

  for (let period = 1; period <= 4; period++) {
    const unit = lower.slice(0, period);
    const repeated = unit.repeat(Math.ceil(lower.length / period)).slice(0, lower.length);
    if (lower === repeated) return true;
  }

  let run = 1;
  let lastDiff = 0;
  for (let i = 1; i < lower.length; i++) {
    const diff = lower.charCodeAt(i) - lower.charCodeAt(i - 1);
    const isAlnumPair = /[a-z0-9]/.test(lower[i] ?? "") && /[a-z0-9]/.test(lower[i - 1] ?? "");
    if (isAlnumPair && (diff === 1 || diff === -1) && (diff === lastDiff || run === 1)) {
      run += 1;
      lastDiff = diff;
      if (run >= 8) return true;
    } else {
      run = 1;
      lastDiff = 0;
    }
  }

  return false;
}

/**
 * Checks whether the password contains any meaningful identifier token (length >= 3)
 * derived from the account's username or display name.
 */
export function containsAccountIdentifier(
  password: string,
  identifiers: readonly (string | null | undefined)[],
): boolean {
  const normalized = password.toLowerCase();
  for (const raw of identifiers) {
    if (!raw) continue;
    const full = raw.trim().toLowerCase();
    if (full.length >= 3 && normalized.includes(full)) return true;
    for (const part of full.split(/[\s._-]+/)) {
      if (part.length >= 3 && normalized.includes(part)) return true;
    }
  }
  return false;
}

/**
 * Password policy (STANDARDS §4): min length 12, no composition rules,
 * top-10k denylist, repetition/sequence check. Kept separate from ./password
 * (argon2id hashing) so client components can share the schema without pulling
 * the native argon2 module into the browser bundle.
 */
export const passwordSchema = z
  .string()
  .min(MIN_PASSWORD_LENGTH, "Use at least 12 characters")
  .max(MAX_PASSWORD_LENGTH, "Use at most 128 characters")
  .refine((password) => password.trim().length >= MIN_PASSWORD_LENGTH, {
    message: "Use at least 12 non-space characters",
  })
  .refine((password) => !PASSWORD_DENYLIST.has(password.trim().toLowerCase()), {
    message: "That password is too common — pick something more unusual",
  })
  .refine((password) => !hasWeakPasswordPattern(password), {
    message: "Avoid repeated or sequential characters",
  });
