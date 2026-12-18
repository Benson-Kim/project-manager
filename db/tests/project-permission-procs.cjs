// Behaviour checks for the team's permissions window (ADR-0024, ADR-0099), dbo.usp_ProjectPermission_Set:
// that an access level and the overrides are saved together or not at all, that the level reaches every
// title the person holds in the project and nobody else's, that a call without a level touches no title,
// that a level nobody knows, a person not on the team, an actor below Manager and a Manager's own
// permissions are refused, that the person can then do exactly what was saved, and which audit rows are
// written.
//
// Runs against the seeded database in the CI db-apply job (E2E_SEED=1: users 1 admin, 3 e2e-pm,
// 4 e2e-contributor, 5 e2e-viewer) and locally: node db/tests/project-permission-procs.cjs. Creates a
// throwaway project, so never point it at a real database.
// Env: DB_SERVER, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME (DB_NAME must be set; .env fills the rest).
const { exec, expectCode, ok, one, run } = require("./support/harness.cjs");
const { openAuditTrail } = require("./support/audit-trail.cjs");

const ADMIN = 1;
const PM = 3;
const CONTRIB = 4;
const VIEWER = 5;
const HIDE_FINANCIALS = { module: "financials", verb: "read", allowed: false };
const ADD_KEYWORDS = { module: "keywords", verb: "create", allowed: true };

run(async () => {
  const trail = await openAuditTrail(exec, ADMIN);
  const { ProjectId: P } = await one("usp_Project_Create", {
    ProjectName: `permissions-${Date.now()}`, A1: 0, DA: 0, DAS: 0, DO: 0,
    PurchaseEquipment: 0, SimilarProject: 0, ActorUserId: PM,
  });
  await exec("usp_ProjectAssignee_Set", {
    ProjectId: P, ActorUserId: PM,
    AssigneesJson: JSON.stringify([
      { role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" },
      { role: "Team member", personName: "c", userId: CONTRIB, accessLevel: "Contributor" },
      { role: "Business analyst", personName: "c", userId: CONTRIB, accessLevel: "Viewer" },
    ]),
  });

  const save = (overrides, extra = {}) =>
    exec("usp_ProjectPermission_Set", {
      ProjectId: P, UserId: CONTRIB, OverridesJson: JSON.stringify(overrides), ActorUserId: PM, ...extra,
    });
  const levels = async (userId = CONTRIB) => {
    const [rows] = await exec("usp_ProjectAssignee_List", { ProjectId: P, ActorUserId: PM });
    return rows.filter((r) => r.UserId === userId).map((r) => r.AccessLevel).sort().join(",");
  };
  const overrides = async () => {
    const [rows] = await exec("usp_ProjectPermission_List", { ProjectId: P, ActorUserId: PM });
    return rows.filter((r) => r.UserId === CONTRIB)
      .map((r) => `${r.Module}:${r.Verb}=${r.Allowed ? 1 : 0}`).sort().join(",");
  };
  const teamRows = () => trail.of("app.ProjectAssignee", P, { withJson: true });
  const permissionRows = () => trail.of("app.ProjectPermissionOverride", `${P}:${CONTRIB}`);
  const teamBefore = (await teamRows()).length;

  // ---- without a level, as before -------------------------------------------------------------
  const [returned] = await save([ADD_KEYWORDS]);
  ok(returned.length === 1 && returned[0].Module === "keywords", "the overrides come back as saved");
  ok((await levels()) === "Contributor,Viewer", "no title is touched when no level is given");
  ok((await permissionRows()).length === 1, "the permissions change is audited");
  ok((await teamRows()).length === teamBefore, "and the team's audit has nothing to say");

  // ---- a level and its overrides together -----------------------------------------------------
  await save([HIDE_FINANCIALS], { AccessLevel: "Manager" });
  ok((await levels()) === "Manager,Manager", "the level reaches every title the person holds");
  ok((await overrides()) === "financials:read=0", "with the overrides of the same save");
  ok((await levels(PM)) === "Manager", "nobody else's level moves");
  const team = await teamRows();
  ok(team.length === teamBefore + 1, "a changed level is audited as a change to the team");
  const audited = (json) => JSON.parse(json).filter((r) => r.UserId === CONTRIB).map((r) => r.AccessLevel).sort().join(",");
  ok(audited(team.at(-1).BeforeJson) === "Contributor,Viewer" && audited(team.at(-1).AfterJson) === "Manager,Manager",
    "with the levels before and after");
  ok((await permissionRows()).length === 2, "beside the permissions row");
  await save([HIDE_FINANCIALS], { AccessLevel: "Manager" });
  ok((await teamRows()).length === teamBefore + 1, "a level they already have changes and audits no title");

  // ---- the person can do what was saved -------------------------------------------------------
  const readFinancials = () => exec("usp_Financial_List", { ProjectId: P, ActorUserId: CONTRIB });
  const addKeyword = () =>
    exec("usp_Keyword_Create", { ProjectId: P, Keyword: `k${Date.now()}`, ActorUserId: CONTRIB });
  await expectCode(50003, "a hidden section cannot be read", readFinancials);
  await addKeyword();
  ok(true, "a Manager adds a keyword");
  await save([], { AccessLevel: "Viewer" });
  await readFinancials();
  ok(true, "a cleared denial opens the section again");
  await expectCode(50003, "a Viewer cannot add a keyword", addKeyword);
  await save([ADD_KEYWORDS], { AccessLevel: "Viewer" });
  await addKeyword();
  ok(true, "unless it is allowed for them");

  // ---- a refusal saves neither ----------------------------------------------------------------
  const refused = async (code, label, overridesSent, extra, text) => {
    const before = [await levels(), await overrides(), (await teamRows()).length, (await permissionRows()).length].join("|");
    await expectCode(code, label, () => save(overridesSent, extra), text);
    const after = [await levels(), await overrides(), (await teamRows()).length, (await permissionRows()).length].join("|");
    ok(before === after, `${label}: nothing is saved`);
  };
  await refused(50004, "an unknown level", [HIDE_FINANCIALS], { AccessLevel: "Owner" }, "valid access level");
  await refused(50004, "an unknown section with a good level", [{ module: "projects", verb: "update", allowed: true }],
    { AccessLevel: "Manager" });
  await refused(50004, "a write allowed beside a denied View",
    [HIDE_FINANCIALS, { module: "financials", verb: "create", allowed: true }], { AccessLevel: "Manager" });
  await refused(50003, "someone raising their own level as a Viewer", [], { AccessLevel: "Manager", ActorUserId: CONTRIB });
  await refused(50003, "an actor who is not on the team", [], { AccessLevel: "Manager", ActorUserId: VIEWER });
  await refused(50004, "someone who is not on the team", [], { AccessLevel: "Manager", UserId: VIEWER }, "team members");
  await refused(50004, "a Manager changing their own", [], { AccessLevel: "Viewer", UserId: PM }, "your own");
  ok((await levels(PM)) === "Manager", "a Manager keeps their own level");

  await exec("usp_ProjectPermission_Set", {
    ProjectId: P, UserId: PM, OverridesJson: "[]", AccessLevel: "Contributor", ActorUserId: ADMIN,
  });
  ok(true, "an Admin may change a Manager's level");
});
