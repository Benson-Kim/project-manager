import type { CalendarProvider, OAuthProvider } from "./providers";
import { parseTokenKey } from "./token-crypto";

export {
  CALENDAR_PROVIDERS,
  OAUTH_PROVIDERS,
  type CalendarProvider,
  type OAuthProvider,
} from "./providers";

export type ProviderClient = { clientId: string; clientSecret: string | null };

export type CalendarSyncConfig = {
  tokenKey: Buffer | null;
  clients: Record<OAuthProvider, ProviderClient | null>;
  redirectUri: string | null;
  /** The desktop app: its key belongs to this computer's Windows user, so another PC's tokens cannot be opened here. */
  keyPerComputer: boolean;
};

type EnvSource = Record<string, string | undefined>;

function client(env: EnvSource, name: string): ProviderClient | null {
  const clientId = env[`CALENDAR_${name}_CLIENT_ID`]?.trim();
  if (!clientId) return null;
  return { clientId, clientSecret: env[`CALENDAR_${name}_CLIENT_SECRET`]?.trim() || null };
}

function loopbackPort(env: EnvSource): number | null {
  const port = Number(env.CALENDAR_LOOPBACK_PORT);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : null;
}

function redirectUri(env: EnvSource, port: number | null): string | null {
  if (port !== null) return `http://127.0.0.1:${port}/callback`;
  const base = env.AUTH_URL?.trim();
  if (!base) return null;
  try {
    const url = new URL("/api/calendar-sync/callback", base);
    return url.protocol === "https:" || url.hostname === "localhost" ? url.toString() : null;
  } catch {
    return null;
  }
}

export function readCalendarSyncConfig(env: EnvSource = process.env): CalendarSyncConfig {
  const port = loopbackPort(env);
  return {
    tokenKey: parseTokenKey(env.CALENDAR_TOKEN_KEY),
    clients: { google: client(env, "GOOGLE"), microsoft: client(env, "MICROSOFT") },
    redirectUri: redirectUri(env, port),
    keyPerComputer: port !== null,
  };
}

export function providerReady(config: CalendarSyncConfig, provider: CalendarProvider): boolean {
  if (!config.tokenKey) return false;
  if (provider === "icloud") return true;
  return config.clients[provider] !== null && config.redirectUri !== null;
}
