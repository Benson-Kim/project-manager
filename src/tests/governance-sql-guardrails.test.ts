import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

function sql(path: string): string {
  return readFileSync(path, "utf8").replace(/\r\n/g, "\n");
}

/**
 * Guardrail: the figure the stages view and the board's reports judge a stage by is what it will
 * have cost when it closes, so it counts the money already spent as well as the money still
 * expected. Counting only what is still expected let a stage that had used its whole budget read
 * as being comfortably inside it.
 */
describe("usp_ProjectStage_List forecasts what a stage will have cost", () => {
  const text = sql("db/procs/project-stage/usp_ProjectStage_List.sql");

  it("sums every amount on the stage's budget lines, spent and expected alike", () => {
    const forecast = text.slice(
      text.indexOf("(SELECT SUM(t.Amount)"),
      text.indexOf("AS ForecastSpend"),
    );
    expect(forecast).toContain("FROM app.FinancialTransaction AS t");
    expect(forecast).toContain("WHERE fl.StageId = s.StageId");
    expect(forecast).not.toContain("IsForecast");
  });
});

/**
 * Guardrail: a transfer file cannot name a stakeholder, an issue or an attachment of this
 * database, and the update procedures write every column they are given. The rows a plan is
 * matched against therefore carry those ids, so an import hands them back untouched instead of
 * clearing what the file has no way to say.
 */
describe("the registers read for a transfer carry their local-only references", () => {
  const cases: Array<[string, string[]]> = [
    [
      "db/procs/quality-record/usp_QualityRecord_ListForTransfer.sql",
      ["q.ReviewerStakeholderId,", "q.OffSpecIssueId,", "q.EvidenceAttachmentId,"],
    ],
    [
      "db/procs/project-benefit/usp_ProjectBenefit_ListForTransfer.sql",
      ["b.ObjectiveId,", "b.OwnerStakeholderId,"],
    ],
    ["db/procs/follow-on-action/usp_FollowOnAction_ListForTransfer.sql", ["f.RiskIssueId,"]],
    ["db/procs/lesson/usp_Lesson_ListForTransfer.sql", ["l.RiskIssueId,"]],
    ["db/procs/governance-report/usp_GovernanceReport_ListForTransfer.sql", ["g.RiskIssueId,"]],
  ];

  for (const [path, columns] of cases) {
    it(`${path.split("/").pop()} returns ${columns.length} of them`, () => {
      const text = sql(path);
      for (const column of columns) expect(text).toContain(column);
    });
  }
});
