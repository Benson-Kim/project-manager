import { describe, expect, it } from "vitest";

import { stageBreaches, type StageToleranceFacts } from "../domain/stage-breaches";
import {
  ESCALATION_RULE_KINDS,
  escalationAlertHref,
  hasThreshold,
  needsPrince2,
  stageReadingRowSchema,
  upsertEscalationRuleInput,
} from "../schemas/escalation";

const plannedEnd = new Date(Date.UTC(2026, 5, 30));
const daysAfterPlan = (days: number) => new Date(plannedEnd.getTime() + days * 86_400_000);

function stage(stageId: number, overrides: Partial<StageToleranceFacts> = {}): StageToleranceFacts {
  return {
    stageId,
    plannedEnd,
    forecastEnd: null,
    baselineBudget: null,
    forecastCost: null,
    timePlusDays: null,
    timeMinusDays: null,
    costPlusPct: null,
    costMinusPct: null,
    costPlusAmount: null,
    costMinusAmount: null,
    manualStatus: null,
    ...overrides,
  };
}

describe("stageBreaches", () => {
  it("reports a stage past its time allowance as red", () => {
    const late = stage(1, { forecastEnd: daysAfterPlan(12), timePlusDays: 10 });
    expect(stageBreaches([late])).toEqual([{ stageId: 1, reading: "red" }]);
  });

  it("reports a stage over its cost allowance as red", () => {
    const over = stage(2, { baselineBudget: 1000, forecastCost: 1200, costPlusPct: 10 });
    expect(stageBreaches([over])).toEqual([{ stageId: 2, reading: "red" }]);
  });

  it("reports a stage close to its limit as needing an exception", () => {
    const close = stage(3, { forecastEnd: daysAfterPlan(9), timePlusDays: 10 });
    expect(stageBreaches([close])).toEqual([{ stageId: 3, reading: "exception" }]);
  });

  it("follows the board's own red reading", () => {
    expect(stageBreaches([stage(4, { manualStatus: "Red" })])).toEqual([
      { stageId: 4, reading: "red" },
    ]);
  });

  it("leaves out stages inside tolerance and stages with no limits set", () => {
    const inside = stage(5, { forecastEnd: daysAfterPlan(2), timePlusDays: 10 });
    const ahead = stage(6, { forecastEnd: daysAfterPlan(-4), timePlusDays: 10, timeMinusDays: 10 });
    const noLimits = stage(7, { forecastEnd: daysAfterPlan(40), forecastCost: 9000 });
    expect(stageBreaches([inside, ahead, noLimits])).toEqual([]);
  });

  it("keeps one entry per breaching stage, in the order given", () => {
    const result = stageBreaches([
      stage(8, { manualStatus: "Amber" }),
      stage(9, { manualStatus: "Green" }),
      stage(10, { manualStatus: "Red" }),
    ]);
    expect(result).toEqual([
      { stageId: 8, reading: "exception" },
      { stageId: 10, reading: "red" },
    ]);
  });
});

describe("stageReadingRowSchema", () => {
  const row = {
    StageId: 7,
    PlannedEnd: plannedEnd,
    ActualEnd: daysAfterPlan(3),
    BaselineBudget: "1500.00",
    ForecastSpend: null,
    TimePlusDays: 5,
    TimeMinusDays: null,
    CostPlusPct: "10.00",
    CostMinusPct: null,
    CostPlusAmount: null,
    CostMinusAmount: null,
    ManualStatus: null,
  };

  it("maps a stage row onto the tolerance reading's terms", () => {
    expect(stageReadingRowSchema.parse(row)).toEqual({
      stageId: 7,
      plannedEnd,
      forecastEnd: daysAfterPlan(3),
      baselineBudget: 1500,
      forecastCost: null,
      timePlusDays: 5,
      timeMinusDays: null,
      costPlusPct: 10,
      costMinusPct: null,
      costPlusAmount: null,
      costMinusAmount: null,
      manualStatus: null,
    });
  });

  it("rejects a manual status that is not a tolerance colour", () => {
    expect(stageReadingRowSchema.safeParse({ ...row, ManualStatus: "Purple" }).success).toBe(false);
  });

  it("rejects a row without a stage", () => {
    expect(stageReadingRowSchema.safeParse({ ...row, StageId: 0 }).success).toBe(false);
  });
});

describe("the stage tolerance rule", () => {
  const base = { projectId: 9, isEnabled: true, rowVer: null, ruleKind: "stage_outside_tolerance" };

  it("is one of the rule kinds and takes no threshold", () => {
    expect(ESCALATION_RULE_KINDS).toContain("stage_outside_tolerance");
    expect(hasThreshold("stage_outside_tolerance")).toBe(false);
    expect(
      ESCALATION_RULE_KINDS.filter((kind) => kind !== "stage_outside_tolerance").every(
        hasThreshold,
      ),
    ).toBe(true);
  });

  it("is the only rule that needs a project run with PRINCE2", () => {
    expect(ESCALATION_RULE_KINDS.filter(needsPrince2)).toEqual(["stage_outside_tolerance"]);
  });

  it("saves without a threshold and refuses one", () => {
    expect(
      upsertEscalationRuleInput.safeParse({ ...base, thresholdPct: null, thresholdDays: null })
        .success,
    ).toBe(true);
    expect(
      upsertEscalationRuleInput.safeParse({ ...base, thresholdPct: null, thresholdDays: 3 })
        .success,
    ).toBe(false);
    expect(
      upsertEscalationRuleInput.safeParse({ ...base, thresholdPct: 90, thresholdDays: null })
        .success,
    ).toBe(false);
  });

  it("opens the project's stages page from the alert", () => {
    expect(escalationAlertHref({ projectId: 9, entityName: "project-stage", entityId: 4 })).toBe(
      "/projects/9/governance/stages",
    );
  });
});
