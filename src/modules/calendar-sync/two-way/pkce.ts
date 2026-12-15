import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export type PkcePair = { verifier: string; challenge: string; method: "S256" };

export function randomUrlToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier, "ascii").digest("base64url");
}

export function createPkcePair(): PkcePair {
  const verifier = randomUrlToken(32);
  return { verifier, challenge: pkceChallenge(verifier), method: "S256" };
}

export function sameToken(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  return left.length === right.length && left.length > 0 && timingSafeEqual(left, right);
}
