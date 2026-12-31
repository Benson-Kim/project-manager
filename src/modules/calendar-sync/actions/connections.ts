"use server";

import { cookies } from "next/headers";
import { z } from "zod";
import { action } from "@/lib/action";
import { AppError } from "@/lib/errors";
import { calendarSyncFaults } from "@/lib/messages/calendar";
import { calendarSync } from "@/lib/messages/projects";
import { safeErrorMeta } from "@/lib/log";
import { takeUserSlot } from "@/lib/rate-limit";
import { saveConnectedAccount } from "../connect-account";
import {
  type ConnectionForSync,
  deleteCalendarConnection,
  findAccountCalendar,
  getConnectionForSync,
  listMyCalendarConnections,
} from "../repository/calendar-connection";
import { queueOwnCalendarSync } from "../own-calendars";
import { syncConnection } from "../sync-connection";
import { calendarSyncRuntime, readyProviders } from "../sync-runtime";
import { accountHashes } from "../two-way/account-identity";
import { CalendarError } from "../two-way/calendar-port";
import { icloudCalendar } from "../two-way/icloud-calendar";
import { authorizeUrl, revokeAtProvider } from "../two-way/oauth-client";
import { PENDING_COOKIE, PENDING_TTL_MS, sealPending } from "../two-way/pending-authorization";
import { personTimeZone, reportedTimeZone } from "../two-way/person-time-zone";
import { createPkcePair, randomUrlToken } from "../two-way/pkce";
import {
  CALENDAR_PROVIDERS,
  OAUTH_PROVIDERS,
  type OAuthProvider,
  providerReady,
} from "../two-way/sync-config";

const NOT_SET_UP_MESSAGE = "Calendar sync is not set up in this version.";
const ICLOUD_REFUSED = "Apple did not accept that Apple ID and app-specific password.";

const noInput = z.object({}).strict();
const byId = z.object({ calendarConnectionId: z.number().int().positive() }).strict();
const startInput = z.object({ provider: z.enum(OAUTH_PROVIDERS) }).strict();
const icloudInput = z
  .object({
    appleId: z.string().trim().toLowerCase().email().max(254),
    appPassword: z
      .string()
      .transform((value) => value.replace(/[\s-]/g, "").toLowerCase())
      .pipe(z.string().regex(/^[a-z]{16}$/, "Enter the 16-letter app-specific password.")),
  })
  .strict();

const notSetUp = { outcome: "not-set-up", message: NOT_SET_UP_MESSAGE } as const;

function icloudFailure({ kind }: CalendarError): string {
  if (kind === "signin") return ICLOUD_REFUSED;
  if (kind === "refused" || kind === "item") return calendarSyncFaults.refused("iCloud");
  if (kind === "full") return calendarSyncFaults.full("iCloud");
  return calendarSync.twoWay.connectUnavailable;
}

function readyRuntime(provider: (typeof CALENDAR_PROVIDERS)[number]) {
  const runtime = calendarSyncRuntime();
  if (!runtime.cipher || !providerReady(runtime.config, provider)) return null;
  return { config: runtime.config, cipher: runtime.cipher };
}

/** The person's own connections, and which calendars this version can connect to. */
export const listCalendarConnectionsAction = action({
  name: "calendar-sync.listConnections",
  schema: noInput,
  permission: "todo-items:read",
  licence: "read",
  handler: async (_input, ctx) => {
    const ready = readyProviders(calendarSyncRuntime());
    return { connections: await listMyCalendarConnections(ctx.session.userId), ready };
  },
});

/** The provider's sign-in address; the code comes back to the callback route. */
export const startCalendarConnectAction = action({
  name: "calendar-sync.startConnect",
  schema: startInput,
  permission: "todo-items:read",
  licence: "read",
  handler: async (input, ctx) => {
    const provider: OAuthProvider = input.provider;
    const runtime = readyRuntime(provider);
    const client = runtime?.config.clients[provider];
    const redirectUri = runtime?.config.redirectUris[provider];
    if (!runtime || !client || !redirectUri) return notSetUp;
    const { cipher } = runtime;
    const connected = (await listMyCalendarConnections(ctx.session.userId)).find(
      (connection) => connection.provider === provider,
    );
    const pkce = createPkcePair();
    const state = randomUrlToken();
    const sealed = sealPending(cipher, ctx.session.userId, {
      provider,
      state,
      verifier: pkce.verifier,
      redirectUri,
      expiresAt: Date.now() + PENDING_TTL_MS,
    });
    (await cookies()).set(PENDING_COOKIE, sealed, {
      httpOnly: true,
      secure: redirectUri.startsWith("https:"),
      sameSite: "lax",
      path: "/",
      maxAge: PENDING_TTL_MS / 1000,
    });
    const url = authorizeUrl(provider, client, {
      redirectUri,
      state,
      challenge: pkce.challenge,
      loginHint: connected?.accountEmail,
    });
    return { outcome: "redirect", url } as const;
  },
});

/** Connects iCloud after Apple accepts the app-specific password; the password never comes back. */
export const connectIcloudAction = action({
  name: "calendar-sync.connectIcloud",
  schema: icloudInput,
  permission: "todo-items:read",
  licence: "read",
  handler: async (input, ctx) => {
    const runtime = readyRuntime("icloud");
    if (!runtime) return notSetUp;
    if (!takeUserSlot("calendarSignIns", ctx.session.userId).allowed) {
      throw new AppError("RATE_LIMITED", "Too many calendar sign-ins");
    }
    const timeZone = await personTimeZone();
    const port = icloudCalendar(fetch, input, timeZone);
    const account = { email: input.appleId, subject: null };
    const known = await findAccountCalendar(ctx.session.userId, {
      provider: "icloud",
      accountEmail: account.email,
      ...accountHashes(runtime.cipher, "icloud", account),
    });
    let calendarId: string;
    try {
      calendarId = await port.ensureCalendar(known);
    } catch (err) {
      if (!(err instanceof CalendarError)) throw err;
      return { outcome: "refused", message: icloudFailure(err) } as const;
    }
    const saved = await saveConnectedAccount(ctx.session.userId, runtime.cipher, {
      provider: "icloud",
      account,
      secret: input.appPassword,
      clientId: null,
      calendarId,
      timeZone,
    });
    return { outcome: "connected", ...saved } as const;
  },
});

/** `failed` when the provider offers to withdraw access and this did not manage it. */
type Revocation = "done" | "failed" | "not-offered";

async function revoke(connection: ConnectionForSync): Promise<Revocation> {
  const { provider, userId, sealedRefreshToken } = connection;
  const { cipher } = calendarSyncRuntime();
  if (provider === "icloud") return "not-offered";
  if (!cipher) return "failed";
  try {
    const grant = cipher.open(sealedRefreshToken, { userId, purpose: provider });
    const answer = await revokeAtProvider(fetch, provider, grant);
    return answer === "revoked" ? "done" : "not-offered";
  } catch (err) {
    console.warn("calendar-sync.revoke failed", safeErrorMeta(err));
    return "failed";
  }
}

/** Withdraws the app's access at the provider where it offers that, then drops the sign-in. */
export const deleteCalendarConnectionAction = action({
  name: "calendar-sync.deleteConnection",
  schema: byId,
  permission: "todo-items:read",
  licence: "read",
  handler: async (input, ctx) => {
    const userId = ctx.session.userId;
    const connection = await getConnectionForSync(userId, input.calendarConnectionId);
    const revocation = await revoke(connection);
    const { cipher } = calendarSyncRuntime();
    const hashes =
      cipher &&
      accountHashes(cipher, connection.provider, {
        email: connection.accountEmail,
        subject: null,
      });
    await deleteCalendarConnection(userId, input.calendarConnectionId, hashes?.emailHash ?? null);
    return { revocation };
  },
});

/** Syncs one of the person's connections now, in the zone their browser reports; it moves to-dos, so a read-only licence stops it. */
export const syncCalendarConnectionAction = action({
  name: "calendar-sync.syncNow",
  schema: byId,
  permission: "todo-items:read",
  handler: async (input, ctx) => {
    const runtime = calendarSyncRuntime();
    if (!runtime.cipher) return { state: "not-set-up" } as const;
    return syncConnection(ctx.session.userId, input.calendarConnectionId, {
      config: runtime.config,
      cipher: runtime.cipher,
      fetch,
      now: new Date(),
      reportedZone: await reportedTimeZone(),
    });
  },
});

/** The desktop's timer: syncs the person's calendars after the reply. The server edition's scheduled job does this there. */
export const syncMyCalendarsAction = action({
  name: "calendar-sync.syncMine",
  schema: noInput,
  permission: "todo-items:read",
  handler: async (_input, ctx) => {
    if (calendarSyncRuntime().config.keyPerComputer) await queueOwnCalendarSync(ctx.session.userId);
    return null;
  },
});
