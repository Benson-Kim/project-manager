import { can } from "@/lib/auth/rbac";
import type { Role } from "@/lib/auth/types";
import { isDatabaseOutage } from "@/lib/errors";
import { listDiagrams } from "@/modules/bpmn/repository/diagrams";
import { listChecklists } from "@/modules/checklists/repository/checklists";
import { parseLocationFromHref, splitHref } from "@/modules/cross-links/schemas/location";
import type { StickyPreload } from "@/modules/cross-links/schemas/sticky-preload";
import { readPageStickies } from "@/modules/cross-links/server/page-stickies";
import {
  filterCanvases,
  parseWbsFilter,
  pickCanvas,
} from "@/modules/requirements/canvas/canvas-filter";
import { listCanvases } from "@/modules/requirements/repository/canvases";
import { listWhiteboards } from "@/modules/whiteboard/repository/whiteboards";

async function resolveDefaultWorkspaceEntityId(
  url: string,
  userId: number,
): Promise<number | null> {
  const { pathname, search } = splitHref(url);
  const parsed = parseLocationFromHref(pathname, search);
  if (!parsed || parsed.entityId !== null) return null;

  try {
    switch (parsed.moduleKey) {
      case "whiteboard": {
        const boards = await listWhiteboards(parsed.projectId, userId);
        return boards[0]?.WhiteboardId ?? null;
      }
      case "bpmn": {
        if (parsed.projectId === null) return null;
        const diagrams = await listDiagrams(parsed.projectId, userId);
        return diagrams[0]?.BpmnDiagramId ?? null;
      }
      case "checklists": {
        if (parsed.projectId === null) return null;
        const checklists = await listChecklists(parsed.projectId, userId);
        return checklists[0]?.ChecklistId ?? null;
      }
      case "deliverables-canvas": {
        if (parsed.projectId === null) return null;
        const canvases = await listCanvases(parsed.projectId, userId);
        const wbsRaw = new URLSearchParams(search).get("wbs") ?? undefined;
        const listed = filterCanvases(canvases, parseWbsFilter(wbsRaw));
        return pickCanvas(canvases, listed, undefined)?.RequirementCanvasId ?? null;
      }
      default:
        return null;
    }
  } catch (err) {
    if (isDatabaseOutage(err)) throw err;
    return null;
  }
}

/**
 * Resolves SSR cross-link stickies for the current AppLayout request, including the default
 * active entity on workspace routes (whiteboard, bpmn, checklists, deliverables canvas) so
 * initial client hydration matches the preloaded scope without flicker or duplicate fetches.
 */
export async function resolveLayoutPageStickies(
  url: string | null | undefined,
  session: { userId: number; role: Role } | null,
): Promise<StickyPreload | null> {
  if (!url || !session || !can(session.role, "cross-links:read")) return null;
  const defaultEntityId = await resolveDefaultWorkspaceEntityId(url, session.userId);
  return readPageStickies(url, session, defaultEntityId);
}
