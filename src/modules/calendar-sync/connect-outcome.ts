export const CONNECT_OUTCOMES = [
  "connected",
  "refused",
  "expired",
  "unavailable",
  "not-set-up",
] as const;
export type ConnectOutcome = (typeof CONNECT_OUTCOMES)[number];

/** Where the browser lands after a calendar sign-in: the calendar card in Settings. */
export function connectOutcomePath(outcome: ConnectOutcome): string {
  return `/settings?calendar=${outcome}#settings-calendar-sync`;
}

export function readConnectOutcome(value: unknown): ConnectOutcome | null {
  return typeof value === "string" && (CONNECT_OUTCOMES as readonly string[]).includes(value)
    ? (value as ConnectOutcome)
    : null;
}
