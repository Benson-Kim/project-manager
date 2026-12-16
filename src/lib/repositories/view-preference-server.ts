import { cookies } from "next/headers";
import { z } from "zod";
import { auth } from "@/lib/auth/provider";
import { isDatabaseOutage } from "@/lib/errors";
import type { ViewMode } from "@/lib/list-params";
import { VIEW_PREFERENCE_MODULES, type ViewPreferenceModule } from "@/lib/view-preference-modules";
import { getViewPreference } from "./view-preference";

const moduleKeySchema = z.enum(VIEW_PREFERENCE_MODULES);

/**
 * Server-side resolution for a page: proc (when signed in) -> cookie -> default.
 * Kept outside any "use server" module so unauthenticated callers cannot invoke
 * it as a public Server Action endpoint.
 */
export async function resolveViewPreference(moduleKey: ViewPreferenceModule): Promise<ViewMode> {
  const parsedKey = moduleKeySchema.safeParse(moduleKey);
  if (!parsedKey.success) return "grid";

  const session = await auth.getSession();
  if (session) {
    try {
      const stored = await getViewPreference(session.userId, parsedKey.data);
      if (stored) return stored;
    } catch (err) {
      if (isDatabaseOutage(err)) throw err;
      // Fall through to cookie.
    }
  }
  const cookieStore = await cookies();
  const fromCookie = cookieStore.get(`view:${parsedKey.data}`)?.value;
  return fromCookie === "list" ? "list" : "grid";
}
