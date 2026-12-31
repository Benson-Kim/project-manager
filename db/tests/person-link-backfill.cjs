// Behaviour checks for the upgrade step that links names saved before there were person links.
// It runs the migration itself, twice, over records holding plain text.
//
// Runs against the seeded database (E2E_SEED=1: users 1 admin, 3 e2e-pm, 4 e2e-contributor).
// Rewrites links across the whole database, so never point it at a real one:
// node db/tests/person-link-backfill.cjs.
const fs = require("node:fs");
const path = require("node:path");
const { exec, ok, one, query, run } = require("./support/harness.cjs");

const ADMIN = 1;
const PM = 3;
const CONTRIB = 4;
const stamp = `B${Date.now().toString(36)}`;

const migration = fs
  .readFileSync(path.join(__dirname, "..", "migrations", "161_person_link_backfill.sql"), "utf8")
  .split(/^GO\s*$/m)
  .filter((batch) => batch.trim() && !/^\s*(--.*\n)*\s*USE /m.test(batch));
const upgrade = async () => {
  for (const batch of migration) await query(batch);
};

const newPerson = (name, extra = {}) =>
  one("usp_Person_Create", {
    ActorUserId: ADMIN, DisplayName: name, Email: null, IsExternal: 0, RoleTitle: null,
    Department: null, DefaultWeeklyHours: 40, DefaultHourlyRate: null, ...extra,
  });
const person = (personId) => one("usp_Person_GetById", { ActorUserId: ADMIN, PersonId: personId });
const set = (personId, column, value) =>
  query(`UPDATE app.Person SET ${column} = ${value} WHERE PersonId = ${Number(personId)}`);

async function renamedByThemself(name) {
  const role = await one("usp_User_GetById", { UserId: CONTRIB, ActorUserId: ADMIN });
  const user = await one("usp_User_Create", {
    Username: `${stamp}-claim`, PasswordHash: "not-a-usable-hash", DisplayName: `${stamp} Before`,
    Email: null, RoleId: role.RoleId, MustChangePassword: 1, ActorUserId: ADMIN,
  });
  const [{ PersonId }] = await query(
    `SELECT PersonId FROM app.Person WHERE UserId = ${Number(user.UserId)} AND IsDeleted = 0`);
  const p = await person(PersonId);
  await one("usp_Person_Update", {
    ActorUserId: user.UserId, PersonId, DisplayName: name, Email: p.Email, IsExternal: p.IsExternal,
    RoleTitle: p.RoleTitle, Department: p.Department, DefaultWeeklyHours: p.DefaultWeeklyHours,
    DefaultHourlyRate: p.DefaultHourlyRate, RowVer: p.RowVer,
  });
  // As an old database holds it: renamed, and nothing marked.
  await set(PersonId, "NameUnverified", 0);
  return PersonId;
}

let project;
const removeProject = async () => {
  if (!project) return;
  const row = await one("usp_Project_GetById", { ProjectId: project, ActorUserId: ADMIN });
  await exec("usp_Project_Delete", { ProjectId: project, RowVer: row.RowVer, ActorUserId: ADMIN });
};

run(async () => {
  project = (
    await one("usp_Project_Create", {
      ProjectName: `${stamp} backfill`, A1: 0, DA: 0, DAS: 0, DO: 0, PurchaseEquipment: 0,
      SimilarProject: 0, ActorUserId: PM,
    })
  ).ProjectId;

  const known = await newPerson(`${stamp} Old Hand`);
  const twins = [
    await newPerson(`${stamp} Same Name`, { Email: `${stamp}a@example.test` }),
    await newPerson(`${stamp} Same Name`, { Email: `${stamp}b@example.test` }),
  ];
  const idle = await newPerson(`${stamp} Idle One`);
  await set(idle.PersonId, "IsActive", 0);
  const gone = await newPerson(`${stamp} Gone One`);
  await set(gone.PersonId, "IsDeleted", 1);
  const claimant = await renamedByThemself(`${stamp} Claimed Name`);

  const P = Number(project);
  const insert = async (text) => (await query(`${text}; SELECT SCOPE_IDENTITY() AS id;`))[0].id;
  const risk = (owner) =>
    insert(`INSERT INTO app.RiskIssue (ProjectId, [Description], Category, [Status], [Owner], RaisedBy, CreatedBy)
            VALUES (${P}, N'${stamp} risk', N'Risk', N'Open', N'${owner}', N'${owner}', ${PM})`);
  const spaced = `  ${stamp.toUpperCase()}   old  HAND `;
  const risks = {
    spaced: await risk(spaced),
    twins: await risk(`${stamp} Same Name`),
    idle: await risk(`${stamp} Idle One`),
    gone: await risk(`${stamp} Gone One`),
    claimed: await risk(`${stamp} Claimed Name`),
  };
  const lesson = await insert(`
    INSERT INTO app.Lesson (ProjectId, DateLogged, LoggedBy, EventText, Recommendations, ActionOwner, CreatedBy)
    VALUES (${P}, '2026-01-05', N'${stamp} Old Hand', N'e', N'r', N'${stamp} Old Hand', ${PM})`);
  const action = await insert(`
    INSERT INTO app.FollowOnAction (ProjectId, Title, AssignedOwner, [Status], CreatedBy)
    VALUES (${P}, N'${stamp} action', N'${stamp} Old Hand', N'Completed', ${PM})`);
  const parked = await insert(`
    INSERT INTO app.ParkingLotItem (ProjectId, ParkingLotItem, [Owner], CreatedBy)
    VALUES (${P}, N'${stamp} parked', N'${stamp} Old Hand', ${PM})`);
  const meeting = await one("usp_Meeting_Create", { ProjectId: P, Subject: `${stamp} old`, ActorUserId: PM });
  const agenda = await insert(`
    INSERT INTO app.MeetingAgendaItem (MeetingId, AgendaItem, CreatedBy)
    VALUES (${Number(meeting.MeetingId)}, N'topic', ${PM})`);
  const minuted = await insert(`
    INSERT INTO app.MeetingActionItem (AgendaItemId, [Action], AssigneeOther, CreatedBy)
    VALUES (${agenda}, N'act', N'${stamp} Old Hand', ${PM})`);
  const report = async (final) => {
    const made = await one("usp_GovernanceReport_CreateDraft", {
      ProjectId: P, ReportType: "PSR", Title: `${stamp} pack`, ReportDate: "2026-12-10",
      BodyJson: JSON.stringify({ reportType: "PSR" }), ActorUserId: PM,
    });
    await query(`
      INSERT INTO app.GovernanceReportApproval (ReportId, [Name], SortOrder)
      VALUES (${Number(made.ReportId)}, N'${stamp} old hand', 0)`);
    if (final)
      await query(`UPDATE app.GovernanceReport SET ReleaseState = N'Final' WHERE ReportId = ${Number(made.ReportId)}`);
    return made.ReportId;
  };
  const final = await report(true);

  const riskRow = async (id) =>
    (await query(`SELECT OwnerPersonId, [Owner], RaisedByPersonId, RaisedBy, UpdatedAtUtc, UpdatedBy
                  FROM app.RiskIssue WHERE RiskIssueId = ${id}`))[0];
  const work = () =>
    query(`SELECT EntityName, EntityId, PersonId, [Status] FROM app.Assignment
           WHERE ProjectId = ${P} AND IsDeleted = 0 ORDER BY EntityName, EntityId`);
  const entries = async () =>
    (await query("SELECT COUNT(*) AS n FROM audit.AuditLog WHERE Action = N'Link'"))[0].n;

  await upgrade();

  const linked = await riskRow(risks.spaced);
  ok(linked.OwnerPersonId === known.PersonId && linked.Owner === null,
    "case and spaces aside, the name is the person");
  ok(linked.RaisedByPersonId === known.PersonId && linked.RaisedBy === spaced, "a kept name stays as typed");
  ok(linked.UpdatedAtUtc === null && linked.UpdatedBy === null, "nobody is shown as having edited it");
  for (const key of ["twins", "idle", "gone", "claimed"]) {
    const row = await riskRow(risks[key]);
    ok(row.OwnerPersonId === null && row.Owner !== null, `${key}: the name stays text`);
  }
  const [marked] = await query(`SELECT NameUnverified FROM app.Person WHERE PersonId = ${Number(claimant)}`);
  ok(marked.NameUnverified === true, "someone who renamed themself is marked from the log");
  ok(twins.every((t) => t.PersonId > 0), "namesakes both remain");

  const [signed] = await query(
    `SELECT PersonId, [Name] FROM app.GovernanceReportApproval WHERE ReportId = ${Number(final)}`);
  ok(signed.PersonId === known.PersonId && signed.Name === `${stamp} old hand`,
    "a final report's printed name is unchanged");

  const rows = await work();
  const held = (entity, id) => rows.filter((r) => r.EntityName === `app.${entity}` && r.EntityId === id);
  for (const [entity, id, status] of [
    ["RiskIssue", risks.spaced, "Open"],
    ["Lesson", lesson, "Open"],
    ["FollowOnAction", action, "Done"],
    ["ParkingLotItem", parked, "Open"],
    ["MeetingActionItem", minuted, "Open"],
  ]) {
    const [row, ...rest] = held(entity, id);
    ok(row?.PersonId === known.PersonId && row.Status === status && rest.length === 0,
      `${entity} is their work, once`);
  }
  ok(held("RiskIssue", risks.twins).length === 0, "an unlinked name gives no work");

  const before = { work: JSON.stringify(rows), entries: await entries() };
  await upgrade();
  ok(JSON.stringify(await work()) === before.work && (await entries()) === before.entries,
    "a second run changes nothing");
}, removeProject);
