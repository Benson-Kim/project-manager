import { createHash, timingSafeEqual } from "node:crypto";
import { getEnv } from "@/lib/env";
import { resolveTrustedIp } from "@/lib/net/client-ip";

function sha256Digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/** True when the request carries `Bearer <expected>`, compared as equal-length digests in constant time. */
export function hasDispatchToken(request: Request, expected: string): boolean {
  const value = request.headers.get("authorization");
  if (!value?.startsWith("Bearer ")) return false;
  const supplied = sha256Digest(value.slice("Bearer ".length));
  const target = sha256Digest(expected);
  return supplied.length === target.length && timingSafeEqual(supplied, target);
}

/** The rate-limit bucket that counts wrong tokens, one per trusted client address. */
export function badTokenBucket(scope: string, request: Request): string {
  try {
    const { ip } = resolveTrustedIp(request.headers, getEnv().TRUSTED_PROXY_COUNT);
    return `${scope}:auth:${ip}`;
  } catch {
    return `${scope}:auth:unknown`;
  }
}
