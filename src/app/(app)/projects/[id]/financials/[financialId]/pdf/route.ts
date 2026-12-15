import { exportRoute } from "@/lib/export-route";
import { viewerToday } from "@/lib/viewer-day";
import { financialReport } from "@/modules/financials/calc/report";
import { financialPdf } from "@/modules/financials/calc/report-pdf";
import { readProjectFinancial } from "../read-project-financial";

/** GET /projects/<id>/financials/<financialId>/pdf: the financial report as a PDF (ADR-0030). */
export const dynamic = "force-dynamic";

export const GET = exportRoute<{ id: string; financialId: string }>(
  "financial-pdf",
  async ({ params, userId }) => {
    const sheet = await readProjectFinancial(params, userId);
    if (!sheet) return null;
    return {
      body: financialPdf(financialReport(sheet), await viewerToday()) as BodyInit,
      contentType: "application/pdf",
      fileName: `financials-${sheet.financial.id}.pdf`,
    };
  },
);
