import { isDatabaseOutage } from "@/lib/errors";
import { safeErrorMeta } from "@/lib/log";
import { can } from "@/lib/auth/rbac";
import type { Role } from "@/lib/auth/types";
import { listCrossLinksForLocation } from "../repository/cross-links";
import { listPageNotesForLocation } from "../repository/page-notes";
import {
  isWorkspaceScopedModule,
  locationScopeKey,
  parseLocationFromHref,
  splitHref,
} from "../schemas/location";
import type { StickyPreload } from "../schemas/sticky-preload";

/**
 * The screen's stickies, read with the page rather than after it.
 *
 * The board used to ask /api/cross-links/stickies from an effect, so a note only came back once
 * the whole page had loaded and hydrated. Reading it here puts it in the first paint. The route
 * stays: it is what the board uses when the screen moves, and when another window saves.
 *
 * The checks are the route's own — a session, the global cross-links:read role, and the actor's
 * id handed to the procs, which decide what inside a project they may see. The address comes from
 * the proxy, which overwrites whatever the browser sent, and only an allowlisted screen parses
 * into a location at all.
 */
export async function readPageStickies(
  url: string | null | undefined,
  session: { userId: number; role: Role } | null,
  defaultEntityId: number | null = null,
): Promise<StickyPreload | null> {
  if (!url || !session || !can(session.role, "cross-links:read")) return null;
  const { pathname, search } = splitHref(url);
  const location = parseLocationFromHref(pathname, search, defaultEntityId);
  if (!location) return null;

  const query = {
    moduleKey: location.moduleKey,
    projectId: location.projectId,
    entityId: isWorkspaceScopedModule(location.moduleKey) ? location.entityId : null,
  };
  try {
    const [links, notes] = await Promise.all([
      listCrossLinksForLocation(query, session.userId),
      listPageNotesForLocation(query, session.userId),
    ]);
    return { scopeKey: locationScopeKey(query), links, notes };
  } catch (err) {
    if (isDatabaseOutage(err)) throw err;
    console.warn("[fallback]", {
      scope: "cross-links.readPageStickies",
      reason: safeErrorMeta(err).message,
    });
    return null;
  }
}
