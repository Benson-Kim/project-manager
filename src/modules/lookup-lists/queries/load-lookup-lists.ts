import type { Session } from "@/lib/auth/types";
import type { LookupListKey, LookupLists } from "@/lib/lookup-lists";
import { getCanEditLookupLists, getLookupLists } from "../repository/lookup-lists";

/**
 * What a list page passes to <LookupListsScope>: the lists its columns, sheet
 * and filters use, and whether the viewer may edit them (ADR-0022): Admins, and
 * Managers of a live project until the role matrix arrives (docs/PLAN.md §12).
 */
export async function loadLookupLists(
  keys: readonly LookupListKey[],
  session: Session,
): Promise<{ lists: LookupLists; canEdit: boolean }> {
  const [lists, canEdit] = await Promise.all([
    getLookupLists(keys, session.userId),
    session.role === "Admin" ? true : getCanEditLookupLists(session.userId),
  ]);
  return { lists, canEdit };
}
