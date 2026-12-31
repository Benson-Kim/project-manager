import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { governance } from "@/lib/messages/governance";
import {
  healthCauseSchema,
  projectHealthSummarySchema,
  type ProjectHealthSummary,
} from "../../schemas/portfolio";
import { healthAnswer, healthChecks } from "../health-answer";
import { isOpenProject } from "../portfolio-health";

const summary = (fields: Partial<ProjectHealthSummary> = {}): ProjectHealthSummary => ({
  ...projectHealthSummarySchema.parse({
    ProjectId: 4,
    ProjectCode: null,
    ProjectName: "Bridge",
    ProjectStatus: "Active",
    ProjectPhase: null,
    StartDate: null,
    EndDate: null,
    GovernanceMode: "Standard",
    ActorAccess: "Manager",
    CanReadDeliverables: true,
    CanReadFinancials: true,
    CanReadRisks: true,
    CanReadMeetings: true,
    CanReadGovernance: true,
    NextMilestoneId: null,
    BaselineDeltaDays: null,
    CriticalFinishDate: null,
    WbsTotalBudget: null,
    CharterEstimateBudget: null,
    HasBudgetDrift: false,
    LatestReportNumber: null,
    LatestReportReleaseState: null,
    DraftReportsCount: 0,
    WeightedProgressPct: null,
    OverdueDeliverablesCount: 0,
    OverdueMilestonesCount: 0,
    NextMilestoneName: null,
    NextMilestoneDate: null,
    OpenHighRisksCount: 0,
    OpenActionsCount: 0,
    AuthorisedBudget: null,
    CommittedAmount: null,
    ActualSpent: null,
    CurrencyCode: null,
    MixedCurrency: false,
    BurnPct: null,
    LatestReportId: null,
    LatestReportType: null,
    LatestReportRag: null,
    LatestReportDate: null,
    ComputedHealthRag: "Green",
    RegisterHealthRag: "Green",
  }),
  ...fields,
});

const cause = (Cause: string, Rag: string) =>
  healthCauseSchema.parse({
    Cause,
    Rag,
    CauseCount: 1,
    RecordId: 9,
    RecordTitle: "Foundations",
    RecordDate: null,
    BurnPct: null,
    ActualSpent: null,
    AuthorisedBudget: null,
    CharterEstimateBudget: null,
    WbsTotalBudget: null,
    CurrencyCode: null,
  });

describe("healthChecks", () => {
  it("says what an empty project was checked for", () => {
    expect(healthChecks(summary())).toEqual([
      "dates-empty",
      "spending-no-budget",
      "budgets-too-few",
      "risks-clear",
      "report-none",
    ]);
  });

  it("says what a project with data was checked for", () => {
    const full = summary({
      WeightedProgressPct: 40,
      AuthorisedBudget: 100,
      WbsTotalBudget: 100,
      BurnPct: 10,
      LatestReportType: "PSR",
      LatestReportRag: "Green",
    });
    expect(healthChecks(full)).toEqual([
      "dates-clear",
      "spending-clear",
      "budgets-agree",
      "risks-clear",
      "report-green",
    ]);
  });

  it.each([
    ["CanReadDeliverables", "dates-"],
    ["CanReadFinancials", "spending-"],
    ["CanReadFinancials", "budgets-"],
    ["CanReadRisks", "risks-"],
    ["CanReadGovernance", "report-"],
  ] as const)("gives no line for what %s hides (%s)", (flag, prefix) => {
    expect(healthChecks(summary({ [flag]: false })).some((c) => c.startsWith(prefix))).toBe(false);
  });

  it("says nothing about spending when the invoices are hidden", () => {
    const lines = healthChecks(summary({ AuthorisedBudget: 100, BurnPct: null }));
    expect(lines.filter((c) => c.startsWith("spending-"))).toEqual([]);
  });

  it("says spending in several currencies was not checked", () => {
    expect(healthChecks(summary({ MixedCurrency: true }))).toContain("spending-mixed");
  });

  it("has words for every line", () => {
    for (const line of healthChecks(summary())) expect(governance.causes.checks[line]).toBeTruthy();
  });
});

describe("healthAnswer", () => {
  it("is clear only when the colour read is green and nothing is behind it", () => {
    expect(healthAnswer(summary(), [])).toMatchObject({ state: "clear", rag: "Green" });
  });

  it.each(["Red", "Amber"] as const)(
    "never says all is well under a %s colour read before the causes went",
    (colour) => {
      expect(healthAnswer(summary({ ComputedHealthRag: colour }), [])).toMatchObject({
        state: "changing",
        rag: null,
        checks: [],
      });
    },
  );

  it("says a project with nothing to measure is not rated, with nothing checked", () => {
    expect(healthAnswer(summary({ ComputedHealthRag: null }), [])).toMatchObject({
      state: "unrated",
      rag: null,
      checks: [],
    });
  });

  it("takes the colour from the causes when the two reads differ", () => {
    const red = [cause("over-budget", "Red"), cause("high-risk", "Amber")];
    expect(healthAnswer(summary(), red)).toMatchObject({ state: "causes", rag: "Red" });
    expect(
      healthAnswer(summary({ ComputedHealthRag: "Red" }), [cause("high-risk", "Amber")]),
    ).toMatchObject({ state: "causes", rag: "Amber" });
  });

  it("names the status only of a finished project", () => {
    expect(healthAnswer(summary({ ProjectStatus: "On Hold" }), []).finishedStatus).toBeNull();
    expect(healthAnswer(summary({ ProjectStatus: "Completed" }), []).finishedStatus).toBe(
      "Completed",
    );
  });

  it("hands on no figure from the summary", () => {
    const answer = healthAnswer(summary({ AuthorisedBudget: 100, ActualSpent: 50 }), []);
    expect(Object.keys(answer).sort()).toEqual(
      ["causes", "checks", "finishedStatus", "rag", "report", "state"].sort(),
    );
  });
});

describe("isOpenProject", () => {
  it.each([null, "", "Active", "On Hold", "Planning", "Not completed"])("%j is open", (status) => {
    expect(isOpenProject({ ProjectStatus: status })).toBe(true);
  });

  it.each(["Completed", "completed", "CANCELLED", " Cancelled "])("%j is over", (status) => {
    expect(isOpenProject({ ProjectStatus: status })).toBe(false);
  });
});
