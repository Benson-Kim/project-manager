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
const { exec, expectCode, ok, one, query, run } = require("./support/harness.cjs");

const ADMIN = 1;
const PM = 3;
const CONTRIB = 4;
const VIEWER = 5;

const created = [];
async function project(name, extra = {}) {
  const row = await one("usp_Project_Create", {
    ProjectName: name, A1: 0, DA: 0, DAS: 0, DO: 0,
    PurchaseEquipment: 0, SimilarProject: 0, ActorUserId: PM, ...extra,
  });
  created.push(row.ProjectId);
  return row.ProjectId;
}
/** Frees the project manager's room for new projects, which every run would otherwise use up. */
async function deleteProjects() {
  for (const projectId of created) {
    const { RowVer } = await one("usp_Project_GetById", { ProjectId: projectId, ActorUserId: ADMIN });
    await exec("usp_Project_Delete", { ProjectId: projectId, RowVer, ActorUserId: ADMIN });
  }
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
  ok(money.ComputedHealthRag === "Green", "budgets in two currencies are still something to measure");

  // ---- what is behind the colour agrees with the colour ---------------------------------------
  const causes = async (projectId, actor) =>
    (await exec("usp_Project_HealthCauses", { ProjectId: projectId, ActorUserId: actor, Today: "2026-12-10" }))[0];
  const P6 = await project(`${stamp}-p6`);
  await members(P6, [
    { role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" },
    { role: "Team member", personName: "v", userId: VIEWER, accessLevel: "Viewer" },
    { role: "Stakeholder", personName: "c", userId: CONTRIB, accessLevel: "Contributor", isExternal: true },
  ]);
  ok((await health(P6, PM)).ComputedHealthRag === null && (await causes(P6, PM)).length === 0,
    "a project with nothing to measure is not rated and has no causes");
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

  // Every rule that colours a project has a cause under the same colour.
  const P13 = await project(`${stamp}-p13`);
  await members(P13, [{ role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" }]);
  const kinds = async () => (await causes(P13, PM)).map((c) => `${c.Rag}:${c.Cause}`);
  const amberReport = await draft(P13, PM, { OverallRag: "Amber" });
  await finalize(amberReport, PM);
  ok((await health(P13, PM)).ComputedHealthRag === "Amber" && (await kinds()).join() === "Amber:report-amber",
    "an amber report is its own cause");
  await one("usp_KeyDeliverable_Create", {
    ProjectId: P13, KeyRequirement: "Sign-off", Deadline: "2026-12-01", IsMilestone: 1, ActorUserId: PM,
  });
  ok((await health(P13, PM)).ComputedHealthRag === "Red" && (await kinds()).includes("Red:overdue-milestone"),
    "an overdue milestone is a red cause");
  const spending = await one("usp_Financial_Create", { ProjectId: P13, Title: "A", FirstFiscalYear: 2026, ActorUserId: PM });
  await setCurrency(spending, "CAD");
  const spentOn = await one("usp_FinancialLine_Create", {
    FinancialId: spending.FinancialId, Section: "other", Description: "Works",
    ActorUserId: PM,
  });
  const invoice = (amount) =>
    exec("usp_FinancialTransaction_Create", {
      FinancialLineId: spentOn.FinancialLineId, TransactionDate: "2026-12-01", Amount: amount, ActorUserId: PM,
    });
  await invoice("950.00");
  ok((await kinds()).includes("Amber:high-burn"), "more than 90% spent is an amber cause");
  await invoice("200.00");
  const spent = await kinds();
  ok(spent.includes("Red:over-budget") && !spent.includes("Amber:high-burn"), "over budget is a red cause");

  // No cause is left off the list.
  const P14 = await project(`${stamp}-p14`);
  await members(P14, [{ role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" }]);
  for (let i = 0; i < 51; i += 1) await risk(P14, `${stamp} many ${i}`);
  const many = await causes(P14, PM);
  ok(many.length === 51 && many.every((c) => c.CauseCount === 51), "every one of 51 high risks is listed");

  // Hidden causes and no causes read the same to an external member.
  const outsider = [
    { role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" },
    { role: "Stakeholder", personName: "c", userId: CONTRIB, accessLevel: "Contributor", isExternal: true },
  ];
  const Bare = await project(`${stamp}-bare`);
  const Veiled = await project(`${stamp}-veiled`);
  await members(Bare, outsider);
  await members(Veiled, outsider);
  await one("usp_KeyDeliverable_Create", {
    ProjectId: Veiled, KeyRequirement: "Inside", Deadline: "2026-12-01", VisibilityScope: "Internal", ActorUserId: PM,
  });
  await risk(Veiled, `${stamp} inside only`, { VisibilityScope: "Internal" });
  const unseen = await draft(Veiled, PM, { OverallRag: "Red", VisibilityScope: "Internal" });
  await finalize(unseen, PM);
  ok((await health(Veiled, PM)).ComputedHealthRag === "Red", "the hidden records do colour it for the team");
  const seen = async (projectId) => {
    const figures = { ...(await health(projectId, CONTRIB)) };
    for (const own of ["ProjectId", "ProjectCode", "ProjectName"]) delete figures[own];
    return JSON.stringify([figures, await causes(projectId, CONTRIB)]);
  };
  ok((await seen(Veiled)) === (await seen(Bare)), "an external member is answered as for a project with none");
  ok((await health(Bare, CONTRIB)).ComputedHealthRag === null, "and that answer is not rated");
  ok((await health(Veiled, PM, 1)).ComputedHealthRag === null,
    "a shared report of a project with only Internal data has no colour to take");

  // ---- an earlier report rates the project, but not the next report ---------------------------
  const both = async (projectId) => {
    const h = await health(projectId, PM);
    return `${h.ComputedHealthRag}/${h.RegisterHealthRag}`;
  };
  const Stuck = await project(`${stamp}-stuck`);
  await finalize(await draft(Stuck, PM, { OverallRag: "Red" }), PM);
  ok((await both(Stuck)) === "Red/null", `a final red pack alone rates the project only, got ${await both(Stuck)}`);
  await one("usp_KeyDeliverable_Create", { ProjectId: Stuck, KeyRequirement: "Work", ActorUserId: PM });
  ok((await both(Stuck)) === "Red/Green", `what was fixed starts the next report green, got ${await both(Stuck)}`);
  await one("usp_KeyDeliverable_Create", {
    ProjectId: Stuck, KeyRequirement: "Late", IsMilestone: 1, StartDate: "2026-01-10", Deadline: "2026-01-10",
    ActorUserId: PM,
  });
  ok((await both(Stuck)) === "Red/Red", `an overdue milestone still starts it red, got ${await both(Stuck)}`);

  // ---- Green only where there is something to measure -----------------------------------------
  const measured = async (name, arrange, extra) => {
    const projectId = await project(`${stamp}-${name}`, extra);
    await arrange(projectId);
    return [projectId, (await health(projectId, PM)).ComputedHealthRag];
  };
  const deliverable = (ProjectId, extra = {}) =>
    one("usp_KeyDeliverable_Create", { ProjectId, KeyRequirement: "Work", ActorUserId: PM, ...extra });
  const financial = async (ProjectId, budget = "0", currency = "CAD", extra = {}) => {
    const made = await one("usp_Financial_Create", { ProjectId, Title: currency, FirstFiscalYear: 2026, ActorUserId: PM });
    return one("usp_Financial_Update", {
      FinancialId: made.FinancialId, Title: made.Title, Budget: budget, FirstFiscalYear: 2026, HorizonYears: 5,
      FiscalYearStartMonth: 4, EscalationRate: "0", FlagThresholdRate: "0.1", CurrencyCode: currency,
      RowVer: made.RowVer, ActorUserId: PM, ...extra,
    });
  };
  const costLine = (fin, amounts = []) =>
    one("usp_FinancialLine_Create", {
      FinancialId: fin.FinancialId, Section: "other", Description: "Works",
      AmountsJson: JSON.stringify(amounts), ActorUserId: PM,
    });
  const planned = [{ fiscalYear: 2026, amount: "10.00" }];
  const spend = (on, extra = {}) =>
    one("usp_FinancialTransaction_Create", {
      FinancialLineId: on.FinancialLineId, TransactionDate: "2026-12-01", Amount: "10.00", ActorUserId: PM,
      ...extra,
    });
  const feeOnly = (p) => financial(p, "0", "CAD", { RecurrentFees: "250.00" });
  const order = async (p) => spend(await costLine(await financial(p)), { TransactionKind: "committed" });
  const forecast = async (p) => spend(await costLine(await financial(p)), { IsForecast: 1 });
  const removeTransaction = ({ FinancialTransactionId, RowVer }) =>
    exec("usp_FinancialTransaction_Delete", { FinancialTransactionId, RowVer, ActorUserId: PM });
  const charter = async (ProjectId) => {
    const { RowVer } = await one("usp_Project_GetById", { ProjectId, ActorUserId: PM });
    await exec("usp_Project_SetCharterEstimate", { ProjectId, FinancingCost: "500.00", RowVer, ActorUserId: PM });
  };
  const cases = [
    ["completed", "Green", (p) => deliverable(p, { Status: "Completed" })],
    ["cancelled", null, (p) => deliverable(p, { Status: "Cancelled" })],
    ["closed-risk", "Green", (p) => risk(p, `${stamp} done`, { Status: "Closed" })],
    ["low-risk", "Green", (p) => risk(p, `${stamp} small`, { Priority: "Low" })],
    ["deleted", null, async (p) => {
      const item = await deliverable(p);
      await exec("usp_KeyDeliverable_Delete", { KeyDeliverableId: item.KeyDeliverableId, RowVer: item.RowVer, ActorUserId: PM });
      const gone = await risk(p, `${stamp} gone`);
      await exec("usp_RiskIssue_Delete", { RiskIssueId: gone.RiskIssueId, RowVer: gone.RowVer, ActorUserId: PM });
    }],
    ["zero-budget", null, async (p) => costLine(await financial(p))],
    ["zero-planned", "Green", async (p) => costLine(await financial(p), planned)],
    ["zero-spent", "Green", async (p) => spend(await costLine(await financial(p)))],
    ["budget", "Green", (p) => financial(p, "1000.00")],
    ["mixed-empty", null, async (p) => {
      await financial(p);
      await financial(p, "0", "USD");
    }],
    ["mixed-planned", "Green", async (p) => {
      await costLine(await financial(p), planned);
      await financial(p, "0", "USD");
    }],
    ["mixed-spent", "Green", async (p) => {
      await spend(await costLine(await financial(p)));
      await financial(p, "0", "USD");
    }],
    ["charter", "Green", charter],
    ["recurring-cost", "Green", () => {}, { RecurrentCost: 75 }],
    ["recurring-fee", "Green", feeOnly],
    ["purchase-order", "Green", order],
    ["forecast", "Green", forecast],
    ["deleted-fee", null, async (p) => {
      const { FinancialId, RowVer } = await feeOnly(p);
      await exec("usp_Financial_Delete", { FinancialId, RowVer, ActorUserId: PM });
    }],
    ["deleted-order", null, async (p) => removeTransaction(await order(p))],
    ["deleted-forecast", null, async (p) => removeTransaction(await forecast(p))],
    ["deleted-line", null, async (p) => {
      const line = await costLine(await financial(p), planned);
      await exec("usp_FinancialLine_Delete", {
        FinancialLineId: line.FinancialLineId, RowVer: line.RowVer, ActorUserId: PM,
      });
    }],
    ["draft-only", null, (p) => draft(p, PM)],
    ["actions-only", null, async (p) => {
      const meeting = await one("usp_Meeting_Create", { ProjectId: p, Subject: "Weekly", ActorUserId: PM });
      await one("usp_MeetingActionItem_Create", { MeetingId: meeting.MeetingId, Action: "send it", ActorUserId: PM });
    }],
  ];
  const rated = {};
  for (const [name, colour, arrange, extra] of cases) {
    const [projectId, got] = await measured(name, arrange, extra);
    rated[name] = projectId;
    ok(got === colour, `${name}: expected ${colour}, got ${got}`);
  }

  // What a reader may not see is no measure for them.
  const [Closed] = await measured("closed-off", async (p) => {
    await members(p, [
      { role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" },
      { role: "Team member", personName: "v", userId: VIEWER, accessLevel: "Viewer" },
    ]);
    await deliverable(p);
    await risk(p, `${stamp} unseen`, { Priority: "Low" });
    await charter(p);
    await spend(await costLine(await financial(p, "500.00"), planned));
    await finalize(await draft(p, PM), PM);
    await exec("usp_ProjectPermission_Set", {
      ProjectId: p, UserId: VIEWER,
      OverridesJson: JSON.stringify(["key-deliverables", "risks-issues", "financials", "governance"]
        .map((module) => ({ module, verb: "read", allowed: false }))),
      ActorUserId: PM,
    });
  });
  ok((await health(Closed, PM)).ComputedHealthRag === "Green"
    && (await health(Closed, VIEWER)).ComputedHealthRag === null,
    "a reader denied every module is told the project is not rated");

  const colourWithout = async (module, name, arrange, extra) => {
    const [projectId] = await measured(`${name}-without-${module}`, async (p) => {
      await members(p, [
        { role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" },
        { role: "Team member", personName: "v", userId: VIEWER, accessLevel: "Viewer" },
      ]);
      await arrange(p);
      await exec("usp_ProjectPermission_Set", {
        ProjectId: p, UserId: VIEWER,
        OverridesJson: JSON.stringify([{ module, verb: "read", allowed: false }]),
        ActorUserId: PM,
      });
    }, extra);
    return (await health(projectId, VIEWER)).ComputedHealthRag;
  };
  ok((await colourWithout("financials", "cost", () => {}, { RecurrentCost: 75 })) === null,
    "a recurring cost is no measure without the financials");
  ok((await colourWithout("financials", "fee", feeOnly)) === null,
    "a recurring fee is no measure without the financials");
  ok((await colourWithout("financials", "order", order)) === null,
    "a purchase order is no measure without the financials");
  ok((await colourWithout("financial-tax-invoices", "order", order)) === null,
    "a purchase order is no measure without the invoices");
  ok((await colourWithout("financial-tax-invoices", "forecast", forecast)) === null,
    "a forecast is no measure without the invoices");
  ok((await colourWithout("financial-tax-invoices", "fee", feeOnly)) === "Green",
    "a recurring fee stays a measure without the invoices");

  const [summary] = await exec("usp_Project_PortfolioSummary", { ActorUserId: PM, Today: "2026-12-10" });
  const place = (projectId) => summary.findIndex((row) => row.ProjectId === projectId);
  ok(place(rated["zero-spent"]) >= 0 && place(rated["zero-spent"]) < place(rated.cancelled),
    "the portfolio lists a project that is not rated after a green one");

  // ---- the health's progress is the plan's own, as each reader sees the plan --------------------
  const P7 = await project(`${stamp}-p7`);
  await members(P7, [
    { role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" },
    { role: "Team member", personName: "v", userId: VIEWER, accessLevel: "Viewer" },
    { role: "Stakeholder", personName: "c", userId: CONTRIB, accessLevel: "Contributor", isExternal: true },
  ]);
  const progress = async (actor, sharedOnly) => {
    const { WeightedProgressPct: pct } = await health(P7, actor, sharedOnly);
    return pct === null ? null : Number(pct);
  };
  const item = (name, extra) =>
    one("usp_KeyDeliverable_Create", { ProjectId: P7, KeyRequirement: name, ActorUserId: PM, ...extra });
  ok((await progress(PM)) === null, "a project without items has no progress");
  await item("Dropped", { StartDate: "2026-12-01", Deadline: "2026-12-10", Status: "Cancelled" });
  ok((await progress(PM)) === 0, "a plan of cancelled items reads 0, as its page does");
  await item("Stated", {
    StartDate: "2026-12-01", Deadline: "2026-12-10", Status: "In Progress", PercentComplete: 20,
  });
  ok((await progress(PM)) === 20, "a stated percent counts, not the status");
  await item("Inside", {
    StartDate: "2026-12-01", Deadline: "2026-12-30", PercentComplete: 100, VisibilityScope: "Internal",
  });
  ok((await progress(PM)) === 80, "each item weighs its days");
  ok((await progress(CONTRIB)) === 20, "an external member's progress leaves the Internal item out");
  ok((await progress(PM, 1)) === 20, "the shared-only progress leaves the Internal item out");
  const ticked = await item("Ticked", { StartDate: "2026-12-01", Deadline: "2026-12-10" });
  await one("usp_Requirement_Create", {
    ProjectId: P7, RequirementType: "FR", Requirement: "Done", IsMet: 1,
    KeyDeliverableIds: JSON.stringify([ticked.KeyDeliverableId]), ActorUserId: PM,
  });
  ok((await progress(CONTRIB)) === 60, "a met requirement counts as progress");
  const deny = (module) =>
    exec("usp_ProjectPermission_Set", {
      ProjectId: P7, UserId: VIEWER,
      OverridesJson: JSON.stringify([{ module, verb: "read", allowed: false }]), ActorUserId: PM,
    });
  const P8 = await project(`${stamp}-p8`);
  await members(P8, [
    { role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" },
    { role: "Stakeholder", personName: "c", userId: CONTRIB, accessLevel: "Contributor", isExternal: true },
  ]);
  const nested = (name, extra) =>
    one("usp_KeyDeliverable_Create", { ProjectId: P8, KeyRequirement: name, ActorUserId: PM, ...extra });
  const planOf = async (actor, sharedOnly) => Number((await health(P8, actor, sharedOnly)).WeightedProgressPct);
  const phase = await nested("Phase", { Status: "In Progress" });
  const under = { ParentKeyDeliverableId: phase.KeyDeliverableId, StartDate: "2026-12-01", VisibilityScope: "Internal" };
  await nested("Hidden, done", { ...under, Deadline: "2026-12-09", PercentComplete: 100 });
  await nested("Hidden, not started", { ...under, Deadline: "2026-12-01", PercentComplete: 0 });
  ok((await planOf(PM)) === 90, "a parent weighs its sub-items by their days");
  ok((await planOf(CONTRIB)) === 50, "a parent whose sub-items are all hidden reads its status, not their progress");
  ok((await planOf(PM, 1)) === 50, "the shared-only progress reads that parent the same way");
  const [plan] = await exec("usp_KeyDeliverable_GanttData", { ProjectId: P8, ActorUserId: CONTRIB });
  ok(plan.length === 1 && plan[0].PercentComplete === null, "the plan itself does not carry that parent's rolled-up percent");
  await nested("Visible, half", { ...under, Deadline: "2026-12-10", PercentComplete: 50, VisibilityScope: "Shared" });
  await nested("Dropped", { ...under, Deadline: "2026-12-31", Status: "Cancelled", VisibilityScope: "Shared" });
  ok((await planOf(PM)) === 70, "a cancelled sub-item takes no part in its parent");
  ok((await planOf(CONTRIB)) === 50, "a parent with one visible sub-item reads that one");

  await deny("requirements");
  ok((await progress(VIEWER)) === 64, "a requirements read-deny leaves the ticks out");
  await deny("key-deliverables");
  ok((await progress(VIEWER)) === null, "a deliverables read-deny hides the progress");

  // ---- an external member reads no date, percent or word that comes from an Internal item --------
  const P9 = await project(`${stamp}-p9`);
  await members(P9, [
    { role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" },
    { role: "Stakeholder", personName: "c", userId: CONTRIB, accessLevel: "Manager", isExternal: true },
  ]);
  const add = (projectId, name, extra) =>
    one("usp_KeyDeliverable_Create", { ProjectId: projectId, KeyRequirement: name, ActorUserId: PM, ...extra });
  const itemOf = (id, actor) => one("usp_KeyDeliverable_GetById", { KeyDeliverableId: id, ActorUserId: actor });
  const dayOf = (date) => (date === null ? null : new Date(date).toISOString().slice(0, 10));
  const datesOf = (row) => `${dayOf(row.StartDate)}..${dayOf(row.Deadline)}`;
  const top = await add(P9, "Phase", { Status: "In Progress" });
  const below = { ParentKeyDeliverableId: top.KeyDeliverableId };
  await add(P9, "Seen", { ...below, StartDate: "2026-12-05", Deadline: "2026-12-08", PercentComplete: 40 });
  const inside = await add(P9, "Inside", {
    ...below, StartDate: "2026-12-01", Deadline: "2026-12-30", PercentComplete: 100, VisibilityScope: "Internal",
  });
  ok(datesOf(await itemOf(top.KeyDeliverableId, PM)) === "2026-12-01..2026-12-30", "a parent spans its sub-items");
  const shown = await itemOf(top.KeyDeliverableId, CONTRIB);
  ok(datesOf(shown) === "2026-12-05..2026-12-08", "an external member's parent spans the sub-items they see");
  ok(Number(shown.PercentComplete) === 40, "and carries only their percent");
  for (const [proc, params] of [
    ["usp_KeyDeliverable_List", { Page: 1, PageSize: 50 }],
    ["usp_KeyDeliverable_GanttData", {}],
    ["usp_KeyDeliverable_ListForTransfer", {}],
  ]) {
    const [rows] = await exec(proc, { ProjectId: P9, ActorUserId: CONTRIB, ...params });
    const parent = rows.find((r) => r.KeyDeliverableId === top.KeyDeliverableId);
    ok(parent !== undefined && datesOf(parent) === "2026-12-05..2026-12-08", `${proc} gives the same dates`);
    ok(!rows.some((r) => r.KeyDeliverableId === inside.KeyDeliverableId), `${proc} leaves the Internal item out`);
  }
  const saved = await one("usp_KeyDeliverable_Update", {
    KeyDeliverableId: top.KeyDeliverableId, KeyRequirement: "Phase one", Status: "In Progress",
    StartDate: shown.StartDate, Deadline: shown.Deadline, PercentComplete: shown.PercentComplete,
    PercentCompleteSet: 1, RowVer: shown.RowVer, ActorUserId: CONTRIB,
  });
  ok(saved.KeyRequirement === "Phase one", "they can rename that parent, sending back the dates they were shown");
  ok(datesOf(await itemOf(top.KeyDeliverableId, PM)) === "2026-12-01..2026-12-30", "which leaves its real dates alone");

  // ---- finished work is not overdue, whatever its status says -----------------------------------
  const P10 = await project(`${stamp}-p10`);
  await members(P10, [{ role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" }]);
  const late = { StartDate: "2026-12-01", Deadline: "2026-12-05", Status: "In Progress" };
  await add(P10, "All done", { ...late, PercentComplete: 100 });
  await add(P10, "Nearly", { ...late, PercentComplete: 99 });
  ok((await health(P10, PM)).OverdueDeliverablesCount === 1, "an item at 100% is not counted as overdue");
  ok((await causes(P10, PM)).filter((c) => c.Cause === "overdue-item").length === 1, "nor listed as overdue");

  // ---- what weighs in the progress --------------------------------------------------------------
  const P11 = await project(`${stamp}-p11`);
  await members(P11, [{ role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" }]);
  const pctOf = async () => Number((await health(P11, PM)).WeightedProgressPct);
  const need = (type, extra) =>
    one("usp_Requirement_Create", { ProjectId: P11, RequirementType: type, Requirement: type, ActorUserId: PM, ...extra });
  const group = await add(P11, "Group", {});
  const work = await add(P11, "Work", {
    ParentKeyDeliverableId: group.KeyDeliverableId, StartDate: "2026-12-01", Deadline: "2026-12-10", Status: "In Progress",
  });
  const on = { KeyDeliverableIds: JSON.stringify([work.KeyDeliverableId]) };
  await need("BR", on);
  ok((await pctOf()) === 50, "a need, which cannot be met, leaves the item to its status");
  await need("FR", { ...on, IsMet: 1 });
  const open = await need("FR", on);
  ok((await pctOf()) === 50, "only requirements that can be met are counted");
  const stored = async () => Number((await itemOf(group.KeyDeliverableId, PM)).PercentComplete);
  await exec("usp_Requirement_Delete", { RequirementId: open.RequirementId, RowVer: open.RowVer, ActorUserId: PM });
  ok((await pctOf()) === 100 && (await stored()) === 100, "deleting an open requirement moves the progress, the parent's too");

  // ---- burn sets like against like ----------------------------------------------------------------
  const P12 = await project(`${stamp}-p12`);
  await members(P12, [{ role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" }]);
  const fin = await one("usp_Financial_Create", { ProjectId: P12, Title: "A", FirstFiscalYear: 2026, ActorUserId: PM });
  const taxed = (row, includesTax) =>
    one("usp_Financial_Update", {
      FinancialId: row.FinancialId, Title: row.Title, Budget: "1000.00", FirstFiscalYear: 2026, HorizonYears: 5,
      FiscalYearStartMonth: 4, EscalationRate: "0", FlagThresholdRate: "0.1", CurrencyCode: "CAD",
      BudgetIncludesTax: includesTax, RowVer: row.RowVer, ActorUserId: PM,
    });
  const withTax = await taxed(fin, 1);
  await exec("usp_FinancialTaxProfile_Set", {
    FinancialId: fin.FinancialId, ProfilesJson: JSON.stringify([{ id: null, name: "Tax", rate: "0.1" }]),
    RowVer: withTax.RowVer, ActorUserId: PM,
  });
  const [[sheet], [tax]] = await exec("usp_Financial_GetSheet", { FinancialId: fin.FinancialId, ActorUserId: PM });
  const line = await one("usp_FinancialLine_Create", {
    FinancialId: fin.FinancialId, Section: "other", Description: "Licences",
    FinancialTaxProfileId: tax.FinancialTaxProfileId, ActorUserId: PM,
  });
  await exec("usp_FinancialTransaction_Create", {
    FinancialLineId: line.FinancialLineId, TransactionDate: "2026-12-01", Amount: "100.00", ActorUserId: PM,
  });
  const burn = async () => {
    const h = await health(P12, PM);
    return `${Number(h.ActualSpent)} ${Number(h.BurnPct)}`;
  };
  ok((await burn()) === "110 11", "a budget with tax is burnt by invoices with tax");
  await taxed(sheet, 0);
  ok((await burn()) === "100 10", "a budget before tax is burnt by invoices before tax");

  // ---- quality checks of an Internal deliverable do not exist for an external member -----------
  const Q = await project(`${stamp}-quality`);
  await members(Q, [
    { role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" },
    { role: "Stakeholder", personName: "c", userId: CONTRIB, accessLevel: "Manager", isExternal: true },
  ]);
  const checked = async (name) => {
    const kd = await one("usp_KeyDeliverable_Create", { ProjectId: Q, KeyRequirement: name, ActorUserId: PM });
    await exec("usp_QualityRecord_Create", {
      ProjectId: Q, KeyDeliverableId: kd.KeyDeliverableId, QualityMethod: `${name} review`, ActorUserId: PM,
    });
    return kd.KeyDeliverableId;
  };
  await checked("open");
  const hiddenId = await checked("hidden");
  await query(`UPDATE app.KeyDeliverable SET VisibilityScope = 'Internal' WHERE KeyDeliverableId = ${hiddenId}`);
  const register = async (actor, extra = {}) =>
    (await exec("usp_QualityRecord_List", { ProjectId: Q, ActorUserId: actor, ...extra }))[0];
  const outside = await register(CONTRIB);
  ok(outside.length === 1 && outside[0].ProductName === "open" && Number(outside[0].TotalCount) === 1,
    "the register leaves out the hidden deliverable's check, and the count drops with it");
  ok((await register(CONTRIB, { Search: "hidden" })).length === 0, "nor can a search find it");
  ok((await register(CONTRIB, { KeyDeliverableId: hiddenId })).length === 0 &&
    (await register(CONTRIB, { KeyDeliverableId: 2147483000 })).length === 0,
    "asking for that deliverable answers as for one that does not exist");
  ok((await register(CONTRIB, { ProjectId: null, Search: "hidden" })).every((r) => r.ProjectId !== Q),
    "nor does the list across projects");
  const [rollUp] = await exec("usp_QualityRecord_ReviewOfProducts", { ProjectId: Q, ActorUserId: CONTRIB });
  ok(rollUp.length === 1 && rollUp[0].ProductName === "open", "the roll-up of products leaves it out");
  const [transfer] = await exec("usp_QualityRecord_ListForTransfer", { ProjectId: Q, ActorUserId: CONTRIB });
  ok(transfer.length === 1 && transfer[0].QualityMethod === "open review", "the export leaves it out");
  const [team] = await exec("usp_QualityRecord_ReviewOfProducts", { ProjectId: Q, ActorUserId: PM });
  const [teamTransfer] = await exec("usp_QualityRecord_ListForTransfer", { ProjectId: Q, ActorUserId: PM });
  ok((await register(PM)).length === 2 && team.length === 2 && teamTransfer.length === 2,
    "an internal member still sees both");
}, deleteProjects);
