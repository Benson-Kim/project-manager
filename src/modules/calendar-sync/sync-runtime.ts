import {
  CALENDAR_PROVIDERS,
  type CalendarProvider,
  type CalendarSyncConfig,
  providerReady,
  readCalendarSyncConfig,
} from "./two-way/sync-config";
import { createTokenCipher, type TokenCipher } from "./two-way/token-crypto";

export type SyncRuntime = { config: CalendarSyncConfig; cipher: TokenCipher | null };

/** The release's calendar settings and the token cipher; no cipher when no key is configured. */
export function calendarSyncRuntime(env: NodeJS.ProcessEnv = process.env): SyncRuntime {
  const config = readCalendarSyncConfig(env);
  return { config, cipher: config.tokenKey ? createTokenCipher(config.tokenKey) : null };
}

/** Which calendars this release can connect to: none without a token key. */
export function readyProviders(runtime: SyncRuntime): Record<CalendarProvider, boolean> {
  return Object.fromEntries(
    CALENDAR_PROVIDERS.map((provider) => [
      provider,
      runtime.cipher !== null && providerReady(runtime.config, provider),
    ]),
  ) as Record<CalendarProvider, boolean>;
}
