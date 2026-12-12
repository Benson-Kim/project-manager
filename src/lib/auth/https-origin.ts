/**
 * Shared origin/protocol checks for HTTPS-only security headers and cookies.
 * Loopback hosts (127.0.0.1, localhost, ::1) never emit HSTS or
 * upgrade-insecure-requests so desktop/dev HTTP stays functional.
 */

export function isLoopbackHostname(hostname: string): boolean {
  const lower = hostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  return lower === "localhost" || lower === "127.0.0.1" || lower === "::1";
}

export function parseHttpUrl(raw: string | undefined): URL | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

export function isHttpsPublicOrigin(authUrlRaw: string | undefined): boolean {
  const url = parseHttpUrl(authUrlRaw);
  return Boolean(url && url.protocol === "https:" && !isLoopbackHostname(url.hostname));
}
