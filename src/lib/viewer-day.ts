import { cookies } from "next/headers";
import {
  VIEWER_TIME_ZONE_COOKIE,
  dayInZone,
  isValidTimeZone,
  wallClockInZone,
} from "@/lib/local-time";

/** Anything longer or stranger than this is not a zone name; the cookie is viewer-controlled. */
const ZONE_SHAPE = /^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/;

/** The zone a cookie value names, or null when it is absent, malformed or unknown to the runtime. */
export function parseViewerTimeZone(raw: string | undefined): string | null {
  if (!raw) return null;
  // A browser holds whatever cookie it is given, and a stray percent sign makes decoding throw.
  let value: string;
  try {
    value = decodeURIComponent(raw);
  } catch {
    return null;
  }
  return ZONE_SHAPE.test(value) && isValidTimeZone(value) ? value : null;
}

/** The viewer's validated IANA time zone from the cookie, or null outside a request or before it is set. */
export async function viewerTimeZone(): Promise<string | null> {
  try {
    const store = await cookies();
    return parseViewerTimeZone(store.get(VIEWER_TIME_ZONE_COOKIE)?.value);
  } catch {
    return null;
  }
}

/**
 * The day the viewer is on, "YYYY-MM-DD" (ADR-0077). Every screen that asks "what day is it now"
 * reads it here, so no two screens disagree. Falls back to the server's UTC day for the first
 * request of a browser, before the shell has written the cookie.
 */
export async function viewerToday(now: Date = new Date()): Promise<string> {
  return dayInZone(await viewerTimeZone(), now);
}

/** The viewer's wall clock as a UTC-encoded Date for SQL @LocalNow parameters, or null when unknown. */
export async function viewerWallClock(now: Date = new Date()): Promise<Date | null> {
  const zone = await viewerTimeZone();
  return zone ? wallClockInZone(zone, now) : null;
}

/** The viewer's calendar day as a UTC-midnight Date for SQL @Today DATE parameters, or null when unknown. */
export async function viewerTodayDate(now: Date = new Date()): Promise<Date | null> {
  const zone = await viewerTimeZone();
  if (!zone) return null;
  const day = dayInZone(zone, now);
  return new Date(`${day}T00:00:00Z`);
}
