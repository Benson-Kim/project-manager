"use server";

import { cookies, headers } from "next/headers";
import { z } from "zod";
import { parseHttpUrl } from "@/lib/auth/https-origin";
import { auth } from "@/lib/auth/provider";
import { getEnv } from "@/lib/env";
import { listLayoutSchema } from "@/lib/list-layout";
import { VIEW_MODES } from "@/lib/list-params";
import { takeUserSlot } from "@/lib/rate-limit";
import { setListLayout, setViewPreference } from "@/lib/repositories/view-preference";
import { VIEW_PREFERENCE_MODULES } from "@/lib/view-preference-modules";

const moduleKeySchema = z.enum(VIEW_PREFERENCE_MODULES);

const inputSchema = z.object({
  moduleKey: moduleKeySchema,
  viewMode: z.enum(VIEW_MODES),
});

const layoutInput = z.object({
  moduleKey: moduleKeySchema,
  /** Column order, widths and row height; null resets to the module's default. */
  layout: listLayoutSchema.nullable(),
});

async function shouldSetSecureCookie(): Promise<boolean> {
  const authUrl = parseHttpUrl(process.env.AUTH_URL);
  if (authUrl) return authUrl.protocol === "https:";
  try {
    const trustedProxies = getEnv().TRUSTED_PROXY_COUNT;
    if (trustedProxies > 0) {
      const rawProto = (await headers()).get("x-forwarded-proto");
      if (!rawProto) return false;
      const hops = rawProto.split(",").map((p) => p.trim().toLowerCase());
      if (hops.some((p) => !p)) return false;
      const idx = hops.length >= trustedProxies ? hops.length - trustedProxies : hops.length - 1;
      return hops[idx] === "https";
    }
  } catch {
    // Missing DB env or non-request context in unit tests -> default false.
  }
  return false;
}

/**
 * Preference write. Documented exemption from the action() wrapper and audit log
 * (STANDARDS §6): per-user UI preference, not domain data — authenticated first
 * (blocking unauthenticated and MustChangePassword callers), throttled per user,
 * validated against a closed moduleKey allowlist, and stored with HttpOnly.
 */
export async function saveViewPreference(rawInput: unknown): Promise<void> {
  const session = await auth.getSession();
  if (!session) return;
  if (!takeUserSlot("actions", session.userId).allowed) return;

  const parsed = inputSchema.safeParse(rawInput);
  if (!parsed.success) return;
  const { moduleKey, viewMode } = parsed.data;

  const cookieStore = await cookies();
  cookieStore.set(`view:${moduleKey}`, viewMode, {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    httpOnly: true,
    sameSite: "lax",
    secure: await shouldSetSecureCookie(),
  });

  try {
    await setViewPreference(session.userId, moduleKey, viewMode);
  } catch {
    // Preference persistence is best-effort; the cookie already applied.
  }
}

/**
 * Datasheet layout (ADR-0023, migration 019) — same exemption as the view
 * mode: a per-user UI preference. Authenticated + throttled + allowlisted.
 */
export async function saveListLayout(rawInput: unknown): Promise<boolean> {
  const session = await auth.getSession();
  if (!session) return false;
  if (!takeUserSlot("actions", session.userId).allowed) return false;

  const parsed = layoutInput.safeParse(rawInput);
  if (!parsed.success) return false;
  try {
    await setListLayout(session.userId, parsed.data.moduleKey, parsed.data.layout);
    return true;
  } catch {
    return false;
  }
}
