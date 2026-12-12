import { resolveTimeZone } from "@/lib/local-time";
import { viewerTimeZone } from "@/lib/viewer-day";

/**
 * The zone a person's to-do times mean, read while they are signed in: their browser's zone, else
 * this computer's (on the desktop app that is their own PC), else UTC. Stored with the connection,
 * so a sync that runs with no one signed in still places 09:00 at 09:00 where they are.
 */
export async function personTimeZone(): Promise<string> {
  return resolveTimeZone({ override: (await viewerTimeZone()) ?? undefined });
}

/** The browser's zone when this request carries one, to refresh the stored zone after a move. */
export async function reportedTimeZone(): Promise<string | null> {
  return viewerTimeZone();
}
