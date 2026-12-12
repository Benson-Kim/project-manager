import { describe, expect, it } from "vitest";
import {
  authorizeStageGateInput,
  createStageInput,
  deleteStageInput,
  projectStageRowSchema,
  setToleranceInput,
  toleranceRowSchema,
  updateStageInput,
} from "../schemas/stage-tolerance";

const stageRow = {
  StageId: 4,
  ProjectId: 2,
  StageNumber: 1,
  Name: "Initiation",
  StageKind: "Initiation",
  Status: "Authorized",
  PlannedStart: "2026-01-05",
  PlannedEnd: "2026-02-27",
  ActualStart: null,
  ActualEnd: null,
  BaselineBudget: "15000.00",
  Objectives: "Produce the initiation documentation.",
  GateDecisionId: 9,
  AuthorizedByUserId: 3,
  AuthorizedAtUtc: "2026-01-04T08:00:00Z",
  WorkPackageCount: 2,
  RowVer: "1234",
};

const toleranceRow = {
  ToleranceId: 7,
  ProjectId: 2,
  StageId: 4,
  KeyDeliverableId: null,
  TimePlusDays: 10,
  TimeMinusDays: null,
  CostPlusPct: "10.00",
  CostMinusPct: null,
  CostPlusAmount: null,
  CostMinusAmount: null,
  ScopeTolerance: "No new products.",
  QualityTolerance: null,
  RiskTolerance: null,
  BenefitTolerance: null,
  ManualStatus: "Amber",
  StatusNotes: null,
  StageNumber: 1,
  ScopeName: "Initiation",
  ScopeKind: "Stage",
  PlannedEnd: "2026-02-27",
  ActualEnd: null,
  BaselineBudget: "15000.00",
  RowVer: "88",
};

describe("projectStageRowSchema", () => {
  it("maps one stage row to the shape the view reads", () => {
    const stage = projectStageRowSchema.parse(stageRow);
    expect(stage.stageId).toBe(4);
    expect(stage.stageKind).toBe("Initiation");
    expect(stage.baselineBudget).toBe(15000);
    expect(stage.plannedEnd).toBeInstanceOf(Date);
    expect(stage.workPackageCount).toBe(2);
    expect(stage.rowVer).toBe(1234);
  });

  it("refuses a status the stage table would refuse", () => {
    expect(() => projectStageRowSchema.parse({ ...stageRow, Status: "Paused" })).toThrow();
  });

  it("keeps the dates a stage has not reached as null", () => {
    const stage = projectStageRowSchema.parse(stageRow);
    expect(stage.actualStart).toBeNull();
    expect(stage.actualEnd).toBeNull();
  });
});

describe("toleranceRowSchema", () => {
  it("maps one tolerance row, decimals included", () => {
    const tolerance = toleranceRowSchema.parse(toleranceRow);
    expect(tolerance.costPlusPct).toBe(10);
    expect(tolerance.scopeKind).toBe("Stage");
    expect(tolerance.manualStatus).toBe("Amber");
    expect(tolerance.baselineBudget).toBe(15000);
  });

  it("refuses a reading that is not green, amber or red", () => {
    expect(() => toleranceRowSchema.parse({ ...toleranceRow, ManualStatus: "Blue" })).toThrow();
  });
});

describe("createStageInput", () => {
  const base = { projectId: 2, name: "Delivery", stageKind: "Delivery", status: "Planned" };

  it("accepts a stage with nothing but a name and its kind", () => {
    const parsed = createStageInput.parse(base);
    expect(parsed.plannedStart).toBeNull();
    expect(parsed.objectives).toBeNull();
  });

  it("trims the name and refuses an empty one", () => {
    expect(createStageInput.parse({ ...base, name: "  Delivery  " }).name).toBe("Delivery");
    expect(() => createStageInput.parse({ ...base, name: "   " })).toThrow();
  });

  it("refuses a planned end before its planned start", () => {
    expect(() =>
      createStageInput.parse({ ...base, plannedStart: "2026-03-01", plannedEnd: "2026-02-01" }),
    ).toThrow();
  });

  it("accepts a planned end on the same day as the start", () => {
    const parsed = createStageInput.parse({
      ...base,
      plannedStart: "2026-03-01",
      plannedEnd: "2026-03-01",
    });
    expect(parsed.plannedEnd).toBeInstanceOf(Date);
  });

  it("refuses a kind the table has no room for", () => {
    expect(() => createStageInput.parse({ ...base, stageKind: "Discovery" })).toThrow();
  });
});

describe("updateStageInput", () => {
  it("needs the row version it is replacing", () => {
    expect(() =>
      updateStageInput.parse({
        stageId: 4,
        name: "Delivery",
        stageKind: "Delivery",
        status: "Planned",
      }),
    ).toThrow();
  });

  it("accepts the version as the string a row carries it as", () => {
    const parsed = updateStageInput.parse({
      stageId: 4,
      rowVer: "1234",
      name: "Delivery",
      stageKind: "Delivery",
      status: "Planned",
    });
    expect(parsed.rowVer).toBe(1234);
  });
});

describe("authorizeStageGateInput", () => {
  it("takes a decision, or none at all to undo an authorisation", () => {
    expect(
      authorizeStageGateInput.parse({
        stageId: 4,
        rowVer: 1,
        gateDecisionId: 9,
        status: "Authorized",
      }).gateDecisionId,
    ).toBe(9);
    expect(
      authorizeStageGateInput.parse({
        stageId: 4,
        rowVer: 1,
        gateDecisionId: null,
        status: "Planned",
      }).gateDecisionId,
    ).toBeNull();
  });

  it("refuses an id that is not a positive whole number", () => {
    expect(() =>
      authorizeStageGateInput.parse({
        stageId: 4,
        rowVer: 1,
        gateDecisionId: 0,
        status: "Authorized",
      }),
    ).toThrow();
  });
});

describe("deleteStageInput", () => {
  it("needs both the stage and its version", () => {
    expect(deleteStageInput.parse({ stageId: 4, rowVer: 2 })).toEqual({ stageId: 4, rowVer: 2 });
    expect(() => deleteStageInput.parse({ stageId: 4 })).toThrow();
  });
});

describe("setToleranceInput", () => {
  it("accepts a tolerance held against the project itself", () => {
    const parsed = setToleranceInput.parse({ projectId: 2, timePlusDays: 10 });
    expect(parsed.stageId).toBeUndefined();
    expect(parsed.keyDeliverableId).toBeUndefined();
    expect(parsed.scopeTolerance).toBeNull();
  });

  it("refuses a tolerance that names two levels at once", () => {
    expect(() =>
      setToleranceInput.parse({ projectId: 2, stageId: 4, keyDeliverableId: 11 }),
    ).toThrow();
  });

  it("refuses an existing tolerance sent without its version", () => {
    expect(() => setToleranceInput.parse({ projectId: 2, toleranceId: 7 })).toThrow();
    expect(setToleranceInput.parse({ projectId: 2, toleranceId: 7, rowVer: 88 }).rowVer).toBe(88);
  });

  it("refuses a negative allowance in any dimension", () => {
    expect(() => setToleranceInput.parse({ projectId: 2, timePlusDays: -1 })).toThrow();
    expect(() => setToleranceInput.parse({ projectId: 2, costPlusPct: -0.5 })).toThrow();
    expect(() => setToleranceInput.parse({ projectId: 2, costMinusAmount: -100 })).toThrow();
  });

  it("turns an empty qualitative tolerance into nothing at all", () => {
    const parsed = setToleranceInput.parse({
      projectId: 2,
      scopeTolerance: "   ",
      qualityTolerance: "No defects at severity one.",
    });
    expect(parsed.scopeTolerance).toBeNull();
    expect(parsed.qualityTolerance).toBe("No defects at severity one.");
  });

  it("refuses a reading that is not green, amber or red", () => {
    expect(() => setToleranceInput.parse({ projectId: 2, manualStatus: "Blue" })).toThrow();
  });
});
