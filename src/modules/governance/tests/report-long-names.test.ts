import { describe, expect, it } from "vitest";
import { MAX_ITEM_NAME_LENGTH } from "@/modules/key-deliverables/schemas/key-deliverable";
import {
  buildReportDraftFromRegisters,
  emptySources,
  type ReportSources,
  type SourceDeliverable,
} from "../domain/report-prefill";
import { renderReportDocx } from "../exports/docx-report";
import { renderReportPdf } from "../exports/pdf-report";
import { buildReportDocument } from "../exports/report-document";
import { REPORT_TYPES, parseReportBody, serialiseReportBody } from "../schemas/report";
import {
  testApprovals,
  testDistribution,
  testReport,
  testRevisions,
  testSettings,
} from "./report-fixture";

const longName = `${"Move every supplier contract to the new register ".repeat(100)}`
  .slice(0, MAX_ITEM_NAME_LENGTH - 8)
  .concat("last.end");

const item = (reference: string, overrides: Partial<SourceDeliverable>): SourceDeliverable => ({
  workPackageId: 1,
  reference,
  name: longName,
  status: "In Progress",
  notes: "",
  stageId: null,
  isWorkPackage: false,
  isMilestone: false,
  actualDate: null,
  deadline: "2026-12-20",
  ...overrides,
});

const sources: ReportSources = {
  ...emptySources("Atlas"),
  periodStart: "2026-12-01",
  periodEnd: "2026-12-07",
  deliverables: [
    item("1", { isWorkPackage: true, actualDate: "2026-12-03" }),
    item("1.1", { actualDate: "2026-12-04" }),
    item("2", { isWorkPackage: true }),
    item("2.1", { isMilestone: true }),
  ],
  productReviews: [
    {
      name: longName,
      qualityRecordsPlanned: 3,
      qualityRecordsCompleted: 2,
      approvalRecords: 1,
      offSpecifications: 0,
    },
  ],
};

/** How many tables of each report list items by name. */
const TABLES_WITH_NAMES = {
  CKR: 2,
  HGR: 4,
  ESR: 1,
  EPR: 1,
  EXR: 0,
  ISR: 0,
  LER: 0,
  PID: 0,
  PSR: 3,
} as const;

describe("an item with the longest name the plan allows", () => {
  it("is as long as an item name can be", () => {
    expect(longName).toHaveLength(MAX_ITEM_NAME_LENGTH);
  });

  it.each(REPORT_TYPES)("%s is drafted, stored and exported with the whole name", (reportType) => {
    const body = buildReportDraftFromRegisters(reportType, sources);
    expect(parseReportBody(serialiseReportBody(body))).toEqual(body);

    const args = [
      testReport(reportType, { body }),
      testSettings,
      testRevisions,
      testApprovals,
      testDistribution,
    ] as const;
    const tables = buildReportDocument(...args).blocks.filter(
      (block) => block.kind === "table" && block.rows.some((row) => row.includes(longName)),
    );
    expect(tables).toHaveLength(TABLES_WITH_NAMES[reportType]);

    expect(renderReportDocx(...args).length).toBeGreaterThan(0);
    const pdf = Buffer.from(renderReportPdf(...args)).toString("latin1");
    expect(pdf.split("last.end").length - 1).toBeGreaterThanOrEqual(TABLES_WITH_NAMES[reportType]);
  });
});
