import { describe, expect, it } from "vitest";
import { pidReadiness } from "../domain/pid-readiness";
import { hasBoardMembers, projectBoard } from "../domain/project-board";
import {
  governanceSettingsRowSchema,
  projectGovernanceModeColumn,
  setProjectGovernanceModeInput,
  updateGovernanceSettingsInput,
} from "../schemas/settings";

const settingsRow = {
  SettingsId: 1,
  DefaultGovernanceMode: "Standard",
  DocumentPrefix: "",
  DocumentNumberPattern: "{PREFIX}-{PROJECT}-{CODE}-{SEQ}",
  DocumentLinkBase: "",
  ReportFooterNotice: "Note: This document is only valid on the day it was printed.",
  IncludeOverviewAdviceByDefault: false,
  RowVer: "12",
};

describe("governance settings row", () => {
  it("reads the row the proc returns, with an empty prefix and link base intact", () => {
    const settings = governanceSettingsRowSchema.parse(settingsRow);
    expect(settings.documentPrefix).toBe("");
    expect(settings.documentLinkBase).toBe("");
    expect(settings.defaultGovernanceMode).toBe("Standard");
    expect(settings.rowVer).toBe(12);
  });

  it("refuses a mode the product does not have", () => {
    expect(() =>
      governanceSettingsRowSchema.parse({ ...settingsRow, DefaultGovernanceMode: "PMBOK" }),
    ).toThrow();
  });
});

describe("governance settings input", () => {
  const valid = {
    defaultGovernanceMode: "PRINCE2" as const,
    documentPrefix: " PMO ",
    documentNumberPattern: "{PREFIX}-{CODE}-{SEQ}",
    documentLinkBase: "",
    reportFooterNotice: "",
    includeOverviewAdviceByDefault: true,
    rowVer: 3,
  };

  it("trims what it stores and accepts every field empty but the pattern", () => {
    const parsed = updateGovernanceSettingsInput.parse(valid);
    expect(parsed.documentPrefix).toBe("PMO");
    expect(parsed.documentLinkBase).toBe("");
    expect(parsed.reportFooterNotice).toBe("");
  });

  it("refuses a numbering pattern with no sequence, so two documents cannot share a number", () => {
    const result = updateGovernanceSettingsInput.safeParse({
      ...valid,
      documentNumberPattern: "{PREFIX}-{CODE}",
    });
    expect(result.success).toBe(false);
  });

  it("refuses an empty numbering pattern", () => {
    expect(
      updateGovernanceSettingsInput.safeParse({ ...valid, documentNumberPattern: "  " }).success,
    ).toBe(false);
  });

  it("refuses a pattern whose longest number would cut the sequence off", () => {
    const pattern = (text: string) =>
      updateGovernanceSettingsInput.safeParse({ ...valid, documentNumberPattern: text }).success;
    expect(pattern("{PREFIX}{PREFIX}{PREFIX}{PREFIX}-{SEQ}")).toBe(false);
    expect(pattern("{prefix}{prefix}{prefix}{prefix}-{SEQ}")).toBe(false);
    expect(pattern("{PREFIX}-{PROJECT}-{CODE}-{SEQ}")).toBe(true);
    expect(pattern(`${"A".repeat(110)}{SEQ}`)).toBe(true);
    expect(pattern(`${"A".repeat(111)}{SEQ}`)).toBe(false);
  });

  it("takes a document link only as an http or https address", () => {
    const link = (text: string) =>
      updateGovernanceSettingsInput.safeParse({ ...valid, documentLinkBase: text }).success;
    expect(link("https://files.example.com/pmo/")).toBe(true);
    expect(link("http://intranet/docs")).toBe(true);
    expect(link("javascript:alert(1)")).toBe(false);
    expect(link("file:///c:/docs")).toBe(false);
    expect(link("https://files.example.com/a b")).toBe(false);
    expect(link('https://x.example.com/"onmouseover')).toBe(false);
  });
});

describe("a project's governance mode", () => {
  it("counts a row with no column, or a null one, as Standard", () => {
    expect(projectGovernanceModeColumn.parse(undefined)).toBe("Standard");
    expect(projectGovernanceModeColumn.parse(null)).toBe("Standard");
    expect(projectGovernanceModeColumn.parse("PRINCE2")).toBe("PRINCE2");
  });

  it("takes the project, the mode and the row version it was read at", () => {
    const parsed = setProjectGovernanceModeInput.parse({
      projectId: "7",
      governanceMode: "PRINCE2",
      projectCode: "  ALPHA  ",
      tailoringNotes: null,
      rowVer: "90",
    });
    expect(parsed).toEqual({
      projectId: 7,
      governanceMode: "PRINCE2",
      projectCode: "ALPHA",
      tailoringNotes: null,
      rowVer: 90,
    });
  });
});

describe("the project board strip", () => {
  const team = [
    { Role: "Executive", PersonName: "A. Mwangi", UserId: 3 },
    { Role: "senior user", PersonName: "B. Otieno", UserId: null },
    { Role: "Senior User", PersonName: "C. Wanjiru", UserId: 5 },
    { Role: "Business analyst", PersonName: "D. Kamau", UserId: null },
  ];

  it("keeps one seat per title, matches titles however they were typed, and keeps empty seats", () => {
    const seats = projectBoard(team);
    expect(seats).toHaveLength(8);
    expect(seats[0]?.members.map((m) => m.personName)).toEqual(["A. Mwangi"]);
    expect(seats[1]?.members.map((m) => m.personName)).toEqual(["B. Otieno", "C. Wanjiru"]);
    expect(seats[3]?.members).toEqual([]);
    expect(hasBoardMembers(seats)).toBe(true);
  });

  it("says so when nobody on the team holds a board title", () => {
    expect(hasBoardMembers(projectBoard([team[3]!]))).toBe(false);
  });
});

describe("initiation readiness", () => {
  const empty = {
    Mandate: null,
    ProblemStatement: null,
    DoNothing: null,
    AlternativeSolutions: null,
    ExpectedBenefits: null,
    SuccessMetrics: null,
    EstimatedRoi: null,
    ProjectScope: null,
    KeyDependencies: null,
    TailoringNotes: null,
  };
  const noTotals = { objectives: 0, deliverables: 0, financials: 0 };

  it("counts nothing ready on an empty project", () => {
    const readiness = pidReadiness(empty, noTotals);
    expect(readiness.done).toBe(0);
    expect(readiness.total).toBe(13);
  });

  it("does not count an empty rich-text document or blank text as filled", () => {
    const readiness = pidReadiness(
      { ...empty, Mandate: "<p></p>", ProblemStatement: "   ", ProjectScope: "<p>In scope</p>" },
      noTotals,
    );
    expect(readiness.checks.find((c) => c.check === "mandate")?.done).toBe(false);
    expect(readiness.checks.find((c) => c.check === "problemStatement")?.done).toBe(false);
    expect(readiness.checks.find((c) => c.check === "projectScope")?.done).toBe(true);
  });

  it("reads the registers and the cost baseline from their totals", () => {
    const readiness = pidReadiness(empty, { objectives: 2, deliverables: 11, financials: 1 });
    expect(readiness.done).toBe(3);
    for (const check of ["objectives", "deliverables", "financialBaseline"])
      expect(readiness.checks.find((c) => c.check === check)?.done).toBe(true);
  });
});
