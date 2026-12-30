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
const sql = require("mssql");
const { exec, expectCode, ok, one, query, run } = require("./support/harness.cjs");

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

/** Projects made for the hours checks, deleted however the run ends so no later run counts them. */
const scratchProjects = [];
const scratchTodos = [];

async function removeScratchProjects() {
  for (const todo of scratchTodos)
    await exec("usp_TodoItem_Delete", { TodoItemId: todo.TodoItemId, RowVer: todo.RowVer, ActorUserId: CONTRIB });
  for (const projectId of scratchProjects) {
    const row = await one("usp_Project_GetById", { ProjectId: projectId, ActorUserId: ADMIN });
    await exec("usp_Project_Delete", { ProjectId: projectId, RowVer: row.RowVer, ActorUserId: ADMIN });
  }
}

async function hoursAcrossProjects(stamp, contribPerson, firstDay) {
  const day = (n) => new Date(Date.parse(`${firstDay}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
  const monday = (week) => day(week * 7 - ((new Date(`${firstDay}T00:00:00Z`).getUTCDay() + 6) % 7));
  const inWeek = (week, n) =>
    new Date(Date.parse(`${monday(week)}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

  const ids = [];
  for (let i = 1; i <= 4; i++) {
    ids.push(await project(`${stamp}-hours${i}`));
    scratchProjects.push(ids.at(-1));
  }
  const [W1, W2, W3, W4] = ids;
  const stakes = {};
  for (const projectId of ids)
    stakes[projectId] = (await stakeholder(projectId, `${stamp} h${projectId}`, contribPerson)).StakeholderId;

  const work = (projectId, week, hours, scope = "Shared") =>
    one("usp_KeyDeliverable_Create", {
      ProjectId: projectId, KeyRequirement: `${stamp} ${projectId} ${scope} w${week}`,
      StartDate: new Date(inWeek(week, 0)), Deadline: new Date(inWeek(week, 4)),
      AssigneeIds: JSON.stringify([stakes[projectId]]), PlannedHours: hours, VisibilityScope: scope,
      ActorUserId: PM,
    });
  await work(W1, 0, 8);
  await work(W1, 0, 3, "Internal");
  await work(W2, 0, 12);
  await work(W3, 0, 5);
  await work(W4, 0, null);
  await work(W2, 2, 6);

  const external = { role: "Team member", personName: "c", userId: CONTRIB, accessLevel: "Contributor", isExternal: true };
  const admin = { role: "Project manager", personName: "a", userId: ADMIN, accessLevel: "Manager" };
  const set = (projectId, assignees) =>
    exec("usp_ProjectAssignee_Set", { ProjectId: projectId, AssigneesJson: JSON.stringify(assignees), ActorUserId: ADMIN });
  await set(W1, [
    { role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" },
    { role: "Team member", personName: "v", userId: VIEWER, accessLevel: "Viewer" },
    external,
  ]);
  await set(W2, [admin, external]);
  await set(W3, [admin]);
  await set(W4, [admin]);

  for (const [projectId, spent] of [[W1, "2"], [W2, "3"], [W3, "4"]])
    await exec("usp_DailyActivity_Create", {
      ProjectId: projectId, Task: `${stamp} log`, ActivityDate: inWeek(0, 1), TimeSpent: spent,
      AssignedToPersonId: contribPerson, ActorUserId: ADMIN,
    });
  for (const week of [0, 1])
    scratchTodos.push(
      await one("usp_TodoItem_Create", {
        TodoItem: `${stamp} own ${week}`, DueDate: new Date(inWeek(week, 2)),
        AssigneePersonId: contribPerson, ActorUserId: CONTRIB,
      }),
    );

  const heat = async (actor, week, projectId = null) => {
    const [cells, splits] = await exec("usp_Resource_WorkloadHeatmap", {
      ActorUserId: actor, From: monday(week), To: inWeek(week, 6), ProjectId: projectId,
    });
    const mine = splits.filter((r) => r.PersonId === contribPerson);
    return {
      cell: cells.find((c) => c.PersonId === contribPerson),
      splits: mine,
      named: mine.filter((r) => r.ProjectId !== null),
      hidden: mine.filter((r) => r.ProjectId === null && r.ProjectCount > 0),
      noProject: mine.filter((r) => r.ProjectId === null && r.ProjectCount === 0),
    };
  };
  const hoursOf = (rows) => rows.map((r) => (r.DemandHours === null ? null : Number(r.DemandHours)));
  const byProject = (rows) => Object.fromEntries(rows.map((r) => [r.ProjectId, hoursOf([r])[0]]));
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const unnamed = (rows) => rows.every((r) => r.ProjectId === null && r.ProjectName === null);

  const all = await heat(ADMIN, 0);
  ok(Number(all.cell.DemandHours) === 28, `an administrator sees 28 h over every project, got ${all.cell.DemandHours}`);
  ok(same(byProject(all.named), { [W1]: 11, [W2]: 12, [W3]: 5, [W4]: null }), `and each project by name: ${JSON.stringify(byProject(all.named))}`);
  ok(all.named.every((r) => r.ProjectCount === 1 && r.ProjectName), "one project per named row, unestimated work included");
  ok(all.cell.UnestimatedCount === 5, `one row per assignment: 5 unestimated, got ${all.cell.UnestimatedCount}`);
  ok(all.hidden.length === 0 && all.noProject.length === 1, "own work outside projects is its own row, counting no project");

  for (const [label, actor, projectId] of [
    ["a manager of one project", PM, null],
    ["on that project's page", PM, W1],
    ["a viewer", VIEWER, null],
  ]) {
    const seen = await heat(actor, 0, projectId);
    ok(Number(seen.cell.DemandHours) === 28, `${label} sees the same 28 h, got ${seen.cell.DemandHours}`);
    ok(same(byProject(seen.named), { [W1]: 11 }), `${label} reads only their project by name: ${JSON.stringify(byProject(seen.named))}`);
    ok(seen.hidden.length === 1 && seen.hidden[0].ProjectCount === 3, `${label}: 3 other projects, got ${seen.hidden[0]?.ProjectCount}`);
    ok(same(hoursOf(seen.hidden), [17]), `${label}: 17 h there, got ${hoursOf(seen.hidden)}`);
    ok(seen.noProject.length === 1 && seen.noProject[0].ProjectCount === 0, `${label}: work with no project is not counted as one`);
    ok(unnamed([...seen.hidden, ...seen.noProject]), `${label}: no id or name leaves an unnamed row`);
  }

  const onlyOwn = await heat(PM, 1);
  ok(onlyOwn.splits.length === 1 && onlyOwn.noProject.length === 1 && onlyOwn.hidden.length === 0, "a week of project-less work counts no project");
  const onlyHidden = await heat(PM, 2);
  ok(
    onlyHidden.splits.length === 1 && onlyHidden.hidden[0]?.ProjectCount === 1 && same(hoursOf(onlyHidden.hidden), [6]),
    "a week of hidden work is one project and no other row",
  );

  const listed = async () =>
    [...new Set(
      (await exec("usp_Assignment_ListForMe", { ActorUserId: CONTRIB, IncludeDone: 0 }))[0]
        .filter((r) => r.DueDate && r.DueDate.toISOString().slice(0, 10) >= monday(0) && r.DueDate.toISOString().slice(0, 10) <= inWeek(0, 6))
        .map((r) => r.ProjectId),
    )].sort();
  const summed = (seen) => [...new Set(seen.splits.map((r) => r.ProjectId))].sort();

  const outsider = await heat(CONTRIB, 0);
  ok(Number(outsider.cell.DemandHours) === 20, `an external member's own total leaves out Internal work and other projects: 20 h, got ${outsider.cell.DemandHours}`);
  ok(same(byProject(outsider.named), { [W1]: 8, [W2]: 12 }), `only their own projects: ${JSON.stringify(byProject(outsider.named))}`);
  ok(outsider.hidden.length === 0, "and no count of projects they are not on");
  ok(outsider.cell.UnestimatedCount === 3, `3 unestimated, got ${outsider.cell.UnestimatedCount}`);
  ok(Number(outsider.cell.ActualHours) === 5, `logged hours of their own projects only: 5, got ${outsider.cell.ActualHours}`);
  ok(Number(all.cell.ActualHours) === 9, `an administrator sees all 9 logged, got ${all.cell.ActualHours}`);
  ok(same(summed(outsider), await listed()), "the projects summed are the ones their own work list shows");

  const deny = (...modules) =>
    exec("usp_ProjectPermission_Set", {
      ProjectId: W2, UserId: CONTRIB, ActorUserId: ADMIN,
      OverridesJson: JSON.stringify(modules.map((module) => ({ module, verb: "read", allowed: false }))),
    });
  await deny("key-deliverables");
  const noDeliverables = await heat(CONTRIB, 0);
  ok(Number(noDeliverables.cell.DemandHours) === 8, `hours they may not read are left out: 8 h, got ${noDeliverables.cell.DemandHours}`);
  ok(same(byProject(noDeliverables.named), { [W1]: 8, [W2]: null }), "their readable work there is still listed");
  await deny("key-deliverables", "daily-activities");
  const nothing = await heat(CONTRIB, 0);
  ok(same(byProject(nothing.named), { [W1]: 8 }), "with nothing readable the project is not listed");
  ok(Number(nothing.cell.ActualHours) === 2, `nor its logged hours: 2, got ${nothing.cell.ActualHours}`);
  ok(same(summed(nothing), await listed()), "still matching their own work list");

  // ---- hours typed on a to-do -----------------------------------------------------------------
  const fields = { TodoItem: `${stamp} timed`, DueDate: new Date(inWeek(3, 2)), AssigneePersonId: contribPerson, ActorUserId: CONTRIB };
  let todo = await one("usp_TodoItem_Create", { ...fields, EffortHours: 4 });
  scratchTodos.push(todo);
  const carried = async (label, expected) => {
    const rows = (await exec("usp_Assignment_ListForMe", { ActorUserId: CONTRIB, IncludeDone: 1 }))[0];
    const row = rows.find((r) => r.EntityName === "app.TodoItem" && r.EntityId === todo.TodoItemId);
    ok((row?.EffortHours === null ? null : Number(row?.EffortHours)) === expected, `${label}: the assignment holds ${expected}, got ${row?.EffortHours}`);
    const { cell } = await heat(ADMIN, 3);
    const open = row?.Status === "Done" ? 0 : (expected ?? 0);
    ok(Number(cell.DemandHours) === open, `${label}: the week totals ${open} h, got ${cell.DemandHours}`);
  };
  const change = async (label, extra, expected) => {
    todo = await one("usp_TodoItem_Update", {
      ...fields, TodoItemId: todo.TodoItemId, RowVer: todo.RowVer, ...extra,
    });
    scratchTodos[scratchTodos.length - 1] = todo;
    await carried(label, expected);
  };
  await carried("a new to-do with hours", 4);
  await change("changed hours", { EffortHours: 6.5 }, 6.5);
  todo = await one("usp_TodoItem_Schedule", {
    TodoItemId: todo.TodoItemId, ScheduledStart: new Date(`${inWeek(3, 1)}T09:00:00Z`),
    ScheduledEnd: new Date(`${inWeek(3, 1)}T10:00:00Z`), RowVer: todo.RowVer, ActorUserId: CONTRIB,
  });
  scratchTodos[scratchTodos.length - 1] = todo;
  await carried("placed on the calendar", 6.5);
  await change("cleared hours", {}, null);
  await change("hours again", { EffortHours: 2 }, 2);
  await change("completed", { EffortHours: 2, Status: "Completed" }, 2);
}

async function teamPicks(stamp, pmPerson, contribPerson, viewerPerson) {
  const projectId = await project(`${stamp}-picks`);
  scratchProjects.push(projectId);
  const leaver = await newPerson(ADMIN, `${stamp} Leaver`, { IsExternal: 1 });
  const loner = await newPerson(ADMIN, `${stamp} Elsewhere`);
  await members(projectId, [
    { role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" },
    { role: "Team member", personName: "c", userId: CONTRIB, accessLevel: "Contributor" },
    { role: "Team member", personName: "v", userId: VIEWER, accessLevel: "Viewer" },
    { role: "Team member", personName: `${stamp} Leaver`, personId: leaver.PersonId, accessLevel: "Viewer" },
  ]);
  const candidates = async (actor = CONTRIB) =>
    (await exec("usp_Stakeholder_ListTeamCandidates", { ProjectId: projectId, ActorUserId: actor }))[0];
  const ensure = (personId, actor = CONTRIB) =>
    one("usp_Stakeholder_EnsureForMember", { ProjectId: projectId, PersonId: personId, ActorUserId: actor });
  const rows = async () =>
    (await exec("usp_Stakeholder_List", { ProjectId: projectId, ActorUserId: PM, PageSize: 100 }))[0];
  const create = (first, last, email = null) =>
    one("usp_Stakeholder_Create", {
      ProjectId: projectId, FirstName: first, LastName: last, EmailAddress: email, ActorUserId: PM,
    });

  const offered = await candidates();
  ok(
    [pmPerson, contribPerson, viewerPerson, leaver.PersonId].every((id) => offered.some((r) => r.PersonId === id)),
    "every team member is offered",
  );
  ok(!offered.some((r) => r.PersonId === loner.PersonId), "nobody off the team is offered");
  ok(Object.keys(offered[0]).sort().join() === "DisplayName,PersonId", "a candidate carries a name and a person id only");

  await expectCode(50001, "a person off the team", () => ensure(loner.PersonId), "not on the project team");
  await expectCode(50001, "a person who does not exist", () => ensure(2147483000), "not on the project team");
  await expectCode(50003, "a viewer may not add by picking", () => ensure(viewerPerson, VIEWER));
  await expectCode(50003, "so a viewer is offered nobody", () => candidates(VIEWER));
  ok((await rows()).length === 0, "a refused pick adds nothing");

  const [first, second] = await Promise.all([ensure(viewerPerson), ensure(viewerPerson)]);
  ok(first.StakeholderId === second.StakeholderId, "two picks at once give one stakeholder");
  ok((await ensure(viewerPerson)).StakeholderId === first.StakeholderId, "picking again gives the same one");
  ok((await rows()).length === 1, "one row for the member");
  ok(!(await candidates()).some((r) => r.PersonId === viewerPerson), "a member who is a stakeholder is not offered");

  const teamName = offered.find((r) => r.PersonId === contribPerson).DisplayName;
  const cut = teamName.lastIndexOf(" ");
  const [given, family] = cut < 0 ? [teamName, null] : [teamName.slice(0, cut), teamName.slice(cut + 1)];
  await expectCode(50005, "a member's name with no email", () => create(` ${given.toUpperCase()} `, family), "ON_PROJECT_TEAM");
  await expectCode(50005, "a member who is already a stakeholder", () => create(first.FirstName, first.LastName), "ALREADY_STAKEHOLDER");
  const other = await create(given, family, `${stamp}@example.test`);
  ok(other.PersonId !== contribPerson, "the same name with an email is another person");
  ok((await create(`${stamp} Stranger`, null)).PersonId > 0, "any other name is added as before");
  ok((await stakeholder(projectId, `${stamp} named`, contribPerson)).PersonId === contribPerson, "naming the person still works");

  const leaving = await person(ADMIN, leaver.PersonId);
  await exec("usp_Person_Offboard", { ActorUserId: ADMIN, PersonId: leaver.PersonId, RowVer: leaving.RowVer });
  ok(!(await candidates()).some((r) => r.PersonId === leaver.PersonId), "someone offboarded is not offered");
  await expectCode(50001, "someone offboarded cannot be picked", () => ensure(leaver.PersonId));
}

run(async () => {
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
  // A stretch nobody has marked, so days an earlier run left behind cannot collide with these.
  let base, taken;
  do {
    base = 2600 + Math.floor(Math.random() * 6000);
    [{ taken }] = await query(
      `SELECT COUNT(*) AS taken FROM app.NonWorkingDay
       WHERE IsDeleted = 0 AND [Date] BETWEEN DATEADD(DAY, ${base}, CAST(SYSUTCDATETIME() AS DATE))
                                          AND DATEADD(DAY, ${base + 100}, CAST(SYSUTCDATETIME() AS DATE))`);
  } while (taken > 0);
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

  const [pmSecond] = await exec("usp_NonWorkingDay_Create", {
    DayKind: "training", Icon: "books", Note: null, Dates: JSON.stringify([d(0)]),
    ActorUserId: PM, PersonId: null,
  });
  ok(pmSecond.length === 1, "one person has a second entry on the same date");
  const [teamAgain] = await exec("usp_NonWorkingDay_ListTeamCapacity", {
    ActorUserId: VIEWER, ProjectId: P1, From: d(0), To: d(0),
  });
  ok(
    teamAgain.filter((r) => r.Kind === "Unavailable" && r.PersonId === pmPerson).length === 1,
    "the team sees a person with two entries on a date away once",
  );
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
  const retyped = await risk(P1, `${stamp} both`, "Shared", { OwnerPersonId: pmPerson, Owner: "Someone else" });
  ok(retyped.OwnerPersonId === null && retyped.Owner === "Someone else", "another name typed over a picked person wins");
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

  await hoursAcrossProjects(stamp, contribPerson, d(70));
  await teamPicks(stamp, pmPerson, contribPerson, viewerPerson);
  await pickedEmails(stamp);
  await parkingLotParticipants(stamp);
}, removeScratchProjects);

/** An address the directory hides from the actor is not copied into the register by picking. */
async function pickedEmails(stamp) {
  const projectId = await project(`${stamp}-emails`);
  scratchProjects.push(projectId);
  const address = `hidden ${Date.now()}@example.test`.replace(/ /g, "");
  const colleague = await newPerson(ADMIN, `${stamp} Colleague`, { Email: address });
  const other = await newPerson(ADMIN, `${stamp} Second`, { Email: `second.${address}` });
  await members(projectId, [
    { role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" },
    { role: "Team member", personName: "c", userId: CONTRIB, accessLevel: "Contributor", isExternal: true },
    { role: "Team member", personName: `${stamp} Colleague`, personId: colleague.PersonId, accessLevel: "Viewer" },
    { role: "Team member", personName: `${stamp} Second`, personId: other.PersonId, accessLevel: "Viewer" },
  ]);
  const pick = (personId, actor) =>
    one("usp_Stakeholder_EnsureForMember", { ProjectId: projectId, PersonId: personId, ActorUserId: actor });
  const stored = async (stakeholderId, actor) =>
    one("usp_Stakeholder_GetById", { StakeholderId: stakeholderId, ActorUserId: actor });

  const byExternal = await pick(colleague.PersonId, CONTRIB);
  const [register] = await exec("usp_Stakeholder_List", { ProjectId: projectId, ActorUserId: CONTRIB, PageSize: 100 });
  ok(!JSON.stringify(register).includes(address), "an external reader's pick puts no hidden address in the register");
  ok((await stored(byExternal.StakeholderId, CONTRIB)).EmailAddress === null, "nor in the stakeholder's detail");
  const [logged] = await exec("usp_Audit_List", { ActorUserId: ADMIN, Search: "app.Stakeholder", PageSize: 100 });
  const entry = logged.find((r) => String(r.EntityId) === String(byExternal.StakeholderId));
  const [[detail]] = await exec("usp_Audit_GetById", { AuditLogId: entry.AuditLogId, ActorUserId: ADMIN });
  ok(!String(detail.AfterJson).includes(address), "nor in the audit entry");
  const byManager = await pick(other.PersonId, PM);
  ok((await stored(byManager.StakeholderId, PM)).EmailAddress === `second.${address}`, "a reader who sees the address keeps it");

  const third = await newPerson(ADMIN, `${stamp} Third`, { Email: `third.${address}` });
  const add = (personId, email) =>
    one("usp_Stakeholder_Create", {
      ProjectId: projectId, FirstName: "Third", LastName: null, EmailAddress: email, PersonId: personId, ActorUserId: PM,
    });
  await expectCode(50005, "another person's address is refused", () => add(third.PersonId, address), "EMAIL_OF_ANOTHER_PERSON");
  ok((await add(third.PersonId, `third.${address}`)).PersonId === third.PersonId, "their own address is accepted");
}

/** The participant is a stakeholder of the same project; a stored one is left alone. */
async function parkingLotParticipants(stamp) {
  const [here, there] = [await project(`${stamp}-lot-a`), await project(`${stamp}-lot-b`)];
  scratchProjects.push(here, there);
  const mine = await stakeholder(here, `${stamp} lot mine`);
  const theirs = await stakeholder(there, `${stamp} lot theirs`);
  const create = (StakeholderId) =>
    one("usp_ParkingLotItem_Create", { ProjectId: here, ParkingLotItem: stamp, StakeholderId, ActorUserId: PM });
  const update = async (row, changes) =>
    one("usp_ParkingLotItem_Update", {
      ParkingLotItemId: row.ParkingLotItemId, ProjectId: here, ParkingLotItem: row.ParkingLotItem,
      StakeholderId: row.StakeholderId, RowVer: row.RowVer, ActorUserId: PM, ...changes,
    });
  await expectCode(50004, "another project's participant is refused", () => create(theirs.StakeholderId));
  const row = await create(mine.StakeholderId);
  await expectCode(50004, "and on edit", () => update(row, { StakeholderId: theirs.StakeholderId }));
  await new sql.Request()
    .input("s", theirs.StakeholderId)
    .input("i", row.ParkingLotItemId)
    .query("UPDATE app.ParkingLotItem SET StakeholderId = @s WHERE ParkingLotItemId = @i");
  const old = await one("usp_ParkingLotItem_GetById", { ParkingLotItemId: row.ParkingLotItemId, ActorUserId: PM });
  const edited = await update(old, { ParkingLotItem: `${stamp} edited` });
  ok(edited.StakeholderId === theirs.StakeholderId, "an old row stays editable with its stored participant");
}
