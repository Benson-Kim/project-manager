import { can } from "@/lib/auth/rbac";
import type { Session } from "@/lib/auth/types";
import { contentDisposition } from "@/lib/file-names";
import { takeUserSlot } from "@/lib/rate-limit";
import { isRowUnavailable } from "@/lib/row-access";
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

function status(code: number, headers: Record<string, string> = {}): Response {
  return new Response(null, { status: code, headers: { "Cache-Control": "no-store", ...headers } });
}

/** The 401 the route answers when nobody is signed in. */
export function refuseUnauthenticated(): Response {
  return status(401);
}

export async function transferExportRoute(
  session: Session,
  context: { params: Promise<{ id: string; module: string }> },
): Promise<Response> {
  const { id, module } = await context.params;
  const projectId = parseTransferProjectId(id);
  if (projectId === null || !isTransferModuleKey(module)) return status(404);

  const info = transferModuleInfo(module);
  if (!can(session.role, info.readPermission)) return status(404);

  const slot = takeUserSlot("exports", session.userId);
  if (!slot.allowed) {
    return status(429, { "Retry-After": String(slot.retryAfterSeconds) });
  }

  try {
    const file = await buildTransferExport(module, { projectId, actorUserId: session.userId });
    return new Response(file.contents, {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": contentDisposition(file.fileName),
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "frame-ancestors 'none'",
      },
    });
  } catch (err) {
    if (isRowUnavailable(err)) return status(404);
    throw err;
  }
}
