import { describe, expect, it } from "vitest";
import {
  BODY_BYTE_BUDGET,
  REPORT_TYPES,
  governanceReportRowSchema,
  parseReportBody,
  parseReportSnapshot,
  portfolioReportRowSchema,
  portfolioStageHealthRowSchema,
  reportApprovalRowSchema,
  reportBodySchema,
  serialiseReportBody,
  startReportInput,
  updateReportInput,
} from "../schemas/report";
import { qualityGatePassed, unmetCriteria, REPORT_GUIDES } from "../domain/quality-criteria";
import { draftBodyOf } from "./report-fixture";

/**
 * The typed body is what lets an export never guess what a report holds, so this file holds the
 * union to it: all eight variants round-trip, a key no report has is refused, and an oversized
 * body is refused rather than stored.
 */

describe("the body of every report type", () => {
  it.each(REPORT_TYPES)("%s round-trips through its stored form", (reportType) => {
    const body = draftBodyOf(reportType);
    expect(parseReportBody(serialiseReportBody(body))).toEqual(body);
  });

  it.each(REPORT_TYPES)("%s refuses a key it does not have", (reportType) => {
    const body = { ...draftBodyOf(reportType), somethingElse: "no" };
    expect(reportBodySchema.safeParse(body).success).toBe(false);
  });

  it("refuses a report type that does not exist", () => {
    expect(reportBodySchema.safeParse({ reportType: "XXX" }).success).toBe(false);
  });

  it("refuses a body past the byte budget", () => {
    const body = draftBodyOf("EXR");
    const huge = { ...body, cause: "x".repeat(BODY_BYTE_BUDGET) };
    expect(() => serialiseReportBody(huge)).toThrow();
  });

  it("reads a snapshot, and reads none where there is none", () => {
    const body = draftBodyOf("HGR");
    const json = JSON.stringify({ capturedAtUtc: "2026-12-09T00:00:00.000Z", body });
    expect(parseReportSnapshot(json)?.body).toEqual(body);
    expect(parseReportSnapshot(null)).toBeNull();
    expect(parseReportSnapshot("  ")).toBeNull();
  });
});

describe("the quality criteria gate", () => {
  it.each(REPORT_TYPES)("%s starts with its criteria unticked", (reportType) => {
    const criteria = draftBodyOf(reportType).overview.qualityCriteria;
    expect(criteria.length).toBeGreaterThan(0);
    expect(criteria.every((criterion) => !criterion.met)).toBe(true);
    expect(qualityGatePassed(criteria)).toBe(false);
  });

  it("passes only once every criterion is ticked", () => {
    const criteria = draftBodyOf("EXR").overview.qualityCriteria.map((c) => ({ ...c, met: true }));
    expect(qualityGatePassed(criteria)).toBe(true);
    expect(unmetCriteria(criteria)).toEqual([]);
  });

  it("names what is still outstanding", () => {
    const criteria = draftBodyOf("EXR").overview.qualityCriteria.map((c, i) => ({
      ...c,
      met: i > 0,
    }));
    expect(unmetCriteria(criteria)).toEqual([REPORT_GUIDES.EXR.qualityCriteria[0]]);
  });

  it("an empty checklist never passes, so a report cannot slip through with no criteria", () => {
    expect(qualityGatePassed([])).toBe(false);
  });
});

describe("the inputs", () => {
  const base = {
    projectId: 3,
    reportType: "HGR" as const,
    title: "Highlight",
    reportDate: "2026-12-09",
  };

  it("accepts a report with no scope and no period", () => {
    expect(startReportInput.safeParse(base).success).toBe(true);
  });

  it("lands every optional field as null, never undefined", () => {
    const parsed = startReportInput.parse(base);
    expect(parsed.stageId).toBeNull();
    expect(parsed.periodStart).toBeNull();
    expect(parsed.ownerName).toBeNull();
  });

  it("refuses a period that ends before it starts", () => {
    const result = startReportInput.safeParse({
      ...base,
      periodStart: "2026-12-09",
      periodEnd: "2026-12-01",
    });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0]!.path).toEqual(["periodEnd"]);
  });

  it("accepts a period of one day", () => {
    expect(
      startReportInput.safeParse({ ...base, periodStart: "2026-12-09", periodEnd: "2026-12-09" })
        .success,
    ).toBe(true);
  });

  it("refuses a date that is not a date", () => {
    expect(startReportInput.safeParse({ ...base, reportDate: "09/12/2026" }).success).toBe(false);
  });

  it("takes none, one or many work packages, but not one of them twice", () => {
    expect(startReportInput.parse(base).workPackageIds).toEqual([]);
    expect(startReportInput.parse({ ...base, workPackageIds: [4, 2] }).workPackageIds).toEqual([
      4, 2,
    ]);
    expect(startReportInput.safeParse({ ...base, workPackageIds: [4, 4] }).success).toBe(false);
  });

  it("refuses an empty title", () => {
    expect(startReportInput.safeParse({ ...base, title: "   " }).success).toBe(false);
  });

  it("an update carries the row version and the body", () => {
    const parsed = updateReportInput.parse({
      reportId: 7,
      rowVer: 12,
      title: "Highlight",
      reportDate: "2026-12-09",
      body: draftBodyOf("HGR"),
    });
    expect(parsed.rowVer).toBe(12);
    expect(parsed.body.reportType).toBe("HGR");
  });
});

describe("the rows the procs return", () => {
  const row = {
    ReportId: 7,
    ProjectId: 3,
    ReportType: "HGR",
    StageId: null,
    StageName: null,
    WorkPackagesJson: null,
    RiskIssueId: null,
    RiskIssueDescription: null,
    Title: "Highlight",
    DocumentNumber: "Atlas-HGR-0001",
    VersionLabel: "0.1",
    ReleaseState: "Draft",
    ReportDate: new Date("2026-12-09T00:00:00.000Z"),
    PeriodStart: null,
    PeriodEnd: null,
    NextRevisionDate: null,
    AuthorUserId: 1,
    AuthorName: "A Author",
    OwnerName: "",
    ClientName: null,
    DocumentLink: null,
    FinalizedAtUtc: null,
    FinalizedByUserId: null,
    RowVer: "42",
  };

  it("maps the columns to camelCase and reads a date as YYYY-MM-DD", () => {
    const parsed = governanceReportRowSchema.parse(row);
    expect(parsed.reportDate).toBe("2026-12-09");
    expect(parsed.documentNumber).toBe("Atlas-HGR-0001");
    expect(parsed.rowVer).toBe(42);
  });

  it("reads an empty name as nothing rather than as an empty string", () => {
    expect(governanceReportRowSchema.parse(row).ownerName).toBeNull();
  });

  it("reads a BIT back whether the driver gives a boolean or a 0 and 1", () => {
    const portfolio = {
      ...row,
      ProjectName: "Atlas",
      AuthoredByMe: 1,
      PendingForMe: 0,
      PendingApprovals: 2,
      RecordedApprovals: 1,
    };
    const parsed = portfolioReportRowSchema.parse(portfolio);
    expect(parsed.authoredByMe).toBe(true);
    expect(parsed.pendingForMe).toBe(false);
    expect(portfolioReportRowSchema.parse({ ...portfolio, AuthoredByMe: true }).authoredByMe).toBe(
      true,
    );
  });

  it("reads a decimal the driver hands back as a string", () => {
    const parsed = portfolioStageHealthRowSchema.parse({
      ProjectId: 3,
      ProjectName: "Atlas",
      ProjectCode: null,
      StageId: 2,
      StageNumber: 1,
      StageName: "Build",
      StageStatus: "In Progress",
      PlannedStart: null,
      PlannedEnd: null,
      ActualStart: null,
      ActualEnd: null,
      BaselineBudget: "1500.00",
      TimePlusDays: 5,
      TimeMinusDays: null,
      CostPlusPct: "10.00",
      CostMinusPct: null,
      CostPlusAmount: null,
      CostMinusAmount: null,
      ManualStatus: "Amber",
      OpenExceptions: 0,
      StageCount: 3,
      LastReportType: "HGR",
      LastReportDate: null,
    });
    expect(parsed.baselineBudget).toBe(1500);
    expect(parsed.costPlusPct).toBe(10);
    expect(parsed.manualStatus).toBe("Amber");
  });

  it("refuses an approval status the table does not allow", () => {
    expect(
      reportApprovalRowSchema.safeParse({
        ApprovalId: 1,
        ReportId: 7,
        ApproverUserId: null,
        Name: "B Board",
        Title: null,
        SignatureText: null,
        ApprovalStatus: "Maybe",
        DateOfIssue: null,
        VersionLabel: null,
        SortOrder: 0,
      }).success,
    ).toBe(false);
  });
});
