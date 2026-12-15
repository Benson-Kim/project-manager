import { can } from "@/lib/auth/rbac";
import type { Session } from "@/lib/auth/types";
import { contentDisposition } from "@/lib/file-names";
import { failedDownload, refuseBusyDownload, refuseDownload } from "@/lib/download-refusal";
import { fileReply } from "@/lib/http-replies";
import { takeUserSlot } from "@/lib/rate-limit";
import { buildTransferExport } from "./export-file";
import { isTransferModuleKey } from "./module-keys";
import { transferModuleInfo } from "./modules";

/**
 * The one download a saved copy comes through, for every module that travels. It is the shape the
 * report downloads already use: the browser follows an ordinary link, the server answers with the
 * file and the headers a download needs, and nothing passes through a page's own memory on the
 * way to disk.
 *
 * A project the person cannot open answers the same way a project that is not there does, so the
 * route cannot be used to find out which projects exist. It shares the per-person export window
 * with the other file routes.
 */

const ID_PATTERN = /^[1-9]\d{0,9}$/;
const MAX_ID = 2_147_483_647;

export function parseTransferProjectId(raw: string): number | null {
  if (!ID_PATTERN.test(raw)) return null;
  const value = Number(raw);
  return value <= MAX_ID ? value : null;
}

/** The 401 the route answers when nobody is signed in. */
export function refuseUnauthenticated(request: Request): Response {
  return refuseDownload(request, 401);
}

export async function transferExportRoute(
  request: Request,
  session: Session,
  context: { params: Promise<{ id: string; module: string }> },
): Promise<Response> {
  const { id, module } = await context.params;
  const projectId = parseTransferProjectId(id);
  if (projectId === null || !isTransferModuleKey(module)) return refuseDownload(request, 404);

  const info = transferModuleInfo(module);
  if (!can(session.role, info.readPermission)) return refuseDownload(request, 404);

  const slot = takeUserSlot("exports", session.userId);
  if (!slot.allowed) {
    return refuseBusyDownload(request, slot);
  }

  try {
    const file = await buildTransferExport(module, { projectId, actorUserId: session.userId });
    return fileReply(file.contents, {
      contentType: "application/json; charset=utf-8",
      disposition: contentDisposition(file.fileName),
    });
  } catch (err) {
    return failedDownload(request, `transfer.${module}`, err);
  }
}
