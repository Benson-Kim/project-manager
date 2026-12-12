import argon2 from "argon2";
import { AppError } from "../errors";

/**
 * Password hashing (STANDARDS §4): argon2id m=19456 KiB, t=2, p=1 (OWASP
 * baseline). Server-only — argon2 is a native module; the shared zod policy
 * lives in ./password-policy so client bundles never import this file.
 */
const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
} as const;

/** Hard upper bound on UTF-8 byte length before passing inputs into native argon2id. */
export const MAX_PASSWORD_BYTES = 1024;

function withinByteLimit(password: string): boolean {
  return typeof password === "string" && Buffer.byteLength(password, "utf8") <= MAX_PASSWORD_BYTES;
}

export async function hashPassword(password: string): Promise<string> {
  if (!withinByteLimit(password)) {
    throw new AppError("VALIDATION", "Password exceeds maximum allowed length");
  }
  return argon2.hash(password, ARGON2_OPTIONS);
}

/** Constant-time verify; returns false on oversized inputs or malformed hashes instead of throwing. */
export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  if (!withinByteLimit(password)) return false;
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}
