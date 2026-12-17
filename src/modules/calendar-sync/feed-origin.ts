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

export interface ProjectLinkAddress {
  origin: string;
  /** Who can read a link made here: any calendar, or only the calendar apps on this PC. */
  reach: "anywhere" | "this-computer";
}

/**
 * The address a project's calendar link is made with. Besides the web edition's own, the desktop
 * edition has a fixed local one that answers only these links (electron/calendar-feed.ts), and
 * gives its port here while it is open. Null when there is neither.
 */
export function projectLinkAddress(
  env: Record<string, string | undefined> = process.env,
): ProjectLinkAddress | null {
  const origin = publicOrigin(env.AUTH_URL);
  if (origin !== null) return { origin, reach: "anywhere" };
  const port = Number(env.CALENDAR_FEED_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) return null;
  return { origin: `http://127.0.0.1:${port}`, reach: "this-computer" };
}
