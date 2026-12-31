import { CalendarError } from "./two-way/calendar-port";
import { OAuthError } from "./two-way/oauth-client";
import { MAX_OBEYED_RETRY_AFTER_MS } from "./two-way/pacing";

const MAX_HOLD_MS = 60 * 60_000;
/** Connections a provider asked us to leave alone for a while, and until when. */
const heldUntil = new Map<number, number>();

export function holdOff(calendarConnectionId: number, error: unknown, now: Date): void {
  if (!(error instanceof CalendarError || error instanceof OAuthError)) return;
  const wait = error.retryAfterMs ?? 0;
  if (wait > MAX_OBEYED_RETRY_AFTER_MS)
    heldUntil.set(calendarConnectionId, now.getTime() + Math.min(wait, MAX_HOLD_MS));
}

export const isHeld = (calendarConnectionId: number, now: Date) =>
  (heldUntil.get(calendarConnectionId) ?? 0) > now.getTime();

/** A new sign-in was not what the provider asked to be left alone. */
export const releaseHold = (calendarConnectionId: number) => {
  heldUntil.delete(calendarConnectionId);
};
