import { auth } from "./auth/provider";
import { failedDownload, refuseBusyDownload, refuseDownload } from "./download-refusal";
import { acquireExportSlot } from "./export-limit";
import { fileReply } from "./http-replies";
import { takeUserSlot } from "./rate-limit";
import { enrichRequestContext, withRequestContext } from "./request-context";
import { logRefusal } from "./refusal-log";

export interface ExportFile {
  body: BodyInit;
  contentType: "text/csv; charset=utf-8" | "application/pdf";
  /** Built from ids only: nothing a user typed may reach a header. */
  fileName: string;
  headers?: Record<string, string>;
}

export interface ExportRequest<TParams> {
  request: Request;
  params: TParams;
  userId: number;
}

/**
 * A GET that downloads a project's records as a file. Signed-in only, within the person's export
 * window and the server's concurrent-export limit (429). `build` returns null for a record that is
 * absent or that the reader may not open: both answer 404, so the route never tells them apart.
 */
export function exportRoute<TParams>(
  name: string,
  build: (input: ExportRequest<TParams>) => Promise<ExportFile | null>,
): (request: Request, context: { params: Promise<TParams> }) => Promise<Response> {
  return (request, { params }) =>
    withRequestContext(request, async () => {
      let session: Awaited<ReturnType<typeof auth.getSession>>;
      try {
        session = await auth.getSession();
      } catch (err) {
        return failedDownload(request, name, err);
      }
      if (!session) {
        logRefusal("exports", "unauthenticated");
        return refuseDownload(request, 401);
      }
      enrichRequestContext({ userId: session.userId });
      const slot = takeUserSlot("exports", session.userId);
      if (!slot.allowed) {
        logRefusal("exports", "rate-limited");
        return refuseBusyDownload(request, slot);
      }
      const lease = acquireExportSlot(session.userId);
      if (!lease.acquired) {
        logRefusal("exports", "concurrency-limited");
        return refuseBusyDownload(request, lease);
      }

      try {
        const file = await build({ request, params: await params, userId: session.userId });
        if (!file) return refuseDownload(request, 404);
        return fileReply(file.body, {
          contentType: file.contentType,
          disposition: `attachment; filename="${file.fileName}"`,
          headers: file.headers,
        });
      } catch (err) {
        return failedDownload(request, name, err);
      } finally {
        lease.release();
      }
    });
}
