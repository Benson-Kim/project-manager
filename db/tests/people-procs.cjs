// Behaviour checks for the people directory and the work it indexes (ADR-0083, ADR-0090).
// One person may be named across many projects, and the risk is that one rule leaks into
// another: a day away is its person's, shared with the team only as "unavailable"; an external
// member never sees an Internal item, not even in the recycle bin; work never points at someone
// who has gone; and merging or offboarding a person moves their open work with them.
//
// Runs against the seeded database in the CI db-apply job (E2E_SEED=1: users 1 admin, 3 e2e-pm
// Manager on project 2, 4 e2e-contributor, 5 e2e-viewer) and locally: node db/tests/people-procs.cjs.
// Leaves rows behind, so never point it at a real database.
// Env: DB_SERVER, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME (DB_NAME must be set; .env fills the rest).
require("./support/test-env.cjs");
const sql = require("mssql");

const ADMIN = 1;
const PM = 3;
const CONTRIB = 4;
const VIEWER = 5;
let pool;
let failures = 0;
let passes = 0;

async function exec(proc, params) {
  const req = pool.request();
  for (const [k, v] of Object.entries(params)) req.input(k, v);
  return (await req.execute(proc)).recordsets;
}
async function one(proc, params) {
  const [[row]] = await exec(proc, params);
  return row;
}
function ok(cond, label) {
  if (cond) passes++;
  else {
    failures++;
    console.log("FAIL", label);
  }
}
async function expectCode(code, label, fn) {
  try {
    await fn();
    ok(false, `${label}: expected ${code}, got success`);
  } catch (e) {
    ok(e.number === code, `${label}: expected ${code}, got ${e.number} ${e.message}`);
  }
}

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
const people = async (actor, search = null) =>
  (await exec("usp_Person_List", { ActorUserId: actor, Search: search, IncludeInactive: 1 }))[0];
const person = (actor, personId) => one("usp_Person_GetById", { ActorUserId: actor, PersonId: personId });
const newPerson = (actor, name, extra = {}) =>
  one("usp_Person_Create", {
    ActorUserId: actor, DisplayName: name, Email: null, IsExternal: 0, RoleTitle: null,
    Department: null, DefaultWeeklyHours: 40, DefaultHourlyRate: null, ...extra,
  });
const stakeholder = (projectId, first, personId = null) =>
  one("usp_Stakeholder_Create", {
    ProjectId: projectId, FirstName: first, LastName: "Test", PersonId: personId, ActorUserId: PM,
  });
const deliverable = (projectId, name, stakeholderIds) =>
  one("usp_KeyDeliverable_Create", {
    ProjectId: projectId, KeyRequirement: name, StartDate: new Date("2027-03-01"),
    Deadline: new Date("2027-03-05"), AssigneeIds: JSON.stringify(stakeholderIds), ActorUserId: PM,
  });
const preview = async (personId) =>
  (await exec("usp_Person_PreviewOffboard", { ActorUserId: ADMIN, PersonId: personId }))[0];
const risk = (projectId, description, scope, extra = {}) =>
  one("usp_RiskIssue_Create", {
    ProjectId: projectId, Description: description, Category: "Risk", DateIdentified: null,
    Status: "Open", Priority: "High", Impact: null, Probability: null, MitigationPlan: null,
    Owner: null, DueDate: null, VisibilityScope: scope, ActorUserId: PM, ...extra,
  });
const away = (actor, dates, personId = null) =>
  exec("usp_NonWorkingDay_Create", {
    DayKind: "vacation", Icon: "beach-umbrella", Note: "Private reason", Dates: JSON.stringify(dates),
    ActorUserId: actor, PersonId: personId,
  });

(async () => {
  pool = await sql.connect({
    server: process.env.DB_SERVER || "localhost",
    port: Number(process.env.DB_PORT || 1433),
    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    options: { trustServerCertificate: true, encrypt: true },
  });
  const stamp = `people-${Date.now()}`;

  const directory = await people(ADMIN);
  const personOf = (userId) => directory.find((p) => p.UserId === userId);
  if (![ADMIN, PM, CONTRIB, VIEWER].every((id) => personOf(id))) {
    console.log("FAIL the e2e users have no people; run the db-apply job with E2E_SEED=1");
    process.exit(2);
  }
  const pmPerson = personOf(PM).PersonId;
  const contribPerson = personOf(CONTRIB).PersonId;
  const viewerPerson = personOf(VIEWER).PersonId;

  // P1 carries all three levels; in P2 the contributor is an external Manager.
  const P1 = await project(`${stamp}-p1`);
  const P2 = await project(`${stamp}-p2`);
  await members(P1, [
    { role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" },
    { role: "Team member", personName: "c", userId: CONTRIB, accessLevel: "Contributor" },
    { role: "Team member", personName: "v", userId: VIEWER, accessLevel: "Viewer" },
  ]);
  await members(P2, [
    { role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" },
    { role: "Stakeholder", personName: "c", userId: CONTRIB, accessLevel: "Manager", isExternal: true },
  ]);

  // ---- the directory -------------------------------------------------------------------------
  await expectCode(50003, "a viewer cannot add people", () => newPerson(VIEWER, `${stamp} v`));
  const byPm = await newPerson(PM, `${stamp} contractor`, {
    Email: `${stamp}@example.test`, DefaultHourlyRate: 90,
  });
  ok(byPm.PersonId > 0, "a project manager adds someone who never signs in");
  ok((await person(ADMIN, byPm.PersonId)).DefaultHourlyRate === null, "only an administrator sets a rate");
  await expectCode(50005, "two people never share an email address", () =>
    newPerson(ADMIN, `${stamp} twin`, { Email: `${stamp}@example.test` }),
  );
  const rated = await newPerson(ADMIN, `${stamp} rated`, { DefaultHourlyRate: 75 });
  ok(Number((await person(ADMIN, rated.PersonId)).DefaultHourlyRate) === 75, "an administrator sets a rate");
  ok((await person(PM, rated.PersonId)).DefaultHourlyRate === null, "and only administrators see it");
  const seenByExternal = await people(CONTRIB);
  ok(
    seenByExternal.every((p) => p.UserId === CONTRIB || p.Email === null),
    "an external member sees nobody's email but their own",
  );

  // ---- days away -----------------------------------------------------------------------------
  const base = 2600 + (Math.floor(Date.now() / 1000) % 2000);
  const now = new Date();
  const d = (n) =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + base + n))
      .toISOString()
      .slice(0, 10);

  const [pmDay] = await away(PM, [d(0)]);
  const [contribDay] = await away(CONTRIB, [d(0)]);
  ok(pmDay.length === 1 && contribDay.length === 1, "two people are away on the same date");
  ok(pmDay[0].PersonId === pmPerson, "a day marked for oneself is one's own person's");

  const [team] = await exec("usp_NonWorkingDay_ListTeamCapacity", {
    ActorUserId: VIEWER, ProjectId: P1, From: d(0), To: d(0),
  });
  const awayIds = team.filter((r) => r.Kind === "Unavailable").map((r) => r.PersonId);
  ok(awayIds.includes(pmPerson) && awayIds.includes(contribPerson), "the team sees both of them away");
  ok(
    team.every((r) => !("Note" in r) && !("Icon" in r) && !("DayKind" in r)),
    "the team never sees why, nor the note or the mark",
  );

  const [forViewer] = await away(PM, [d(1)], viewerPerson);
  ok(forViewer.length === 1 && forViewer[0].PersonId === viewerPerson, "a manager records leave for a team member");
  ok(
    (await exec("usp_NonWorkingDay_List", { ActorUserId: VIEWER, From: d(1), To: d(1) }))[0].length === 1,
    "and that member reads it as their own",
  );
  await expectCode(50003, "a viewer cannot record leave for someone else", () => away(VIEWER, [d(2)], contribPerson));
  await expectCode(50003, "nor can a contributor", () => away(CONTRIB, [d(2)], viewerPerson));
  await expectCode(50003, "a viewer cannot clear a teammate's day", () =>
    exec("usp_NonWorkingDay_Delete", {
      NonWorkingDayId: pmDay[0].NonWorkingDayId, RowVer: pmDay[0].RowVer, ActorUserId: VIEWER,
    }),
  );
  await exec("usp_NonWorkingDay_Delete", {
    NonWorkingDayId: forViewer[0].NonWorkingDayId, RowVer: forViewer[0].RowVer, ActorUserId: PM,
  });
  ok(
    (await exec("usp_NonWorkingDay_List", { ActorUserId: VIEWER, From: d(1), To: d(1) }))[0].length === 0,
    "their manager clears it again",
  );

  // ---- the recycle bin keeps Internal items from an external member ---------------------------
  const internal = await risk(P2, `${stamp} internal`, "Internal");
  const shared = await risk(P2, `${stamp} shared`, "Shared");
  for (const row of [internal, shared])
    await exec("usp_RiskIssue_Delete", { RiskIssueId: row.RiskIssueId, RowVer: row.RowVer, ActorUserId: PM });
  const bin = async (actor) =>
    (await exec("usp_RecycleBin_List", { ProjectId: P2, ActorUserId: actor, EntityName: "app.RiskIssue" }))[0]
      .map((r) => r.EntityId);
  const binExternal = await bin(CONTRIB);
  ok(!binExternal.includes(internal.RiskIssueId), "an external manager does not see the Internal item");
  ok(binExternal.includes(shared.RiskIssueId), "but sees the Shared one");
  ok((await bin(PM)).includes(internal.RiskIssueId), "an internal manager sees both");
  await expectCode(50001, "an external manager cannot restore the Internal item", () =>
    exec("usp_RecycleBin_Restore", {
      ProjectId: P2, EntityName: "app.RiskIssue", EntityId: internal.RiskIssueId, ActorUserId: CONTRIB,
    }),
  );

  // ---- assigned work, and a stakeholder who still holds it ------------------------------------
  const pmStake = await stakeholder(P1, `${stamp} pm`, pmPerson);
  ok(pmStake.PersonId === pmPerson, "a stakeholder row is a person's membership of the project");
  await expectCode(50005, "one live stakeholder row per person per project", () =>
    stakeholder(P1, `${stamp} pm again`, pmPerson),
  );
  const kd = await deliverable(P1, `${stamp} deliverable`, [pmStake.StakeholderId]);
  const mine = (await exec("usp_Assignment_ListForMe", { ActorUserId: PM, IncludeDone: 0 }))[0];
  ok(
    mine.some((r) => r.EntityName === "app.KeyDeliverable" && r.EntityId === kd.KeyDeliverableId),
    "work assigned through a stakeholder row shows in that person's list",
  );
  const theirs = (await exec("usp_Assignment_ListForMe", { ActorUserId: VIEWER, IncludeDone: 0 }))[0];
  ok(!theirs.some((r) => r.EntityId === kd.KeyDeliverableId && r.EntityName === "app.KeyDeliverable"), "and in nobody else's");

  const usage = (await exec("usp_Stakeholder_GetUsage", { ActorUserId: PM, StakeholderId: pmStake.StakeholderId }))[0];
  ok(
    usage.some((u) => u.EntityName === "app.KeyDeliverable" && u.UsageCount === 1),
    "the delete dialog learns what the stakeholder still holds",
  );
  await expectCode(50004, "a stakeholder with open work is not removed without a replacement", () =>
    exec("usp_Stakeholder_Delete", { StakeholderId: pmStake.StakeholderId, RowVer: pmStake.RowVer, ActorUserId: PM }),
  );
  const elsewhere = await stakeholder(P2, `${stamp} elsewhere`);
  await expectCode(50004, "the replacement must be a stakeholder of the same project", () =>
    exec("usp_Stakeholder_Delete", {
      StakeholderId: pmStake.StakeholderId, RowVer: pmStake.RowVer, ActorUserId: PM,
      ReassignToStakeholderId: elsewhere.StakeholderId,
    }),
  );

  // ---- a register that names a person directly ----------------------------------------------
  await expectCode(50004, "a record takes a person or a typed name, never both", () =>
    risk(P1, `${stamp} both`, "Shared", { OwnerPersonId: pmPerson, Owner: "Someone else" }),
  );
  await expectCode(50004, "the person must be in the directory", () =>
    risk(P1, `${stamp} nobody`, "Shared", { OwnerPersonId: 2147483000 }),
  );
  const owned = await risk(P1, `${stamp} owned`, "Shared", { OwnerPersonId: pmPerson });
  ok(owned.OwnerPersonId === pmPerson && owned.Owner === null, "the link is stored and the typed name left empty");
  ok(owned.OwnerPersonName === personOf(PM).DisplayName, "and the row reads back the person's name");
  ok(
    (await exec("usp_Assignment_ListForMe", { ActorUserId: PM, IncludeDone: 0 }))[0].some(
      (r) => r.EntityName === "app.RiskIssue" && r.EntityId === owned.RiskIssueId,
    ),
    "a risk owned by a person shows in their own list",
  );

  // ---- merge ---------------------------------------------------------------------------------
  const dupe = await newPerson(ADMIN, `${stamp} duplicate`);
  const kept = await newPerson(ADMIN, `${stamp} kept`);
  const dupeStake = await stakeholder(P1, `${stamp} dupe`, dupe.PersonId);
  await deliverable(P1, `${stamp} merged work`, [dupeStake.StakeholderId]);
  const merge = (actor, rowVer) =>
    exec("usp_Person_Merge", {
      ActorUserId: actor, SourcePersonId: dupe.PersonId, TargetPersonId: kept.PersonId, RowVer: rowVer,
    });
  await expectCode(50003, "only an administrator merges people", () => merge(PM, dupe.RowVer));
  await expectCode(50002, "a stale row version refuses the merge", () => merge(ADMIN, Number(dupe.RowVer) - 1));
  await merge(ADMIN, dupe.RowVer);
  await expectCode(50001, "the merged duplicate is gone", () => person(ADMIN, dupe.PersonId));
  ok(
    (await preview(kept.PersonId)).some((r) => r.ProjectId === P1 && r.EntityName === "app.KeyDeliverable"),
    "the duplicate's open work now belongs to the person kept",
  );

  // ---- offboard ------------------------------------------------------------------------------
  const successor = await newPerson(ADMIN, `${stamp} successor`);
  const current = await person(ADMIN, kept.PersonId);
  const offboard = (actor, personId, rowVer, plan) =>
    exec("usp_Person_Offboard", {
      ActorUserId: actor, PersonId: personId, Reassignments: JSON.stringify(plan), DeactivateUser: 0, RowVer: rowVer,
    });
  await expectCode(50003, "only an administrator offboards", () =>
    offboard(PM, kept.PersonId, current.RowVer, [{ projectId: P1, replacementPersonId: successor.PersonId }]),
  );
  await expectCode(50004, "nobody offboards themselves", () =>
    offboard(ADMIN, personOf(ADMIN).PersonId, personOf(ADMIN).RowVer, []),
  );
  await offboard(ADMIN, kept.PersonId, current.RowVer, [{ projectId: P1, replacementPersonId: successor.PersonId }]);
  ok((await preview(kept.PersonId)).length === 0, "an offboarded person holds no open work");
  ok(
    (await preview(successor.PersonId)).some((r) => r.ProjectId === P1 && r.EntityName === "app.KeyDeliverable"),
    "their work went to the replacement named for that project",
  );
  ok((await person(ADMIN, kept.PersonId)).IsActive === false, "and they are inactive");

  // ---- the stakeholder holding work hands it over --------------------------------------------
  const other = await stakeholder(P1, `${stamp} other`);
  await exec("usp_Stakeholder_Delete", {
    StakeholderId: pmStake.StakeholderId, RowVer: pmStake.RowVer, ActorUserId: PM,
    ReassignToStakeholderId: other.StakeholderId,
  });
  const moved = (await exec("usp_Stakeholder_GetUsage", { ActorUserId: PM, StakeholderId: other.StakeholderId }))[0];
  ok(moved.some((u) => u.EntityName === "app.KeyDeliverable"), "with a replacement the stakeholder is removed and the work moves");
  const after = (await exec("usp_Assignment_ListForMe", { ActorUserId: PM, IncludeDone: 0 }))[0];
  ok(!after.some((r) => r.EntityId === kd.KeyDeliverableId && r.EntityName === "app.KeyDeliverable"), "and leaves the old person's list");

  // ---- workload ------------------------------------------------------------------------------
  const [cells, split] = await exec("usp_Resource_WorkloadHeatmap", {
    ActorUserId: PM, From: d(0), To: d(13), ProjectId: P1,
  });
  ok(cells.length > 0 && cells.every((c) => ["under", "ok", "full", "over", "conflict"].includes(c.Band)), "every week has a band");
  ok(Array.isArray(split), "the per-project split comes back as its own set");
  const total = (personId) =>
    cells.filter((c) => c.PersonId === personId).reduce((sum, c) => sum + Number(c.CapacityHours), 0);
  const weekday = new Date(`${d(0)}T00:00:00Z`).getUTCDay();
  if (weekday >= 1 && weekday <= 5)
    ok(total(pmPerson) < total(viewerPerson), "a day away lowers that person's capacity");
  else ok(total(pmPerson) === total(viewerPerson), "a day away at the weekend costs no capacity");

  await exec("usp_NonWorkingDay_Delete", {
    NonWorkingDayId: pmDay[0].NonWorkingDayId, RowVer: pmDay[0].RowVer, ActorUserId: PM,
  }).catch(() => {});
  await exec("usp_NonWorkingDay_Delete", {
    NonWorkingDayId: contribDay[0].NonWorkingDayId, RowVer: contribDay[0].RowVer, ActorUserId: CONTRIB,
  }).catch(() => {});

  console.log(`${passes} passed, ${failures} failed`);
  await pool.close();
  process.exit(failures ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(2);
});
