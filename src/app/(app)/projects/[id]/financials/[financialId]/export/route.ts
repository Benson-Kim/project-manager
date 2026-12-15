import { toCsv } from "@/lib/csv";
import { exportRoute } from "@/lib/export-route";
import { financialCsvRows } from "@/modules/financials/calc/export";
import { readProjectFinancial } from "../read-project-financial";

/** GET /projects/<id>/financials/<financialId>/export: the financial as CSV (ADR-0029). */
export const dynamic = "force-dynamic";

export const GET = exportRoute<{ id: string; financialId: string }>(
  "financial-csv",
  async ({ params, userId }) => {
    const sheet = await readProjectFinancial(params, userId);
    if (!sheet) return null;
    return {
      body: toCsv(financialCsvRows(sheet)),
      contentType: "text/csv; charset=utf-8",
      fileName: `financials-${sheet.financial.id}.csv`,
    };
  },
);
