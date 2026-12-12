import { z } from "zod";
import { auth } from "@/lib/auth/provider";
import { toCsv } from "@/lib/csv";
import { acquireExportSlot } from "@/lib/export-limit";
import { safeErrorMeta } from "@/lib/log";
import { takeUserSlot } from "@/lib/rate-limit";
import { logRefusal } from "@/lib/refusal-log";
import { isRowUnavailable } from "@/lib/row-access";
import { financialCsvRows } from "@/modules/financials/calc/export";
import { getFinancialSheet } from "@/modules/financials/repository/financials";
import { getProjectPermissions } from "@/modules/projects/repository/project-access";

/**
 * GET /projects/<id>/financials/<financialId>/export — the financial as CSV
 * (ADR-0029). Reading needs Viewer on the financial's project (the proc); a
 * financial of another project than the path's is not found, like an
 * inaccessible one. The file name is built from the id only, never from the
 * title, so nothing user-typed reaches a header.
 */
export const dynamic = "force-dynamic";

const idSchema = z.coerce.number().int().positive();

function status(code: number): Response {
  return new Response(null, { status: code, headers: { "Cache-Control": "no-store" } });
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; financialId: string }> },
) {
  const session = await auth.getSession();
  if (!session) {
    logRefusal("exports", "unauthenticated");
    return status(401);
  }
  const slot = takeUserSlot("exports", session.userId);
  if (!slot.allowed) {
    logRefusal("exports", "rate-limited");
    return new Response(null, {
      status: 429,
      headers: { "Retry-After": String(slot.retryAfterSeconds), "Cache-Control": "no-store" },
    });
  }
  const lease = acquireExportSlot(session.userId);
  if (!lease.acquired) {
    logRefusal("exports", "concurrency-limited");
    return new Response(null, {
      status: 429,
      headers: { "Retry-After": String(lease.retryAfterSeconds), "Cache-Control": "no-store" },
    });
  }
  const { id, financialId } = await params;
  const projectId = idSchema.safeParse(id);
  const sheetId = idSchema.safeParse(financialId);
  if (!projectId.success || !sheetId.success) {
    lease.release();
    return status(404);
  }

  try {
    const allows = await getProjectPermissions(projectId.data, session.userId);
    if (!allows("financials:read")) return status(404);
    const sheet = await getFinancialSheet(sheetId.data, session.userId);
    if (sheet.financial.projectId !== projectId.data) return status(404);
    return new Response(toCsv(financialCsvRows(sheet)), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="financials-${sheet.financial.id}.csv"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Cross-Origin-Resource-Policy": "same-origin",
        "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; sandbox",
      },
    });
  } catch (err) {
    if (isRowUnavailable(err)) return status(404);
    console.error("[exports.financial-csv] failed:", safeErrorMeta(err));
    return status(500);
  } finally {
    lease.release();
  }
}
