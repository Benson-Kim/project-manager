/**
 * Why a provider did not do what was asked. Only `signin` asks the person to connect again;
 * `busy` and `unreachable` pass by themselves, `setup` is our app registration, `refused` is the
 * account or its organisation, `full` its storage.
 */
export type ProviderFault = "signin" | "busy" | "unreachable" | "setup" | "refused" | "full";

/** What a stored last error was about; the last two are changes left out of a run that went on. */
export const SYNC_ERROR_KINDS = [
  "signin",
  "busy",
  "unreachable",
  "setup",
  "refused",
  "full",
  "someRefused",
  "someUnreached",
] as const satisfies readonly (ProviderFault | "someRefused" | "someUnreached")[];
export type SyncErrorKind = (typeof SYNC_ERROR_KINDS)[number];

/** For logs. The person reads the sentences in src/lib/messages; nothing the provider sent is here. */
export const FAULT_DETAIL: Readonly<Record<ProviderFault, string>> = {
  signin: "The calendar service did not accept the sign-in.",
  busy: "The calendar service is busy.",
  unreachable: "The calendar service could not be reached.",
  setup: "The calendar service does not accept this app's registration.",
  refused: "The calendar service refused the request.",
  full: "The calendar storage is full.",
};

/** A Retry-After header, in seconds or as a date; undefined when there is none to go by. */
export function retryAfterMs(header: string | null, now: number = Date.now()): number | undefined {
  const value = header?.trim();
  if (!value) return undefined;
  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - now;
  return Number.isFinite(ms) ? Math.max(0, ms) : undefined;
}
