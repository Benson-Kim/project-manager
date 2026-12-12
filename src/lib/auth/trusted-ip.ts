/**
 * Derive the real client IP from the request, trusting exactly
 * `TRUSTED_PROXY_COUNT` hops from the right of the X-Forwarded-For chain.
 *
 * Kept Next-free so both Auth.js authorize() and Server Actions / unit tests
 * can import it cleanly.
 */
export function getTrustedIp(headers: Headers | undefined, trustedProxyCount: number): string {
  if (trustedProxyCount <= 0) return "unknown";
  const xff = headers?.get("x-forwarded-for");
  if (!xff) return "unknown";
  const addrs = xff
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const candidateIndex = addrs.length - trustedProxyCount - 1;
  const ip = addrs[candidateIndex];
  return ip && ip.length > 0 ? ip : "unknown";
}
