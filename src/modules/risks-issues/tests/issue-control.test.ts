import { describe, expect, it } from "vitest";
import {
  createRiskIssueInput,
  linkRiskIssueDecisionInput,
  riskIssueRowSchema,
} from "../schemas/risk-issue";
import { risksIssues } from "@/lib/messages/projects";
import { chooseBoardDecision, savedBoardDecision } from "../schemas/board-decision-form";
import { riskIssueFormValues } from "../schemas/risk-issue-form";

/**
 * Formal issue control (migration 118): the additive columns, the create input
 * that carries them, the board-decision input that does not, and the form
 * values a datasheet cell edit sends back.
 */

const row = {
  RiskIssueId: 7,
  ProjectId: 3,
  Description: "<p>Scope creep on the portal</p>",
  Category: "Issue",
  DateIdentified: new Date("2026-01-05"),
  Status: "Open",
  Priority: "High",
  Impact: "High",
  Probability: "Medium",
  MitigationPlan: null,
  Owner: "A. Owner",
  DueDate: new Date("2026-02-01"),
  IssueType: "Request for Change",
  RaisedBy: "B. Raiser",
  ReportAuthor: "C. Author",
  Severity: "Major",
  ImpactAnalysis: "<p>Two weeks of rework</p>",
  Recommendation: "<p>Defer to the next stage</p>",
  AffectedDeliverableId: 12,
  DecisionId: 4,
  DecisionSummary: "Approved with a reduced scope",
  DecisionDate: new Date("2026-01-20"),
  ApprovedBy: "D. Chair",
  ClosureDate: null,
  FormalReportRequired: true,
  CreatedAtUtc: new Date("2026-01-05"),
  UpdatedAtUtc: null,
  RowVer: 42,
};

describe("the issue-control row shape", () => {
  it("parses the columns migration 118 adds", () => {
    const parsed = riskIssueRowSchema.parse(row);
    expect(parsed.IssueType).toBe("Request for Change");
    expect(parsed.Severity).toBe("Major");
    expect(parsed.AffectedDeliverableId).toBe(12);
    expect(parsed.FormalReportRequired).toBe(true);
  });

  it("accepts a record raised before the fields existed", () => {
    const parsed = riskIssueRowSchema.parse({
      ...row,
      IssueType: null,
      RaisedBy: null,
      ReportAuthor: null,
      Severity: null,
      ImpactAnalysis: null,
      Recommendation: null,
      AffectedDeliverableId: null,
      DecisionId: null,
      DecisionSummary: null,
      DecisionDate: null,
      ApprovedBy: null,
      FormalReportRequired: false,
    });
    expect(parsed.IssueType).toBeNull();
    expect(parsed.FormalReportRequired).toBe(false);
  });
});

describe("creating a record with the issue-control fields", () => {
  const base = { projectId: 3, description: "A new issue" };

  it("defaults the formal report flag to off", () => {
    expect(createRiskIssueInput.parse(base).formalReportRequired).toBe(false);
  });

  it("refuses a deliverable id that is not a positive whole number", () => {
    expect(() => createRiskIssueInput.parse({ ...base, affectedDeliverableId: 0 })).toThrow();
  });

  it("carries the issue type, severity and closure date", () => {
    const parsed = createRiskIssueInput.parse({
      ...base,
      issueType: "Off-specification",
      severity: "Minor",
      closureDate: "2026-03-01",
      formalReportRequired: true,
    });
    expect(parsed.issueType).toBe("Off-specification");
    expect(parsed.severity).toBe("Minor");
    expect(parsed.closureDate).toEqual(new Date("2026-03-01"));
    expect(parsed.formalReportRequired).toBe(true);
  });

  it("does not carry what the board decided", () => {
    const parsed = createRiskIssueInput.parse({ ...base, decisionId: 4 }) as Record<
      string,
      unknown
    >;
    expect(parsed.decisionId).toBeUndefined();
  });
});

describe("recording the board's decision", () => {
  it("reads the form's strings as a decision", () => {
    const parsed = linkRiskIssueDecisionInput.parse({
      riskIssueId: "7",
      decisionId: "4",
      decisionSummary: "  Approved  ",
      decisionDate: "2026-01-20",
      approvedBy: "D. Chair",
      rowVer: "42",
    });
    expect(parsed.riskIssueId).toBe(7);
    expect(parsed.decisionId).toBe(4);
    expect(parsed.decisionSummary).toBe("Approved");
    expect(parsed.decisionDate).toEqual(new Date("2026-01-20"));
  });

  it("reads an empty picker and empty fields as no decision", () => {
    const parsed = linkRiskIssueDecisionInput.parse({
      riskIssueId: "7",
      decisionId: "",
      decisionSummary: "",
      decisionDate: "",
      approvedBy: "",
      rowVer: "42",
    });
    expect(parsed.decisionId).toBeNull();
    expect(parsed.decisionSummary).toBeNull();
    expect(parsed.decisionDate).toBeNull();
    expect(parsed.approvedBy).toBeNull();
  });

  it.each([
    ["summary", { decisionSummary: "Approved" }],
    ["date", { decisionDate: "2026-01-20" }],
    ["approver", { approvedBy: "D. Chair" }],
  ])("refuses a %s typed without a decision", (_name, typed) => {
    const parsed = linkRiskIssueDecisionInput.safeParse({
      riskIssueId: "7",
      decisionId: "",
      decisionSummary: "",
      decisionDate: "",
      approvedBy: "",
      rowVer: "42",
      ...typed,
    });
    expect(parsed.error?.issues).toMatchObject([
      { path: ["decisionId"], message: risksIssues.decisionRequired },
    ]);
  });
});

describe("choosing a decision in the board decision form", () => {
  const saved = riskIssueRowSchema.parse(row);
  const opened = savedBoardDecision(saved);
  const details = {
    decisionSummary: "Approved with a reduced scope",
    decisionDate: "2026-01-20",
    approvedBy: "D. Chair",
  };
  const noDetails = { decisionSummary: "", decisionDate: "", approvedBy: "" };
  const accepted = (form: object) =>
    linkRiskIssueDecisionInput.safeParse({ riskIssueId: "7", rowVer: "42", ...form }).success;

  it("opens with what the record holds", () => {
    expect(opened).toEqual({ decisionId: "4", ...details, setAside: null });
  });

  it("empties the saved fields when the saved decision is taken off, and that can be saved", () => {
    const off = chooseBoardDecision(opened, "", saved);
    expect(off).toMatchObject({ decisionId: "", ...noDetails });
    expect(accepted(off)).toBe(true);
  });

  it("brings the saved fields back when a decision is chosen again", () => {
    const off = chooseBoardDecision(opened, "", saved);
    expect(chooseBoardDecision(off, "4", saved)).toEqual(opened);
    expect(chooseBoardDecision(off, "5", saved)).toMatchObject({ decisionId: "5", ...details });
  });

  it("keeps the saved summary when it is typed again after the decision is taken off", () => {
    const off = chooseBoardDecision(opened, "", saved);
    const retyped = { ...off, decisionSummary: details.decisionSummary };
    expect(accepted(retyped)).toBe(false);
    expect(chooseBoardDecision(retyped, "4", saved)).toEqual({
      decisionId: "4",
      ...noDetails,
      decisionSummary: details.decisionSummary,
      setAside: null,
    });
  });

  it.each([
    ["summary", { decisionSummary: "Edited" }],
    ["date", { decisionDate: "2026-01-21" }],
    ["approver", { approvedBy: "E. Deputy" }],
  ])("keeps an edited %s on screen when the decision is taken off", (_name, edit) => {
    const off = chooseBoardDecision({ ...opened, ...edit }, "", saved);
    expect(off).toEqual({ ...opened, ...edit, decisionId: "" });
    expect(accepted(off)).toBe(false);
  });

  it("keeps text typed before a first decision is chosen", () => {
    const unsaved = riskIssueRowSchema.parse({
      ...row,
      DecisionId: null,
      DecisionSummary: null,
      DecisionDate: null,
      ApprovedBy: null,
    });
    const typed = { ...savedBoardDecision(unsaved), decisionSummary: "Approved" };
    expect(chooseBoardDecision(typed, "4", unsaved)).toEqual({ ...typed, decisionId: "4" });
    expect(chooseBoardDecision(typed, "", unsaved)).toEqual(typed);
  });
});

describe("the form values a cell edit sends back", () => {
  it("keeps every issue-control field the record already holds", () => {
    const values = riskIssueFormValues(riskIssueRowSchema.parse(row));
    expect(values.issueType).toBe("Request for Change");
    expect(values.severity).toBe("Major");
    expect(values.affectedDeliverableId).toBe("12");
    expect(values.closureDate).toBe("");
    expect(values.formalReportRequired).toBe("on");
  });

  it("leaves the flag off when the record does not carry it", () => {
    const values = riskIssueFormValues(
      riskIssueRowSchema.parse({ ...row, FormalReportRequired: false }),
    );
    expect(values.formalReportRequired).toBe("");
  });
});
