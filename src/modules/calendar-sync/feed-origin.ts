/**
 * The address a calendar service can fetch a subscription link from, or null when there is none
 * (ADR-0086 §2.1). The desktop edition serves on a loopback address behind a per-launch token
 * (ADR-0032), which nothing outside the PC can reach, so it offers no link and its files carry no
 * link back to the app.
 */
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]", "::1", "0.0.0.0"]);

export function publicOrigin(authUrl: string | undefined = process.env.AUTH_URL): string | null {
  if (!authUrl) return null;
  let url: URL;
  try {
    url = new URL(authUrl);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (LOOPBACK.has(host) || host.endsWith(".localhost")) return null;
  return url.origin;
}
