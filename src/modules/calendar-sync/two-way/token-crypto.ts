import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";

const FORMAT = 1;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;
export const SEALED_MIN_BYTES = 1 + IV_BYTES + TAG_BYTES;

export type SealContext = { userId: number; purpose: string };

export type TokenCipher = {
  seal(plain: string, context: SealContext): Buffer;
  open(sealed: Buffer, context: SealContext): string;
  /** A keyed hash, in hex: the same value and key always give the same one. */
  fingerprint(value: string): string;
};

export class SealedValueError extends Error {
  constructor() {
    super("Stored calendar credentials cannot be read.");
    this.name = "SealedValueError";
  }
}

export function parseTokenKey(raw: string | undefined): Buffer | null {
  const text = raw?.trim();
  if (!text) return null;
  const key = Buffer.from(text, "base64");
  return key.length === KEY_BYTES ? key : null;
}

function aad(context: SealContext): Buffer {
  return Buffer.from(`${context.purpose}:${context.userId}`, "utf8");
}

export function createTokenCipher(key: Buffer): TokenCipher {
  if (key.length !== KEY_BYTES) throw new Error("Calendar token key must be 32 bytes.");
  const secret = Buffer.from(key);
  // A key of its own, so no hash is ever made with the sealing key itself.
  const hashKey = createHmac("sha256", secret).update("calendar-fingerprint").digest();
  return {
    fingerprint: (value) => createHmac("sha256", hashKey).update(value, "utf8").digest("hex"),
    seal(plain, context) {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv("aes-256-gcm", secret, iv);
      cipher.setAAD(aad(context));
      const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
      return Buffer.concat([Buffer.from([FORMAT]), iv, cipher.getAuthTag(), body]);
    },
    open(sealed, context) {
      if (sealed.length < SEALED_MIN_BYTES || sealed[0] !== FORMAT) throw new SealedValueError();
      const iv = sealed.subarray(1, 1 + IV_BYTES);
      const tag = sealed.subarray(1 + IV_BYTES, SEALED_MIN_BYTES);
      try {
        const decipher = createDecipheriv("aes-256-gcm", secret, iv);
        decipher.setAAD(aad(context));
        decipher.setAuthTag(tag);
        return Buffer.concat([
          decipher.update(sealed.subarray(SEALED_MIN_BYTES)),
          decipher.final(),
        ]).toString("utf8");
      } catch {
        throw new SealedValueError();
      }
    },
  };
}
