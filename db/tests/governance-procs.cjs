// Behaviour checks for the governance report and settings procs: that only a project Manager writes a
// report, that a status pack is accepted with its overall status and audience and a bad value is
// refused, that every linked id belongs to the report's own project, that a stale RowVer is a
// conflict, that an Internal report does not exist for an external member of its project in any read
// or write, that a denied module's health figures come back NULL, that only final reports count as a
// project's latest, and the recycle-bin collision rules for document numbers.
//
// The static guardrail src/tests/proc-access-levels.test.ts pins what the proc TEXT says and the
// module's Vitest suites mock execProc, so neither executes the authorization. This file runs it.
//
// Runs against the seeded database in the CI db-apply job (E2E_SEED=1: users 1 admin, 3 e2e-pm,
// 4 e2e-contributor, 5 e2e-viewer) and locally: node db/tests/governance-procs.cjs. Creates
// throwaway projects and leaves soft-deleted rows behind, so never point it at a real database.
// The global settings are only ever sent invalid or unauthorised saves, so they never change.
// Env: DB_SERVER, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME (DB_NAME must be set; .env fills the rest).
const { exec, expectCode, ok, one, run } = require("./support/harness.cjs");

const ADMIN = 1;
const PM = 3;
const CONTRIB = 4;
const VIEWER = 5;

async function project(name) {
  const row = await one("usp_Project_Create", {
    ProjectName: name, A1: 0, DA: 0, DAS: 0, DO: 0,
    PurchaseEquipment: 0, SimilarProject: 0, ActorUserId: PM,
  });
  return row.ProjectId;
}
const members = (projectId, assignees) =>
  exec("usp_ProjectAssignee_Set", {
    ProjectId: projectId, AssigneesJson: JSON.stringify(assignees), ActorUserId: PM,
  });
const PACK = JSON.stringify({ reportType: "PSR" });
const draft = (projectId, actor, extra = {}) =>
  one("usp_GovernanceReport_CreateDraft", {
    ProjectId: projectId, ReportType: "PSR", Title: "Status pack", ReportDate: "2026-12-10",
    BodyJson: PACK, ActorUserId: actor, ...extra,
  });
const get = (reportId, actor) =>
  one("usp_GovernanceReport_GetById", { ReportId: reportId, ActorUserId: actor });
const save = (row, actor, extra = {}) =>
  one("usp_GovernanceReport_Update", {
    ReportId: row.ReportId, Title: row.Title, ReportDate: "2026-12-10", BodyJson: PACK,
    RiskIssueId: row.RiskIssueId, RowVer: row.RowVer, ActorUserId: actor, ...extra,
  });
const finalize = (row, actor) =>
  one("usp_GovernanceReport_Finalize", {
    ReportId: row.ReportId, SnapshotJson: JSON.stringify({ capturedAtUtc: "2026-12-10", body: {} }),
    RowVer: row.RowVer, ActorUserId: actor,
  });
const approvals = (row, actor, list) =>
  exec("usp_GovernanceReport_SetApprovals", {
    ReportId: row.ReportId, ApprovalsJson: JSON.stringify(list), ActorUserId: actor,
  });
const remove = (row, actor) =>
  exec("usp_GovernanceReport_Delete", { ReportId: row.ReportId, RowVer: row.RowVer, ActorUserId: actor });
async function list(projectId, actor) {
  const [rows] = await exec("usp_GovernanceReport_List", {
    ProjectId: projectId, ActorUserId: actor, Page: 1, PageSize: 100,
  });
  return rows;
}
async function portfolio(actor, search) {
  const [rows] = await exec("usp_GovernanceReport_ListPortfolio", {
    ActorUserId: actor, Search: search, Page: 1, PageSize: 100,
  });
  return rows;
}
async function forTransfer(projectId, actor) {
  const [rows] = await exec("usp_GovernanceReport_ListForTransfer", {
    ProjectId: projectId, ActorUserId: actor,
  });
  return rows;
}
async function recycleBin(projectId, actor) {
  const [rows] = await exec("usp_RecycleBin_List", {
    ProjectId: projectId, ActorUserId: actor, EntityName: "app.GovernanceReport", PageSize: 100,
  });
  return rows;
}
const health = (projectId, actor, sharedOnly = 0) =>
  one("usp_Project_HealthSummary", {
    ProjectId: projectId, ActorUserId: actor, Today: "2026-12-10", SharedOnly: sharedOnly,
  });
const risk = (projectId, description, extra = {}) =>
  one("usp_RiskIssue_Create", {
    ProjectId: projectId, Description: description, Category: "Risk", DateIdentified: null,
    Status: "Open", Priority: "High", Impact: null, Probability: null, MitigationPlan: null,
    Owner: null, DueDate: null, VisibilityScope: null, ActorUserId: PM, ...extra,
  });

run(async () => {
  const stamp = `gov-${Date.now()}`;

  // P1 carries all three levels; P2 has only the PM; in P3 the contributor's user is an external Manager.
  // All three run without PRINCE2, so the status pack is the report they issue.
  const P1 = await project(`${stamp}-p1`);
  const P2 = await project(`${stamp}-p2`);
  const P3 = await project(`${stamp}-p3`);
  await members(P1, [
    { role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" },
    { role: "Team member", personName: "c", userId: CONTRIB, accessLevel: "Contributor" },
    { role: "Team member", personName: "v", userId: VIEWER, accessLevel: "Viewer" },
  ]);
  await members(P2, [
    { role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" },
  ]);
  await members(P3, [
    { role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" },
    { role: "Stakeholder", personName: "c", userId: CONTRIB, accessLevel: "Manager", isExternal: true },
  ]);

  // ---- only a Manager writes ------------------------------------------------------------------
  await expectCode(50003, "a Viewer cannot create a report", () => draft(P1, VIEWER));
  await expectCode(50003, "a Contributor cannot create a report", () => draft(P1, CONTRIB));
  const r1 = await draft(P1, PM, { Title: `${stamp} pack` });
  ok(r1.ProjectId === P1 && r1.ReleaseState === "Draft" && r1.ReportType === "PSR",
    "a Manager starts a status pack on a project run without PRINCE2");
  ok(r1.VisibilityScope === "Shared" && r1.OverallRag === "Green",
    "a new report is Shared and Green unless asked otherwise");
  await expectCode(50003, "a Contributor cannot save a report", () => save(r1, CONTRIB));
  await expectCode(50003, "a Contributor cannot record approvals", () =>
    approvals(r1, CONTRIB, [{ name: "Sponsor", approvalStatus: "Pending" }]));
  await expectCode(50003, "a Contributor cannot finalise", () => finalize(r1, CONTRIB));
  await expectCode(50003, "a Contributor cannot delete a report", () => remove(r1, CONTRIB));

  // ---- what a status pack accepts -------------------------------------------------------------
  await expectCode(50004, "an unknown report type is refused", () => draft(P1, PM, { ReportType: "XYZ" }));
  await expectCode(50004, "an overall status other than green, amber or red is refused", () =>
    draft(P1, PM, { OverallRag: "Blue" }));
  await expectCode(50004, "an audience other than internal or shared is refused", () =>
    draft(P1, PM, { VisibilityScope: "Public" }));
  const amber = await save(r1, PM, { OverallRag: "Amber" });
  ok(amber.OverallRag === "Amber" && amber.VisibilityScope === "Shared",
    "a save sets the overall status and keeps the audience it was not sent");
  await expectCode(50004, "a save with a bad overall status is refused", () =>
    save(amber, PM, { OverallRag: "Blue" }));

  // ---- concurrency ----------------------------------------------------------------------------
  await expectCode(50002, "a save on a stale RowVer is a conflict", () => save(r1, PM));
  await expectCode(50002, "a finalise on a stale RowVer is a conflict", () => finalize(r1, PM));

  // ---- every linked id belongs to the report's own project ------------------------------------
  const foreignRisk = await risk(P2, `${stamp} p2 risk`);
  await expectCode(50004, "a draft cannot link a risk of another project", () =>
    draft(P1, PM, { RiskIssueId: foreignRisk.RiskIssueId }));
  await expectCode(50004, "a save cannot link a risk of another project", () =>
    save(amber, PM, { RiskIssueId: foreignRisk.RiskIssueId }));
  const p2Report = await draft(P2, PM);
  await expectCode(50003, "a non-member cannot read another project's report", () =>
    get(p2Report.ReportId, CONTRIB));
  await expectCode(50003, "nor save it", () => save(p2Report, CONTRIB));
  await expectCode(50003, "nor delete it", () => remove(p2Report, VIEWER));

  // ---- only a final report is the project's latest --------------------------------------------
  ok((await health(P1, PM)).LatestReportId === null, "drafts are not the project's latest report");
  const final = await finalize(amber, PM);
  ok(final.ReleaseState === "Final", "a Manager finalises");
  ok((await health(P1, PM)).LatestReportId === final.ReportId, "the final status pack is the latest");
  await expectCode(50004, "a final report cannot be saved again", () => save(final, PM));

  // ---- a denied module's figures come back NULL -----------------------------------------------
  await exec("usp_ProjectPermission_Set", {
    ProjectId: P1, UserId: VIEWER,
    OverridesJson: JSON.stringify([{ module: "risks-issues", verb: "read", allowed: false }]),
    ActorUserId: PM,
  });
  ok((await health(P1, VIEWER)).OpenHighRisksCount === null, "a risks read-deny hides the risk count");
  ok((await health(P1, PM)).OpenHighRisksCount !== null, "while the Manager still sees it");

  // ---- an Internal report does not exist for an external member -------------------------------
  await expectCode(50003, "an external Manager cannot mark a report internal", () =>
    draft(P3, CONTRIB, { VisibilityScope: "Internal" }));
  const sharedReport = await draft(P3, CONTRIB, { Title: `${stamp} shared` });
  const internalReport = await draft(P3, PM, { Title: `${stamp} internal`, VisibilityScope: "Internal" });
  ok(internalReport.VisibilityScope === "Internal", "an internal Manager creates an Internal report");
  await expectCode(50001, "an Internal report is not found by an external member", () =>
    get(internalReport.ReportId, CONTRIB));
  await expectCode(50001, "nor can they save it", () => save(internalReport, CONTRIB));
  await expectCode(50001, "nor record its approvals", () =>
    approvals(internalReport, CONTRIB, [{ name: "Sponsor", approvalStatus: "Pending" }]));
  await expectCode(50001, "nor finalise it", () => finalize(internalReport, CONTRIB));
  await expectCode(50001, "nor delete it", () => remove(internalReport, CONTRIB));
  const externalList = await list(P3, CONTRIB);
  ok(!externalList.some((r) => r.ReportId === internalReport.ReportId), "the Internal report leaves their list");
  ok(externalList.some((r) => r.ReportId === sharedReport.ReportId), "the Shared one stays");
  ok((await list(P3, PM)).some((r) => r.ReportId === internalReport.ReportId), "the Manager lists both");
  ok(!(await portfolio(CONTRIB, stamp)).some((r) => r.ReportId === internalReport.ReportId),
    "the Internal report leaves their portfolio list");
  ok((await portfolio(PM, stamp)).some((r) => r.ReportId === internalReport.ReportId),
    "while the Manager's portfolio list keeps it");
  ok(!(await forTransfer(P3, CONTRIB)).some((r) => r.ReportId === internalReport.ReportId),
    "an export by an external member leaves the Internal report out");
  ok((await forTransfer(P3, PM)).some((r) => r.ReportId === internalReport.ReportId),
    "an export by the Manager carries it");
  await expectCode(50003, "an external member cannot make a Shared report internal", () =>
    save(sharedReport, CONTRIB, { VisibilityScope: "Internal" }));
  await remove(await get(internalReport.ReportId, PM), PM);
  ok(!(await recycleBin(P3, CONTRIB)).some((r) => r.EntityId === internalReport.ReportId),
    "a deleted Internal report stays out of an external member's recycle bin");
  ok((await recycleBin(P3, PM)).some((r) => r.EntityId === internalReport.ReportId),
    "and is in the Manager's");
  await expectCode(50001, "an external member cannot restore it", () =>
    exec("usp_RecycleBin_Restore", {
      ProjectId: P3, EntityName: "app.GovernanceReport", EntityId: internalReport.ReportId,
      ActorUserId: CONTRIB, CollisionPolicy: "refuse",
    }));

  await risk(P3, `${stamp} shared risk`);
  await risk(P3, `${stamp} internal risk`, { VisibilityScope: "Internal" });
  ok((await health(P3, PM)).OpenHighRisksCount === 2, "the Manager counts every open high risk");
  ok((await health(P3, PM, 1)).OpenHighRisksCount === 1, "the Shared-only health leaves Internal ones out");
  ok((await health(P3, CONTRIB)).OpenHighRisksCount === 1, "an external member never counts them");

  // ---- deleting and restoring keeps document numbers unique -----------------------------------
  const P5 = await project(`${stamp}-p5`);
  const first = await draft(P5, PM);
  await remove(await get(first.ReportId, PM), PM);
  await expectCode(50001, "a deleted report is not found", () => get(first.ReportId, PM));
  const second = await draft(P5, PM);
  ok(second.DocumentNumber === first.DocumentNumber, "the next pack takes the number the deleted one had");
  const restore = (policy) =>
    exec("usp_RecycleBin_Restore", {
      ProjectId: P5, EntityName: "app.GovernanceReport", EntityId: first.ReportId,
      ActorUserId: PM, CollisionPolicy: policy,
    });
  await expectCode(50005, "restoring onto a taken number is refused", () => restore("refuse"));
  await restore("rename");
  ok((await get(first.ReportId, PM)).DocumentNumber === `${first.DocumentNumber}-R1`, "or renamed with -R1");

  // ---- a project with no code is numbered by a token made from its name -----------------------
  const prefix = (await one("usp_GovernanceSettings_Get", { ActorUserId: ADMIN })).DocumentPrefix.trim();
  const numberOf = (token) => [prefix, token, "PSR", "0001"].filter((part) => part !== "").join("-");
  for (const [name, token] of [
    ["Container Platform Migration (Kubernetes)", "CPMK"],
    ["Atlas", "ATLAS"],
    ["Decommissioning!", "DECOMMIS"],
    ["Phase 2 rollout - east", "P2RE"],
    ["a b c d e f g h i j", "ABCDEFGH"],
    ["  (Alpha)   beta  ", "AB"],
    ["\u2014 !", ""],
  ]) {
    const got = (await draft(await project(name), PM)).DocumentNumber;
    ok(got === numberOf(token), `"${name}" is numbered ${numberOf(token)} (got ${got})`);
  }

  // ---- the global settings are the Admin's ----------------------------------------------------
  const settings = await one("usp_GovernanceSettings_Get", { ActorUserId: ADMIN });
  const settingsSave = (actor, extra = {}) =>
    one("usp_GovernanceSettings_Update", {
      DefaultGovernanceMode: settings.DefaultGovernanceMode,
      DocumentPrefix: settings.DocumentPrefix,
      DocumentNumberPattern: settings.DocumentNumberPattern,
      DocumentLinkBase: settings.DocumentLinkBase,
      ReportFooterNotice: settings.ReportFooterNotice,
      IncludeOverviewAdviceByDefault: settings.IncludeOverviewAdviceByDefault,
      RowVer: settings.RowVer, ActorUserId: actor, ...extra,
    });
  await expectCode(50003, "a project manager cannot change the settings", () => settingsSave(PM));
  await expectCode(50004, "a pattern that can outgrow a document number is refused", () =>
    settingsSave(ADMIN, { DocumentNumberPattern: "{PREFIX}{PREFIX}{PREFIX}{PREFIX}-{SEQ}" }));
  await expectCode(50004, "a document link that is not an http or https address is refused", () =>
    settingsSave(ADMIN, { DocumentLinkBase: "javascript:alert(1)" }));

  // Money in one currency carries its code; money in two is never added.
  const P4 = await project(`${stamp}-p4`);
  const setCurrency = (fin, code) =>
    one("usp_Financial_Update", {
      FinancialId: fin.FinancialId, Title: fin.Title, Budget: "1000.00", FirstFiscalYear: 2026, HorizonYears: 5,
      FiscalYearStartMonth: 4, EscalationRate: "0", FlagThresholdRate: "0.1", CurrencyCode: code,
      RowVer: fin.RowVer, ActorUserId: PM,
    });
  await setCurrency(await one("usp_Financial_Create", { ProjectId: P4, Title: "A", FirstFiscalYear: 2026, ActorUserId: PM }), "CAD");
  let money = await health(P4, PM);
  ok(money.CurrencyCode === "CAD" && money.MixedCurrency === false && Number(money.AuthorisedBudget) === 1000,
    "one currency: the health carries its code and its budget");
  await setCurrency(await one("usp_Financial_Create", { ProjectId: P4, Title: "B", FirstFiscalYear: 2026, ActorUserId: PM }), "USD");
  money = await health(P4, PM);
  ok(money.MixedCurrency === true && money.CurrencyCode === null && money.AuthorisedBudget === null && money.BurnPct === null,
    "two currencies: no added budget and no burn");

  // ---- what is behind the colour agrees with the colour ---------------------------------------
  const causes = async (projectId, actor) =>
    (await exec("usp_Project_HealthCauses", { ProjectId: projectId, ActorUserId: actor, Today: "2026-12-10" }))[0];
  const P6 = await project(`${stamp}-p6`);
  await members(P6, [
    { role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" },
    { role: "Team member", personName: "v", userId: VIEWER, accessLevel: "Viewer" },
    { role: "Stakeholder", personName: "c", userId: CONTRIB, accessLevel: "Contributor", isExternal: true },
  ]);
  ok((await health(P6, PM)).ComputedHealthRag === "Green" && (await causes(P6, PM)).length === 0,
    "a green project has no causes");
  const openRisk = await risk(P6, `${stamp} open`);
  await risk(P6, `${stamp} inside`, { VisibilityScope: "Internal" });
  await risk(P6, `${stamp} closed`, { Status: "Closed" });
  await risk(P6, `${stamp} low`, { Priority: "Low" });
  let why = await causes(P6, PM);
  let h6 = await health(P6, PM);
  ok(h6.ComputedHealthRag === "Amber" && why.length === h6.OpenHighRisksCount && why.length === 2
    && why.every((c) => c.Cause === "high-risk" && c.Rag === "Amber" && c.CauseCount === 2),
    "the high risks listed are the ones counted");
  ok((await causes(P6, CONTRIB)).map((c) => c.RecordId).join() === String(openRisk.RiskIssueId),
    "an external member is not told of an Internal risk");
  const red = await draft(P6, PM, { OverallRag: "Red" });
  await finalize(red, PM);
  why = await causes(P6, PM);
  h6 = await health(P6, PM);
  ok(h6.ComputedHealthRag === "Red" && why[0].Cause === "report-red" && why[0].RecordId === red.ReportId,
    "a red report comes first, with the report behind it");
  await exec("usp_ProjectPermission_Set", {
    ProjectId: P6, UserId: VIEWER,
    OverridesJson: JSON.stringify([{ module: "risks-issues", verb: "read", allowed: false }]),
    ActorUserId: PM,
  });
  ok(!(await causes(P6, VIEWER)).some((c) => c.Cause === "high-risk"), "a risks read-deny hides the risks");
  const overdue = await one("usp_KeyDeliverable_Create", {
    ProjectId: P6, KeyRequirement: "Late design", Budget: "1500.00", Deadline: "2026-12-01", ActorUserId: PM,
  });
  await one("usp_KeyDeliverable_Create", {
    ProjectId: P6, KeyRequirement: "Due later", Deadline: "2026-12-31", ActorUserId: PM,
  });
  await setCurrency(await one("usp_Financial_Create", { ProjectId: P6, Title: "A", FirstFiscalYear: 2026, ActorUserId: PM }), "CAD");
  why = await causes(P6, PM);
  h6 = await health(P6, PM);
  ok(why.filter((c) => c.Cause === "overdue-item").map((c) => c.RecordId).join() === String(overdue.KeyDeliverableId)
    && h6.OverdueDeliverablesCount === 1, "the overdue item listed is the one counted");
  const drift = why.find((c) => c.Cause === "budget-drift");
  ok(h6.HasBudgetDrift === true && Number(drift.AuthorisedBudget) === 1000 && Number(drift.WbsTotalBudget) === 1500
    && drift.RecordId !== null, "budgets that differ come with their figures and the financial");
  await expectCode(50003, "a non-member reads no causes", () => causes(P2, VIEWER));
});
