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
  const forecast = sql("db/procs/project-stage/ufn_ProjectStage_ForecastSpend.sql");
  const body = forecast.slice(forecast.indexOf("RETURNS TABLE"));

  it("reads the one forecast the escalation also reads", () => {
    expect(text).toContain("CROSS APPLY dbo.ufn_ProjectStage_ForecastSpend(s.StageId) fs");
    expect(text).toContain("fs.ForecastSpend,");
  });

  it("sums every invoice on the stage's budget lines, spent and expected alike", () => {
    expect(body).toContain("SELECT SUM(t.Amount) AS ForecastSpend");
    expect(body).toContain("FROM app.FinancialTransaction AS t");
    expect(body).toContain("WHERE fl.StageId = @StageId");
    expect(body).not.toContain("IsForecast");
  });

  it("leaves purchase orders out, since their invoices already carry the money", () => {
    expect(body).toContain("AND t.TransactionKind = 'actual'");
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
    [
      "db/procs/product-description/usp_ProductDescription_ListForTransfer.sql",
      ["d.OwnerPersonId,", "d.OwnerName,", "d.ApproverPersonId,", "d.ApproverName,"],
    ],
    ["db/procs/governance-report/usp_GovernanceReport_ListForTransfer.sql", ["g.RiskIssueId,"]],
  ];

  for (const [path, columns] of cases) {
    it(`${path.split("/").pop()} returns ${columns.length} of them`, () => {
      const text = sql(path);
      for (const column of columns) expect(text).toContain(column);
    });
  }
});

/**
 * Guardrail: an Internal report does not exist for an external member of its project. Every proc
 * that takes a report by id answers NOT_FOUND for one; every list and export leaves it out; and
 * only an internal member may mark a report Internal.
 */
describe("an Internal report stays hidden from an external member", () => {
  const dir = "db/procs/governance-report";
  const byId = [
    "GetById",
    "Update",
    "Finalize",
    "SetApprovals",
    "SetDistribution",
    "SetRevisions",
    "Delete",
  ];

  it.each(byId)("usp_GovernanceReport_%s answers NOT_FOUND for one", (name) => {
    const text = sql(`${dir}/usp_GovernanceReport_${name}.sql`);
    expect(text).toMatch(/dbo\.ufn_Visibility_CanSee\(@\w+, @ActorUserId, @ProjectId, @\w+\)/);
    expect(text).toMatch(/WHERE CanSee = 0\)\s+THROW 50001, N'NOT_FOUND:Report not found', 1;/);
  });

  it.each(["List", "ListPortfolio", "ListForTransfer"])(
    "usp_GovernanceReport_%s leaves it out",
    (name) => {
      const text = sql(`${dir}/usp_GovernanceReport_${name}.sql`);
      expect(text).toContain("CROSS APPLY dbo.ufn_Visibility_CanSee(");
      expect(text).toContain("vis.CanSee = 1");
    },
  );

  it("every result set of an export is filtered, not only the reports", () => {
    const text = sql(`${dir}/usp_GovernanceReport_ListForTransfer.sql`);
    expect(text.match(/vis\.CanSee = 1/g)?.length).toBe(4);
  });

  it.each(["CreateDraft", "Update"])(
    "usp_GovernanceReport_%s refuses Internal from an external member",
    (name) => {
      const text = sql(`${dir}/usp_GovernanceReport_${name}.sql`);
      expect(text).toContain("N'FORBIDDEN_ROW:An external member cannot mark a report internal'");
    },
  );

  it("the recycle bin lists and restores it only for those who may see it", () => {
    const list = sql("db/procs/recycle-bin/usp_RecycleBin_List.sql");
    const branch = list.slice(list.indexOf("app.GovernanceReport"));
    expect(branch.slice(0, 2500)).toContain("CanSee = 1");
    const restore = sql("db/procs/recycle-bin/usp_RecycleBin_Restore.sql");
    expect(restore).toContain("WHEN N'app.GovernanceReport'");
  });

  it("a status pack is a type the procs accept, with an overall status and audience", () => {
    const create = sql(`${dir}/usp_GovernanceReport_CreateDraft.sql`);
    expect(create).toMatch(/'PSR'/);
    expect(create).toContain("@OverallRag");
    expect(create).toContain("@VisibilityScope");
    const update = sql(`${dir}/usp_GovernanceReport_Update.sql`);
    expect(update).toMatch(/OverallRag\s+= ISNULL\(@OverallRag, OverallRag\)/);
    expect(update).toMatch(/VisibilityScope\s+= ISNULL\(@VisibilityScope, VisibilityScope\)/);
  });
});
