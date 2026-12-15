import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

function sql(path: string): string {
  return readFileSync(path, "utf8").replace(/\r\n/g, "\n");
}

/**
 * Guardrail: stages and their tolerances belong to PRINCE2 projects. A project switched to another
 * method keeps its stage rows, so the escalation run reads only the projects the stages portfolio
 * shows, or it would raise alerts for stages nobody can see any more.
 */
describe("usp_Escalation_ListStageReadings reads PRINCE2 projects only", () => {
  const readings = sql("db/procs/escalation/usp_Escalation_ListStageReadings.sql");
  const portfolio = sql("db/procs/project-stage/usp_ProjectStage_ListPortfolio.sql");

  it("filters on the project's governance method, as the stages portfolio does", () => {
    expect(portfolio).toContain("p.[GovernanceMode] = N'PRINCE2'");
    expect(readings).toMatch(
      /JOIN app\.Project AS p ON p\.ProjectId = r\.ProjectId AND p\.IsDeleted = 0\s+AND p\.\[GovernanceMode\] = N'PRINCE2'/,
    );
  });

  it("reads the stage's own tolerance and the shared forecast", () => {
    expect(readings).toContain("t.KeyDeliverableId IS NULL");
    expect(readings).toContain("CROSS APPLY dbo.ufn_ProjectStage_ForecastSpend(s.StageId) AS fs");
  });
});

describe("usp_EscalationRule_Upsert offers the stage rule on PRINCE2 projects only", () => {
  const upsert = sql("db/procs/escalation-rule/usp_EscalationRule_Upsert.sql");

  it("refuses to switch it on elsewhere, after the access check, and still lets it be switched off", () => {
    const access = upsert.indexOf("EXEC dbo.usp_Project_AssertAccess");
    const refusal = upsert.indexOf(
      "IF @RuleKind = N'stage_outside_tolerance' AND @IsEnabled = 1 AND @GovernanceMode <> N'PRINCE2'",
    );
    expect(access).toBeGreaterThan(0);
    expect(refusal).toBeGreaterThan(access);
  });
});
