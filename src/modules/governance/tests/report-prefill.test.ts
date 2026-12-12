import { describe, expect, it } from "vitest";
import { PdfWriter } from "@/lib/pdf";
import {
  buildReportDraftFromRegisters,
  emptySources,
  withinWorkPackages,
  type ReportSources,
  type SourceDeliverable,
  type SourceRegisterEntry,
} from "../domain/report-prefill";
import { REPORT_TYPES } from "../schemas/report";
import { buildReportDocument } from "../exports/report-document";
import { renderReportPdf } from "../exports/pdf-report";
import {
  testApprovals,
  testDistribution,
  testReport,
  testRevisions,
  testSettings,
} from "./report-fixture";

/**
 * The draft builders are pure, so a project's registers can be handed in whole and what comes out
 * checked line by line. The two things worth holding them to are that a builder never invents
 * content, and that the live registers land in the sections the templates ask for.
 */

const entry = (overrides: Partial<SourceRegisterEntry> = {}): SourceRegisterEntry => ({
  reference: "1",
  description: "The supplier is late",
  category: "Issue",
  status: "Open",
  owner: "A Owner",
  issueType: null,
  priority: "High",
  severity: null,
  dateIdentified: "2026-11-01",
  raisedBy: "B Raiser",
  reportAuthor: null,
  impactAnalysis: null,
  recommendation: null,
  decisionSummary: null,
  decisionDate: null,
  approvedBy: null,
  closureDate: null,
  ...overrides,
});

function sourcesWith(overrides: Partial<ReportSources>): ReportSources {
  return { ...emptySources("Atlas"), ...overrides };
}

describe("every builder", () => {
  it.each(REPORT_TYPES)("%s builds from nothing without inventing content", (reportType) => {
    const body = buildReportDraftFromRegisters(reportType, emptySources("Atlas"));
    expect(body.reportType).toBe(reportType);
    expect(body.overview.purpose.length).toBeGreaterThan(0);
    expect(body.overview.qualityCriteria.every((criterion) => !criterion.met)).toBe(true);
  });
});

describe("the highlight report", () => {
  it("separates requests for change from the other open entries", () => {
    const body = buildReportDraftFromRegisters(
      "HGR",
      sourcesWith({
        registerEntries: [
          entry({ reference: "1", issueType: "Request for Change" }),
          entry({ reference: "2", issueType: "Problem/Concern" }),
        ],
      }),
    );
    if (body.reportType !== "HGR") throw new Error("wrong body");
    expect(body.requestsForChange.map((line) => line.reference)).toEqual(["1"]);
    expect(body.keyIssuesAndRisks.map((line) => line.reference)).toEqual(["2"]);
  });

  it("leaves a closed entry out of both tables", () => {
    const body = buildReportDraftFromRegisters(
      "HGR",
      sourcesWith({ registerEntries: [entry({ status: "Closed" })] }),
    );
    if (body.reportType !== "HGR") throw new Error("wrong body");
    expect(body.requestsForChange).toEqual([]);
    expect(body.keyIssuesAndRisks).toEqual([]);
  });

  it("puts a top-level item in the work packages and a child in the products", () => {
    const body = buildReportDraftFromRegisters(
      "HGR",
      sourcesWith({
        periodStart: "2026-11-01",
        periodEnd: "2026-11-30",
        deliverables: [
          {
            workPackageId: 1,
            reference: "1",
            name: "Build the pipeline",
            status: "Complete",
            notes: "",
            stageId: null,
            isWorkPackage: true,
            isMilestone: false,
            actualDate: "2026-11-10",
            deadline: "2026-11-12",
          },
          {
            workPackageId: 1,
            reference: "1.1",
            name: "Pipeline tests",
            status: "Complete",
            notes: "",
            stageId: null,
            isWorkPackage: false,
            isMilestone: false,
            actualDate: "2026-11-11",
            deadline: "2026-11-12",
          },
        ],
      }),
    );
    if (body.reportType !== "HGR") throw new Error("wrong body");
    expect(body.thisPeriodWorkPackages.map((line) => line.reference)).toEqual(["1"]);
    expect(body.thisPeriodProducts.map((line) => line.reference)).toEqual(["1.1"]);
  });

  it("lists only the work packages the author picked, with what sits under them", () => {
    const item = (workPackageId: number, reference: string): SourceDeliverable => ({
      workPackageId,
      reference,
      name: reference,
      status: "Complete",
      notes: "",
      stageId: null,
      isWorkPackage: !reference.includes("."),
      isMilestone: false,
      actualDate: "2026-11-10",
      deadline: "2026-11-12",
    });
    const all = [item(10, "1"), item(10, "1.1"), item(20, "2"), item(20, "2.1"), item(30, "3")];
    expect(withinWorkPackages(all, [])).toEqual(all);
    const body = buildReportDraftFromRegisters(
      "HGR",
      sourcesWith({
        periodStart: "2026-11-01",
        periodEnd: "2026-11-30",
        deliverables: withinWorkPackages(all, [30, 10]),
      }),
    );
    if (body.reportType !== "HGR") throw new Error("wrong body");
    expect(body.thisPeriodWorkPackages.map((line) => line.reference)).toEqual(["1", "3"]);
    expect(body.thisPeriodProducts.map((line) => line.reference)).toEqual(["1.1"]);
  });

  it("leaves work finished outside the period out of this period's table", () => {
    const body = buildReportDraftFromRegisters(
      "HGR",
      sourcesWith({
        periodStart: "2026-11-01",
        periodEnd: "2026-11-30",
        deliverables: [
          {
            workPackageId: 1,
            reference: "1",
            name: "Earlier work",
            status: "Complete",
            notes: "",
            stageId: null,
            isWorkPackage: true,
            isMilestone: false,
            actualDate: "2026-10-02",
            deadline: "2026-10-02",
          },
        ],
      }),
    );
    if (body.reportType !== "HGR") throw new Error("wrong body");
    expect(body.thisPeriodWorkPackages).toEqual([]);
  });
});

describe("the end stage report", () => {
  it("reads the benefits register into the business case review", () => {
    const body = buildReportDraftFromRegisters(
      "ESR",
      sourcesWith({
        benefits: [
          {
            title: "Faster closing",
            category: "Operational",
            status: "Realized",
            baselineValue: "10 days",
            targetValue: "4 days",
            achievedToDate: "5 days",
            residualExpected: "1 day",
            netBenefitNotes: "On track",
          },
        ],
        registerEntries: [entry({ category: "Risk", priority: "High" })],
      }),
    );
    if (body.reportType !== "ESR") throw new Error("wrong body");
    expect(body.businessCaseReview.benefitsAchieved).toContain("Faster closing");
    // A benefit is measured in the project's own words, not a number: "4 days" is a target.
    expect(body.businessCaseReview.benefitsAchieved).toContain("achieved 5 days");
    expect(body.businessCaseReview.benefitsAchieved).toContain("target of 4 days");
    expect(body.businessCaseReview.residualBenefits).toContain("1 day still expected");
    expect(body.businessCaseReview.expectedNetBenefits).toBe("On track");
    expect(body.businessCaseReview.aggregatedRiskExposure).toContain("1 risks remain open");
  });

  it("carries the review-of-products roll-up through unchanged", () => {
    const body = buildReportDraftFromRegisters(
      "ESR",
      sourcesWith({
        productReviews: [
          {
            name: "The pipeline",
            qualityRecordsPlanned: 3,
            qualityRecordsCompleted: 2,
            approvalRecords: 1,
            offSpecifications: 1,
          },
        ],
      }),
    );
    if (body.reportType !== "ESR") throw new Error("wrong body");
    expect(body.reviewOfProducts).toEqual([
      {
        name: "The pipeline",
        qualityRecordsPlanned: 3,
        qualityRecordsCompleted: 2,
        approvalRecords: 1,
        offSpecifications: 1,
      },
    ]);
  });

  it("says nothing about benefits when the register holds none", () => {
    const body = buildReportDraftFromRegisters("ESR", emptySources("Atlas"));
    if (body.reportType !== "ESR") throw new Error("wrong body");
    expect(body.businessCaseReview.benefitsAchieved).toBe("");
  });
});

describe("the issue report", () => {
  it("prints the register entry it is about", () => {
    const subject = entry({
      reference: "9",
      issueType: "Off-specification",
      severity: "Major",
      impactAnalysis: "Two weeks",
      recommendation: "Accept with a concession",
      decisionSummary: "Accepted",
      decisionDate: "2026-11-20",
      approvedBy: "B Board",
      closureDate: "2026-11-21",
    });
    const body = buildReportDraftFromRegisters(
      "ISR",
      sourcesWith({ registerEntries: [subject], subjectEntry: subject }),
    );
    if (body.reportType !== "ISR") throw new Error("wrong body");
    expect(body.issueReference).toBe("9");
    expect(body.issueType).toBe("Off-specification");
    expect(body.severity).toBe("Major");
    expect(body.impactAnalysis).toBe("Two weeks");
    expect(body.decision).toBe("Accepted");
    expect(body.closureDate).toBe("2026-11-21");
  });

  it("comes back empty, not broken, when it is tied to no entry", () => {
    const body = buildReportDraftFromRegisters("ISR", emptySources("Atlas"));
    if (body.reportType !== "ISR") throw new Error("wrong body");
    expect(body.issueReference).toBe("");
    expect(body.dateRaised).toBeNull();
  });
});

describe("the lessons report", () => {
  it("prints the log into the significant-lessons table", () => {
    const body = buildReportDraftFromRegisters(
      "LER",
      sourcesWith({
        lessons: [
          {
            event: "The supplier missed a date",
            effect: "Two weeks late",
            causes: "No buffer",
            earlyWarnings: null,
            identifiedAsRisk: true,
            recommendations: "Build in a buffer",
          },
        ],
      }),
    );
    if (body.reportType !== "LER") throw new Error("wrong body");
    expect(body.lessons).toEqual([
      {
        event: "The supplier missed a date",
        effect: "Two weeks late",
        causes: "No buffer",
        earlyWarnings: "",
        identifiedAsRisk: true,
        recommendations: "Build in a buffer",
      },
    ]);
  });
});

describe("the project initiation documentation", () => {
  it("gathers the project's own words", () => {
    const sources = emptySources("Atlas");
    const body = buildReportDraftFromRegisters("PID", {
      ...sources,
      project: {
        ...sources.project,
        problemStatement: "Closing takes a fortnight",
        projectScope: "Finance only",
        mandate: "Board paper of 2026-09-01",
        tailoringNotes: "No team plans",
      },
    });
    if (body.reportType !== "PID") throw new Error("wrong body");
    expect(body.projectDefinition).toContain("Closing takes a fortnight");
    expect(body.projectDefinition).toContain("Finance only");
    expect(body.businessCase).toContain("Board paper");
    expect(body.tailoring).toBe("No team plans");
  });
});

describe("the three outputs agree", () => {
  it.each(REPORT_TYPES)("%s renders the same blocks for screen, Word and PDF", (reportType) => {
    const document = buildReportDocument(
      testReport(reportType),
      testSettings,
      testRevisions,
      testApprovals,
      testDistribution,
    );
    expect(document.blocks.length).toBeGreaterThan(5);
    // Two: the cover ends a page, and so does the contents list that follows it.
    expect(document.blocks.filter((block) => block.kind === "pageBreak")).toHaveLength(2);
    expect(document.documentNumber).toBe(`Atlas-${reportType}-0001`);
  });

  it.each(REPORT_TYPES)("%s writes a PDF that starts the way a PDF does", (reportType) => {
    const bytes = renderReportPdf(
      testReport(reportType),
      testSettings,
      testRevisions,
      testApprovals,
      testDistribution,
    );
    expect(Buffer.from(bytes).subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(Buffer.from(bytes).subarray(-6).toString("latin1")).toContain("%%EOF");
  });

  it("the writer's heading and field helpers move the cursor down the page", () => {
    const writer = new PdfWriter({ title: "test" });
    const before = writer.y;
    writer.heading("Revision history", 1);
    const afterHeading = writer.y;
    writer.field("Project", "Atlas");
    expect(afterHeading).toBeLessThan(before);
    expect(writer.y).toBeLessThan(afterHeading);
  });
});

describe("the status pack", () => {
  const item = (reference: string, overrides: Partial<ReportSources["deliverables"][number]>) => ({
    workPackageId: 1,
    reference,
    name: `Item ${reference}`,
    status: "In progress",
    notes: "",
    stageId: null,
    isWorkPackage: false,
    isMilestone: false,
    actualDate: null,
    deadline: "2026-12-20",
    ...overrides,
  });

  const sources = sourcesWith({
    progressPct: 42,
    periodStart: "2026-12-01",
    periodEnd: "2026-12-07",
    deliverables: [
      item("1", { status: "Done", actualDate: "2026-12-03" }),
      item("2", { isMilestone: true }),
      item("3", { status: "Done", actualDate: "2026-11-20" }),
    ],
    registerEntries: [
      entry({ reference: "R1", category: "Risk" }),
      entry({ reference: "R2", status: "Closed" }),
      entry({ reference: "R3", issueType: "Request for change" }),
    ],
  });
  const body = buildReportDraftFromRegisters("PSR", sources);
  if (body.reportType !== "PSR") throw new Error("not a status pack");

  it("carries the plan's progress and leaves every judgement to the author", () => {
    expect(body.progressPct).toBe(42);
    expect([body.scheduleRag, body.budgetRag, body.scopeRag, body.riskRag]).toEqual([
      null,
      null,
      null,
      null,
    ]);
    expect([body.executiveSummary, body.statusComment, body.decisionsRequired]).toEqual([
      "",
      "",
      "",
    ]);
  });

  it("lists what was finished in the period, what is still ahead and the milestones", () => {
    expect(body.accomplishments.map((line) => line.reference)).toEqual(["1"]);
    expect(body.nextPeriodPlan.map((line) => line.reference)).toEqual(["2"]);
    expect(body.milestones.map((line) => line.reference)).toEqual(["2"]);
  });

  it("names the open risks and issues, leaving out closed ones and change requests", () => {
    expect(body.keyRisks.map((line) => line.reference)).toEqual(["R1"]);
  });

  it("prints its status by area, a missing status as a dash", () => {
    const document = buildReportDocument(
      testReport("PSR", { overallRag: "Amber", body }),
      testSettings,
      testRevisions,
      testApprovals,
      testDistribution,
    );
    const fields = document.blocks.filter((block) => block.kind === "fields");
    expect(
      fields.some((block) =>
        block.entries.some(([k, v]) => k === "Overall status" && v === "Amber"),
      ),
    ).toBe(true);
    expect(
      fields.some((block) => block.entries.some(([k, v]) => k === "Progress" && v === "42%")),
    ).toBe(true);
    expect(
      fields.some((block) => block.entries.some(([k, v]) => k === "Schedule" && v === "—")),
    ).toBe(true);
    const headings = document.blocks.flatMap((block) =>
      block.kind === "heading" ? [block.text] : [],
    );
    expect(headings).toEqual(
      expect.arrayContaining([
        "Status by area",
        "Done this period",
        "Milestones",
        "Decisions needed",
      ]),
    );
  });
});
