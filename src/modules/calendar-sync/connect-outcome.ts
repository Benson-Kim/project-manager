import { calendarConnect } from "../../lib/messages/calendar";
import { calendarSync } from "../../lib/messages/projects";

const M = calendarSync.twoWay;

/** Sent to the open page when the desktop app finishes a sign-in without leaving it. */
export const CALENDAR_SIGN_IN_EVENT = "calendar-sign-in";

export const CONNECT_OUTCOMES = [
  "connected",
  "connected-other",
  "refused",
  "expired",
  "unavailable",
  "not-set-up",
  "no-access",
] as const;
export type ConnectOutcome = (typeof CONNECT_OUTCOMES)[number];

export const CONNECT_OUTCOME_TEXT: Readonly<Record<ConnectOutcome, string>> = {
  connected: M.connected,
  "connected-other": calendarConnect.otherAccountConnected,
  refused: M.connectRefused,
  expired: M.connectExpired,
  unavailable: M.connectUnavailable,
  "not-set-up": M.notSetUp,
  "no-access": calendarConnect.noCalendarAccess,
};

/** Where the browser lands after a calendar sign-in: the calendar card in Settings. */
export function connectOutcomePath(outcome: ConnectOutcome): string {
  return `/settings?calendar=${outcome}#settings-calendar-sync`;
}

export function readConnectOutcome(value: unknown): ConnectOutcome | null {
  return typeof value === "string" && (CONNECT_OUTCOMES as readonly string[]).includes(value)
    ? (value as ConnectOutcome)
    : null;
}
