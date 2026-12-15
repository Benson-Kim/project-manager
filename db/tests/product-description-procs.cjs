// Behaviour checks for the product register's procs (migration 147): that only a project Manager
// describes a product and every member may read the register, that a description names a live item
// of its own project's work breakdown and a stage of the same project, that a product has one live
// description, that owner and approver are a person or a typed name but never both, that a stale
// RowVer is a conflict, that an external member never sees or describes an Internal product, that
// the tiles count the whole register whatever page or filter is read, that the list's filters and
// work-package grouping hold, that every write is audited, and that merging two people moves
// their products with them.
//
// The static guardrail src/tests/proc-access-levels.test.ts pins what the proc TEXT says and the
// module's Vitest suites mock execProc, so neither executes the authorization. This file runs it.
//
// Runs against the seeded database in the CI db-apply job (E2E_SEED=1: users 1 admin, 3 e2e-pm,
// 4 e2e-contributor, 5 e2e-viewer) and locally: node db/tests/product-description-procs.cjs. Creates
// throwaway projects and people and leaves soft-deleted rows behind, so never point it at a real
// database.
// Env: DB_SERVER, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME (DB_NAME must be set; .env fills the rest).
const { exec, expectCode, ok, one, run } = require("./support/harness.cjs");
const { openAuditTrail } = require("./support/audit-trail.cjs");

const ADMIN = 1;
const PM = 3;
const CONTRIB = 4;
const VIEWER = 5;

async function project(name) {
  const row = await one("usp_Project_Create", {
    ProjectName: name, A1: 0, DA: 0, DAS: 0, DO: 0,
    PurchaseEquipment: 0, SimilarProject: 0, ActorUserId: PM,
  });
  const { RowVer } = await one("usp_Project_GetById", { ProjectId: row.ProjectId, ActorUserId: PM });
  await exec("usp_Project_SetGovernanceMode", {
    ProjectId: row.ProjectId, GovernanceMode: "PRINCE2", RowVer, ActorUserId: PM,
  });
  return row.ProjectId;
}
const members = (projectId, assignees) =>
  exec("usp_ProjectAssignee_Set", {
    ProjectId: projectId, AssigneesJson: JSON.stringify(assignees), ActorUserId: PM,
  });
const item = (projectId, name, extra = {}) =>
  one("usp_KeyDeliverable_Create", {
    ProjectId: projectId, KeyRequirement: name, StartDate: new Date("2027-03-01"),
    Deadline: new Date("2027-03-05"), ActorUserId: PM, ...extra,
  });
const stage = (projectId, name) =>
  one("usp_ProjectStage_Create", { ProjectId: projectId, Name: name, ActorUserId: PM });
const newPerson = (name) =>
  one("usp_Person_Create", {
    ActorUserId: ADMIN, DisplayName: name, Email: null, IsExternal: 0, RoleTitle: null,
    Department: null, DefaultWeeklyHours: 40, DefaultHourlyRate: null,
  });
const describe = (projectId, keyDeliverableId, actor = PM, extra = {}) =>
  one("usp_ProductDescription_Create", {
    ProjectId: projectId, KeyDeliverableId: keyDeliverableId,
    AcceptanceCriteria: "Signed off by the board", OwnerName: "Ada", ActorUserId: actor, ...extra,
  });
const change = (made, keyDeliverableId, actor = PM, extra = {}) =>
  one("usp_ProductDescription_Update", {
    ProductDescriptionId: made.ProductDescriptionId, RowVer: made.RowVer,
    KeyDeliverableId: keyDeliverableId, AcceptanceCriteria: "Signed off by the board",
    OwnerName: "Ada", ActorUserId: actor, ...extra,
  });
const remove = (made, actor = PM) =>
  exec("usp_ProductDescription_Delete", {
    ProductDescriptionId: made.ProductDescriptionId, RowVer: made.RowVer, ActorUserId: actor,
  });
async function list(projectId, actor = PM, extra = {}) {
  const [rows] = await exec("usp_ProductDescription_List", {
    ProjectId: projectId, ActorUserId: actor, Page: 1, PageSize: 100, ...extra,
  });
  return rows;
}
const summary = (projectId, actor = PM) =>
  one("usp_ProductDescription_Summary", { ProjectId: projectId, ActorUserId: actor });
async function forTransfer(projectId, actor = PM) {
  const [rows] = await exec("usp_ProductDescription_ListForTransfer", {
    ProjectId: projectId, ActorUserId: actor,
  });
  return rows;
}

run(async () => {
  const stamp = `products-${Date.now()}`;
  const trail = await openAuditTrail(exec, ADMIN);

  // P1 carries all three levels; P2 has only the PM; in P3 the contributor's user is an external Manager.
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

  // Work package 1 Design with 1.1 Plans and 1.2 Permits; work package 2 Survey on its own.
  const design = await item(P1, `${stamp} Design`);
  const plans = await item(P1, `${stamp} Plans`, { ParentKeyDeliverableId: design.KeyDeliverableId });
  const permits = await item(P1, `${stamp} Permits`, { ParentKeyDeliverableId: design.KeyDeliverableId });
  const survey = await item(P1, `${stamp} Survey`);
  const elsewhere = await item(P2, `${stamp} other project`);
  const delivery = await stage(P1, `${stamp} delivery`);
  const otherStage = await stage(P2, `${stamp} other stage`);

  // ---- only a Manager writes; every member reads ---------------------------------------------
  await expectCode(50003, "a Viewer cannot describe a product", () => describe(P1, plans.KeyDeliverableId, VIEWER));
  await expectCode(50003, "a Contributor cannot describe a product", () =>
    describe(P1, plans.KeyDeliverableId, CONTRIB));
  await expectCode(50003, "a non-member cannot describe a product", () => describe(P2, elsewhere.KeyDeliverableId, CONTRIB));
  const d1 = await describe(P1, plans.KeyDeliverableId, PM, {
    ProductType: "Specialist", StageId: delivery.StageId, QualityMethod: " Peer inspection ",
    TargetDate: "2027-03-04", ApproverName: "Project Board",
  });
  ok(d1.ProductDescriptionId > 0 && Number(d1.RowVer) > 0, "a Manager describes a product and gets its id and version");
  const viewed = await list(P1, VIEWER);
  ok(viewed.length === 1 && viewed[0].ProductName === `${stamp} Plans`, "a Viewer reads the register, named by the plan");
  ok(viewed[0].WorkPackageId === design.KeyDeliverableId, "a product is grouped under its top-level work package");
  ok(viewed[0].QualityMethod === "Peer inspection" && viewed[0].ApproverName === "Project Board",
    "typed text is stored trimmed");
  ok(viewed[0].StageName === `${stamp} delivery`, "the stage is read back by name");
  await expectCode(50003, "a non-member cannot read the register", () => list(P2, CONTRIB));
  await expectCode(50003, "a non-member cannot read the tiles", () => summary(P2, CONTRIB));
  await expectCode(50003, "a Contributor cannot change a description", () => change(d1, plans.KeyDeliverableId, CONTRIB));
  await expectCode(50003, "a Contributor cannot delete a description", () => remove(d1, CONTRIB));

  // ---- what a description accepts ------------------------------------------------------------
  await expectCode(50004, "a product of another project is refused", () => describe(P1, elsewhere.KeyDeliverableId));
  await expectCode(50004, "a stage of another project is refused", () =>
    describe(P1, permits.KeyDeliverableId, PM, { StageId: otherStage.StageId }));
  await expectCode(50004, "acceptance criteria are required", () =>
    describe(P1, permits.KeyDeliverableId, PM, { AcceptanceCriteria: "   " }));
  await expectCode(50004, "acceptance criteria over 4000 characters are refused", () =>
    describe(P1, permits.KeyDeliverableId, PM, { AcceptanceCriteria: "x".repeat(4001) }));
  await expectCode(50004, "an unknown product type is refused", () =>
    describe(P1, permits.KeyDeliverableId, PM, { ProductType: "Other" }));
  await expectCode(50004, "an unknown status is refused", () =>
    describe(P1, permits.KeyDeliverableId, PM, { Status: "Baselined" }));
  await expectCode(50004, "a quality method over 150 characters is refused", () =>
    describe(P1, permits.KeyDeliverableId, PM, { QualityMethod: "q".repeat(151) }));
  const owner = await newPerson(`${stamp} owner`);
  await expectCode(50004, "an owner is a person or a typed name, never both", () =>
    describe(P1, permits.KeyDeliverableId, PM, { OwnerPersonId: owner.PersonId, OwnerName: "Ada" }));
  await expectCode(50004, "a second live description of one product is refused", () =>
    describe(P1, plans.KeyDeliverableId));
  const injected = await describe(P1, survey.KeyDeliverableId, PM, {
    AcceptanceCriteria: "'; DROP TABLE app.ProductDescription; --", OwnerName: null,
    OwnerPersonId: owner.PersonId, ProductType: "Management", Status: "Approved",
  });
  const surveyRow = (await list(P1)).find((r) => r.ProductDescriptionId === injected.ProductDescriptionId);
  ok(surveyRow?.AcceptanceCriteria === "'; DROP TABLE app.ProductDescription; --",
    "criteria shaped like SQL are stored as typed");
  ok(surveyRow?.OwnerPersonId === owner.PersonId && surveyRow?.OwnerPersonName === `${stamp} owner`,
    "a directory owner is read back by name");
  ok(surveyRow?.WorkPackageId === survey.KeyDeliverableId, "a work package with nothing under it is its own product");

  // ---- concurrency ---------------------------------------------------------------------------
  const d1b = await change(d1, plans.KeyDeliverableId, PM, { Status: "In quality review", StageId: delivery.StageId });
  ok(Number(d1b.RowVer) > Number(d1.RowVer), "a change moves the version on");
  await expectCode(50002, "a change on a stale RowVer is a conflict", () =>
    change(d1, plans.KeyDeliverableId, PM, { Status: "Approved" }));
  await expectCode(50002, "a delete on a stale RowVer is a conflict", () => remove(d1));
  await expectCode(50004, "moving a description onto a product already described is refused", () =>
    change(d1b, survey.KeyDeliverableId));
  await expectCode(50001, "a description that does not exist is not found", () =>
    change({ ProductDescriptionId: 2147483000, RowVer: 1 }, plans.KeyDeliverableId));

  // ---- tiles and filters ---------------------------------------------------------------------
  await describe(P1, permits.KeyDeliverableId, PM, { ProductType: "Quality", Status: "Approved" });
  const tiles = await summary(P1, VIEWER);
  ok(tiles.Total === 3 && tiles.Approved === 2 && tiles.InQualityReview === 1,
    "the tiles count every description by status");
  ok(tiles.Specialist === 1 && tiles.Management === 1 && tiles.Quality === 1, "and by type");
  const page1 = await list(P1, PM, { PageSize: 1, SortBy: "ProductName", SortDir: "asc" });
  ok(page1.length === 1 && page1[0].TotalCount === 3, "a page carries the count of every matching row");
  ok((await summary(P1)).Total === 3, "the tiles do not follow the page");
  ok((await list(P1, PM, { Status: "Approved" })).length === 2, "the status filter holds");
  ok((await list(P1, PM, { ProductType: "Quality" })).length === 1, "the type filter holds");
  ok((await list(P1, PM, { StageId: delivery.StageId })).length === 1, "the stage filter holds");
  const inDesign = await list(P1, PM, { WorkPackageId: design.KeyDeliverableId });
  ok(inDesign.length === 2 && inDesign.every((r) => r.WorkPackageId === design.KeyDeliverableId),
    "the work-package filter keeps the products under it");
  ok((await list(P1, PM, { Search: `${stamp} Perm` })).length === 1, "the search reads the product's name");
  ok((await list(P1, PM, { Search: "%" })).length === 0, "a wildcard in the search is a plain character");
  const byTarget = await list(P1, PM, { SortBy: "TargetDate", SortDir: "desc" });
  ok(byTarget[0].ProductDescriptionId === d1.ProductDescriptionId, "a whitelisted sort is applied");
  ok((await list(P1, PM, { SortBy: "1; DROP TABLE x" })).length === 3, "an unknown sort falls back to the default");

  // ---- the transfer read keeps people local, and deleted rows for the planner ----------------
  const exported = await forTransfer(P1);
  const plansRow = exported.find((r) => r.ProductDescriptionId === d1.ProductDescriptionId);
  ok(plansRow && plansRow.DeliverableExportUid && plansRow.StageExportUid, "the transfer read names product and stage by key");

  // ---- an Internal product is not there for an external member -------------------------------
  const secret = await item(P3, `${stamp} internal`, { VisibilityScope: "Internal" });
  const open = await item(P3, `${stamp} shared`);
  await expectCode(50004, "an external Manager cannot describe an Internal product", () =>
    describe(P3, secret.KeyDeliverableId, CONTRIB));
  const hidden = await describe(P3, secret.KeyDeliverableId, PM);
  const shown = await describe(P3, open.KeyDeliverableId, CONTRIB);
  const external = await list(P3, CONTRIB);
  ok(external.length === 1 && external[0].ProductDescriptionId === shown.ProductDescriptionId,
    "an external member's register leaves the Internal product out");
  ok((await summary(P3, CONTRIB)).Total === 1 && (await summary(P3, PM)).Total === 2,
    "and so do their tiles, while the PM counts both");
  ok(!(await forTransfer(P3, CONTRIB)).some((r) => r.ProductDescriptionId === hidden.ProductDescriptionId),
    "and so does their transfer read");
  await expectCode(50001, "an external member cannot change an Internal product's description", () =>
    change(hidden, secret.KeyDeliverableId, CONTRIB));
  await expectCode(50001, "or delete it", () => remove(hidden, CONTRIB));

  // ---- delete ----------------------------------------------------------------------------------
  await remove(d1b);
  ok(!(await list(P1)).some((r) => r.ProductDescriptionId === d1.ProductDescriptionId), "a deleted description leaves the register");
  ok((await summary(P1)).Total === 2, "and the tiles");
  ok((await forTransfer(P1)).some((r) => r.ProductDescriptionId === d1.ProductDescriptionId && r.IsDeleted),
    "the transfer read keeps it, marked deleted, so an import cannot bring it back");
  const again = await describe(P1, plans.KeyDeliverableId);
  ok(again.ProductDescriptionId !== d1.ProductDescriptionId, "a product whose description was deleted can be described again");
  await expectCode(50001, "a deleted description is not found", () => remove(d1b));

  // ---- a deleted product takes its description out of the register --------------------------
  const { RowVer: permitsVer } = (await exec("usp_KeyDeliverable_GetById", {
    KeyDeliverableId: permits.KeyDeliverableId, ActorUserId: PM,
  }))[0][0];
  await exec("usp_KeyDeliverable_Delete", { KeyDeliverableId: permits.KeyDeliverableId, RowVer: permitsVer, ActorUserId: PM });
  ok(!(await list(P1)).some((r) => r.KeyDeliverableId === permits.KeyDeliverableId),
    "a description of a deleted product leaves the register");

  // ---- audit -----------------------------------------------------------------------------------
  const actions = (await trail.of("app.ProductDescription", d1.ProductDescriptionId)).map((r) => r.Action);
  ok(JSON.stringify(actions) === JSON.stringify(["Create", "Update", "Delete"]), `create, change and delete are audited (${actions})`);

  // ---- merging two people moves their products -----------------------------------------------
  const dupe = await newPerson(`${stamp} duplicate`);
  const kept = await newPerson(`${stamp} kept`);
  const p4 = await project(`${stamp}-p4`);
  const wp = await item(p4, `${stamp} merged work`);
  await describe(p4, wp.KeyDeliverableId, PM, { OwnerName: null, OwnerPersonId: dupe.PersonId, ApproverPersonId: dupe.PersonId });
  await exec("usp_Person_Merge", {
    ActorUserId: ADMIN, SourcePersonId: dupe.PersonId, TargetPersonId: kept.PersonId, RowVer: dupe.RowVer,
  });
  const [merged] = await list(p4);
  ok(merged.OwnerPersonId === kept.PersonId && merged.ApproverPersonId === kept.PersonId,
    "a merge moves the duplicate's products, as owner and approver, to the person kept");
});
