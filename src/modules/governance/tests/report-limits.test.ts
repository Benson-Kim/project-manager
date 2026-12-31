import { describe, expect, it } from "vitest";
import { messages } from "@/lib/messages";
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
import {
  BODY_BYTE_BUDGET,
  MAX_REPORT_LINES,
  REPORT_TYPES,
  parseReportBody,
  serialiseReportBody,
} from "../schemas/report";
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

const planOf = (count: number, name: string): ReportSources => ({
  ...emptySources("Atlas"),
  deliverables: Array.from({ length: count }, (_, index) =>
    item(String(index + 1), { name, isWorkPackage: true }),
  ),
});

describe("a project with a long plan", () => {
  it.each(["CKR", "HGR", "PSR"] as const)("%s lists every item still to do", (reportType) => {
    const body = buildReportDraftFromRegisters(reportType, planOf(2000, "Move the contracts"));
    expect(parseReportBody(serialiseReportBody(body))).toEqual(body);
  });

  it("keeps two hundred full-length names", () => {
    const body = buildReportDraftFromRegisters("PSR", planOf(200, longName));
    expect(parseReportBody(serialiseReportBody(body))).toEqual(body);
  });

  it("keeps the lessons of a long log, which a report joins into one text", () => {
    const lesson = {
      event: "The supplier missed a date. ".repeat(10),
      effect: null,
      causes: null,
      earlyWarnings: null,
      identifiedAsRisk: false,
      recommendations: "Agree the date in writing. ".repeat(10),
    };
    const body = buildReportDraftFromRegisters("ESR", {
      ...emptySources("Atlas"),
      lessons: Array.from({ length: 300 }, () => lesson),
    });
    expect(parseReportBody(serialiseReportBody(body))).toEqual(body);
  });

  it("says a report is too large, whether its lines are long or many", () => {
    for (const plan of [planOf(300, longName), planOf(MAX_REPORT_LINES + 1, "x")]) {
      const body = buildReportDraftFromRegisters("PSR", plan);
      expect(() => serialiseReportBody(body)).toThrow(messages.governance.reports.tooLarge);
    }
  });

  it("fits the largest report, with its cover, in one save", () => {
    expect(BODY_BYTE_BUDGET).toBeLessThanOrEqual(1024 * 1024 - 100 * 1024);
  });
});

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
