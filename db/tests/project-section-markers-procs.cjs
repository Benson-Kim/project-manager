// Behaviour checks for the project menu markers, dbo.usp_Project_SectionMarkers: what counts as
// content per reader, that a change stamp moves only when somebody else changes something the reader
// may see, that ordinary reads and the reader's own saves leave it alone, and who is refused.
//
// Runs against the seeded database in the CI db-apply job (E2E_SEED=1: users 1 admin, 3 e2e-pm,
// 4 e2e-contributor, 5 e2e-viewer) and locally: node db/tests/project-section-markers-procs.cjs.
// Creates throwaway projects, so never point it at a real database.
// Env: DB_SERVER, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME (DB_NAME must be set; .env fills the rest).
const { exec, expectCode, ok, one, run } = require("./support/harness.cjs");

const PM = 3;
const CONTRIB = 4;
const VIEWER = 5;
const INTERNAL_SECTIONS = [
  "deliverables", "meetings", "notes", "risks-issues",
  "governance/quality",
];

const sql = (stmt) => exec("sys.sp_executesql", { stmt });
const project = async (name, team) => {
  const { ProjectId } = await one("usp_Project_Create", {
    ProjectName: `${name}-${Date.now()}`, A1: 0, DA: 0, DAS: 0, DO: 0,
    PurchaseEquipment: 0, SimilarProject: 0, ActorUserId: PM,
  });
  await exec("usp_ProjectAssignee_Set", {
    ProjectId, ActorUserId: PM,
    AssigneesJson: JSON.stringify([
      { role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" },
      ...team,
    ]),
  });
  return ProjectId;
};
const markers = async (projectId, userId) => {
  const [rows] = await exec("usp_Project_SectionMarkers", { ProjectId: projectId, ActorUserId: userId });
  return new Map(rows.map((r) => [r.SectionKey, { has: Boolean(r.HasContent), stamp: Number(r.Stamp) }]));
};
const fingerprint = (map) => JSON.stringify([...map].sort(([a], [b]) => a.localeCompare(b)));

run(async () => {
  const P = await project("markers", [
    { role: "Team member", personName: "c", userId: CONTRIB, accessLevel: "Contributor" },
    { role: "Team member", personName: "v", userId: VIEWER, accessLevel: "Viewer" },
  ]);

  // ---- an empty project -----------------------------------------------------------------------
  const empty = await markers(P, PM);
  ok(empty.size === 33, `every marked section has a row (got ${empty.size})`);
  ok(empty.get(".").has, "the overview always has content");
  ok([...empty].every(([key, value]) => key === "." || !value.has), "everything else starts empty");

  // ---- own save against a colleague's ---------------------------------------------------------
  await exec("usp_Requirement_Create", { ProjectId: P, RequirementType: "BR", Requirement: "one", ActorUserId: PM });
  const mine = await markers(P, PM);
  const theirs = await markers(P, CONTRIB);
  ok(mine.get("requirements").has && mine.get("requirements").stamp === 0,
    "a person's own save is content but moves no stamp for them");
  ok(theirs.get("requirements").stamp > 0, "and moves the stamp for a colleague");

  // ---- reading changes nothing ----------------------------------------------------------------
  await exec("usp_KeyDeliverable_Create", { ProjectId: P, KeyRequirement: "work", ActorUserId: PM });
  await exec("usp_Meeting_Create", { ProjectId: P, ActorUserId: PM });
  await exec("usp_Note_Create", { ProjectId: P, Title: "note", ActorUserId: PM });
  await exec("usp_RiskIssue_Create", { ProjectId: P, ActorUserId: PM });
  const before = fingerprint(await markers(P, CONTRIB));
  for (const proc of ["usp_Requirement_List", "usp_KeyDeliverable_List", "usp_Note_List",
    "usp_RiskIssue_List", "usp_TodoItem_List", "usp_Project_GetById"]) {
    await exec(proc, { ProjectId: P, ActorUserId: CONTRIB });
  }
  ok(fingerprint(await markers(P, CONTRIB)) === before, "opening pages and reading them moves no stamp");

  // ---- a write with no user behind it ---------------------------------------------------------
  await sql(`UPDATE app.KeyDeliverable SET SortOrder = SortOrder + 1 WHERE ProjectId = ${P}`);
  ok(fingerprint(await markers(P, CONTRIB)) === before, "renumbering rows moves no stamp");

  // ---- a to-do made while working from a meeting ----------------------------------------------
  const own = await markers(P, CONTRIB);
  const meeting = await one("usp_Meeting_Create", { ProjectId: P, ActorUserId: CONTRIB });
  await exec("usp_MeetingActionItem_Create", {
    MeetingId: meeting.MeetingId, Action: "follow up", ActorUserId: CONTRIB,
  });
  await exec("usp_TodoItem_Create", { ProjectId: P, TodoItem: "follow up", ActorUserId: CONTRIB });
  const maker = await markers(P, CONTRIB);
  ok(maker.get("todos").has && maker.get("todos").stamp === own.get("todos").stamp,
    "the maker's to-do page does not turn");
  ok(maker.get("meetings").stamp === own.get("meetings").stamp, "nor does the meeting page they saved on");

  // ---- the to-do rule -------------------------------------------------------------------------
  ok((await markers(P, PM)).get("todos").stamp > 0, "a Manager counts a colleague's to-do");
  ok(!(await markers(P, VIEWER)).get("todos").has, "another member does not");

  // ---- deleted rows ---------------------------------------------------------------------------
  await sql(`UPDATE app.Requirement SET IsDeleted = 1, UpdatedAtUtc = SYSUTCDATETIME() WHERE ProjectId = ${P}`);
  ok(!(await markers(P, CONTRIB)).get("requirements").has, "a deleted row is not content");

  // ---- a section the reader may not read ------------------------------------------------------
  await exec("usp_ProjectPermission_Set", {
    ProjectId: P, UserId: VIEWER, ActorUserId: PM,
    OverridesJson: JSON.stringify([{ module: "keywords", verb: "read", allowed: false }]),
  });
  ok(!(await markers(P, VIEWER)).has("keywords"), "a denied section has no row at all");

  // ---- Internal records do not exist for an external member -----------------------------------
  const E = await project("markers-external", [
    { role: "Stakeholder", personName: "c", userId: CONTRIB, accessLevel: "Manager", isExternal: true },
  ]);
  const kd = await one("usp_KeyDeliverable_Create", { ProjectId: E, KeyRequirement: "hidden", ActorUserId: PM });
  await exec("usp_Meeting_Create", { ProjectId: E, ActorUserId: PM });
  await exec("usp_Note_Create", { ProjectId: E, Title: "note", ActorUserId: PM });
  await exec("usp_RiskIssue_Create", { ProjectId: E, ActorUserId: PM });
  await exec("usp_RequirementCanvas_Create", { ProjectId: E, Name: "board", ActorUserId: PM });
  await sql(`UPDATE app.RequirementCanvas SET KeyDeliverableId = ${kd.KeyDeliverableId} WHERE ProjectId = ${E}`);
  await exec("usp_QualityRecord_Create", {
    ProjectId: E, KeyDeliverableId: kd.KeyDeliverableId, QualityMethod: "review", ActorUserId: PM,
  });
  const shared = await markers(E, CONTRIB);
  ok(INTERNAL_SECTIONS.every((key) => shared.get(key).has), "Shared records count for an external member");

  for (const table of ["KeyDeliverable", "Meeting", "Note", "RiskIssue"]) {
    await sql(`UPDATE app.${table} SET VisibilityScope = 'Internal' WHERE ProjectId = ${E}`);
  }
  const hidden = await markers(E, CONTRIB);
  for (const key of INTERNAL_SECTIONS) {
    ok(!hidden.get(key).has && hidden.get(key).stamp === 0, `${key}: nothing shows for an external member`);
  }
  ok(hidden.get("deliverables/canvas").has, "every canvas still counts, as the canvas list shows them all");
  for (const table of ["KeyDeliverable", "Meeting", "Note", "RiskIssue"]) {
    await sql(`UPDATE app.${table} SET UpdatedAtUtc = SYSUTCDATETIME(), UpdatedBy = ${PM} WHERE ProjectId = ${E}`);
  }
  ok(fingerprint(await markers(E, CONTRIB)) === fingerprint(hidden), "and a change to them moves no stamp");
  ok((await markers(E, PM)).get("meetings").has, "while the team still counts them");

  // ---- who is refused -------------------------------------------------------------------------
  await expectCode(50003, "a non-member is refused", () => markers(E, VIEWER));
  await expectCode(50003, "a missing project answers like one they cannot open", () =>
    markers(2147483000, VIEWER));
});
