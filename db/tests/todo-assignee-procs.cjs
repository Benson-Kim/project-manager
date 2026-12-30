// Behaviour checks for the to-do rule as it applies to the assignee: the person linked to the
// reader's account opens the to-do at their project level (Contributor with no project), may not
// delete it or move it elsewhere, keeps a reminder of their own beside the shared one, and loses
// access the moment it is reassigned. A name alone grants nothing.
//
// Runs against the seeded database (E2E_SEED=1: users 1 admin, 3 e2e-pm, 4 e2e-contributor,
// 5 e2e-viewer): node db/tests/todo-assignee-procs.cjs. Leaves rows behind, so never point it at a
// real database.
// Env: DB_SERVER, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME (DB_NAME must be set; .env fills the rest).
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { exec, expectCode, ok, one, query, run } = require("./support/harness.cjs");

const ADMIN = 1;
const PM = 3;
const CONTRIB = 4;
const VIEWER = 5;

const stamp = `assignee ${Date.now()}`;
const today = new Date().toISOString().slice(0, 10);

run(async () => {
  const personOf = async (userId) =>
    (await query("SELECT PersonId, DisplayName FROM app.Person WHERE UserId = @u AND IsDeleted = 0", { u: userId }))[0];
  const contrib = await personOf(CONTRIB);
  const viewer = await personOf(VIEWER);

  // Created by the administrator, whom the active-project limit of repeated runs does not count.
  const project = async (name, members) => {
    const { ProjectId } = await one("usp_Project_Create", {
      ProjectName: `${stamp} ${name}`, A1: 0, DA: 0, DAS: 0, DO: 0,
      PurchaseEquipment: 0, SimilarProject: 0, ActorUserId: ADMIN,
    });
    await exec("usp_ProjectAssignee_Set", {
      ProjectId, ActorUserId: ADMIN,
      AssigneesJson: JSON.stringify([
        { role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" },
        ...members,
      ]),
    });
    return ProjectId;
  };
  const member = (userId, accessLevel, extra = {}) => ({
    role: "Team member", personName: `u${userId}`, userId, accessLevel, ...extra,
  });
  const P = await project("main", [member(CONTRIB, "Contributor"), member(VIEWER, "Viewer")]);
  const OTHER = await project("other", [member(CONTRIB, "Contributor")]);
  const APART = await project("apart", []);

  const create = (name, fields, actor = PM) =>
    one("usp_TodoItem_Create", { TodoItem: `${stamp} ${name}`, ActorUserId: actor, ...fields });
  const get = async (todo, actor) =>
    one("usp_TodoItem_GetById", { TodoItemId: todo.TodoItemId, ActorUserId: actor });
  const update = async (todo, actor, changes = {}) => {
    const row = await get(todo, PM);
    return one("usp_TodoItem_Update", {
      TodoItemId: row.TodoItemId, ProjectId: row.ProjectId, TodoItem: row.TodoItem,
      DueDate: row.DueDate, Assignee: row.Assignee, AssigneePersonId: row.AssigneePersonId,
      RowVer: row.RowVer, ActorUserId: actor, ...changes,
    });
  };
  const listed = async (todo, actor) =>
    (await exec("usp_TodoItem_List", { ActorUserId: actor, Search: todo.TodoItem, PageSize: 25 }))[0]
      .find((r) => r.TodoItemId === todo.TodoItemId);
  const found = async (todo, actor) =>
    (await exec("usp_Search_Global", { ActorUserId: actor, Search: todo.TodoItem, Kinds: "todo-item" }))[0]
      .some((r) => r.Id === todo.TodoItemId);
  const inMyWork = async (todo, actor) =>
    (await exec("usp_Assignment_ListForMe", { ActorUserId: actor }))[0]
      .some((r) => r.EntityName === "app.TodoItem" && r.EntityId === todo.TodoItemId);
  const remove = async (todo, actor) =>
    exec("usp_TodoItem_Delete", { TodoItemId: todo.TodoItemId, RowVer: (await get(todo, PM)).RowVer, ActorUserId: actor });

  // ---- in a project, at the assignee's own level ----------------------------------------------
  const mine = await create("contributor", { ProjectId: P, AssigneePersonId: contrib.PersonId, DueDate: today });
  ok((await get(mine, CONTRIB)).ActorAccess === "Contributor", "a Contributor assignee opens it as Contributor");
  ok((await listed(mine, CONTRIB))?.ActorAccess === "Contributor", "and it is in their list");
  ok(await found(mine, CONTRIB), "and search finds it");
  ok(await inMyWork(mine, CONTRIB), "and it is in their work");
  await update(mine, CONTRIB, { TodoItem: `${mine.TodoItem} edited` });
  ok((await get(mine, PM)).TodoItem.endsWith("edited"), "a Contributor assignee edits it");
  await expectCode(50003, "a Contributor assignee cannot delete it", () => remove(mine, CONTRIB));
  await expectCode(50003, "nor move it to another project", () => update(mine, CONTRIB, { ProjectId: OTHER }), "ASSIGNEE_MOVE");
  await expectCode(50003, "nor out of its project", () => update(mine, CONTRIB, { ProjectId: null }), "ASSIGNEE_MOVE");

  const watched = await create("viewer", { ProjectId: P, AssigneePersonId: viewer.PersonId });
  ok((await get(watched, VIEWER)).ActorAccess === "Viewer", "a Viewer assignee opens it read-only");
  await expectCode(50003, "a Viewer assignee cannot edit it", () => update(watched, VIEWER, { TodoItem: "x" }));

  const led = await create("manager", { ProjectId: P, AssigneePersonId: contrib.PersonId }, ADMIN);
  ok((await get(led, PM)).ActorAccess === "Manager", "the project's manager keeps Manager");

  const away = await create("not on the project", { ProjectId: APART, AssigneePersonId: contrib.PersonId });
  await expectCode(50003, "an assignee who is not on the project cannot open it", () => get(away, CONTRIB));
  ok(!(await listed(away, CONTRIB)) && !(await found(away, CONTRIB)), "nor list or find it");

  // ---- no project ------------------------------------------------------------------------------
  const loose = await create("loose", { AssigneePersonId: contrib.PersonId, DueDate: today });
  ok((await get(loose, CONTRIB)).ActorAccess === "Contributor", "with no project the assignee is a Contributor");
  ok((await get(loose, PM)).ActorAccess === "Manager", "and the creator keeps Manager");
  ok((await found(loose, CONTRIB)) && (await inMyWork(loose, CONTRIB)), "they find it and see it in their work");
  ok(!(await found(loose, VIEWER)), "nobody else finds it");
  await update(loose, CONTRIB, { TodoItem: `${loose.TodoItem} edited` });
  await expectCode(50003, "a project-less assignee cannot delete it", () => remove(loose, CONTRIB));
  await expectCode(50003, "nor move it into a project", () => update(loose, CONTRIB, { ProjectId: P }), "ASSIGNEE_MOVE");

  // ---- the creator's alert stays theirs --------------------------------------------------------
  const alarmed = await create("alert", { ProjectId: P, AssigneePersonId: contrib.PersonId, DueDate: today });
  const theirs = await one("usp_TodoAlert_Create", {
    TodoItemId: alarmed.TodoItemId, AlertDay: today, IsDismissed: 0, ActorUserId: PM,
  });
  const alerts = async (todo, actor) =>
    (await exec("usp_TodoAlert_List", { ActorUserId: actor, TodoItemId: todo.TodoItemId }))[0];
  const due = async (todo, actor) =>
    (await exec("usp_Todo_GetDueAlerts", { ActorUserId: actor }))[0].some((r) => r.TodoItemId === todo.TodoItemId);
  ok((await alerts(alarmed, PM)).length === 1, "the creator sees their alert");
  ok((await alerts(alarmed, CONTRIB)).length === 0, "the assignee does not");
  ok(!(await due(alarmed, CONTRIB)), "and is not reminded by it");
  ok((await listed(alarmed, CONTRIB))?.AlertDay == null, "and their list carries no alert day");
  await expectCode(50001, "the assignee cannot read it", () =>
    exec("usp_TodoAlert_GetById", { TodoAlertId: theirs.TodoAlertId, ActorUserId: CONTRIB }));
  await expectCode(50001, "nor dismiss it", () =>
    exec("usp_Todo_Dismiss", { TodoAlertId: theirs.TodoAlertId, RowVer: theirs.RowVer, ActorUserId: CONTRIB }));
  await expectCode(50001, "nor snooze it", () =>
    exec("usp_Todo_Snooze", {
      TodoAlertId: theirs.TodoAlertId, SnoozeMinutes: 5, RowVer: theirs.RowVer, ActorUserId: CONTRIB,
    }));

  const own = await create("own alert", { ProjectId: P, AssigneePersonId: contrib.PersonId, DueDate: today });
  await exec("usp_TodoAlert_Create", { TodoItemId: own.TodoItemId, AlertDay: today, IsDismissed: 0, ActorUserId: CONTRIB });
  ok((await alerts(own, CONTRIB)).length === 1 && (await due(own, CONTRIB)), "an assignee's own alert reaches them");
  ok(!(await due(own, PM)), "and not the creator");

  // ---- a denied section, an external member, a name without a link, a deleted person ------------
  await exec("usp_ProjectPermission_Set", {
    ProjectId: P, UserId: CONTRIB, ActorUserId: PM,
    OverridesJson: JSON.stringify([{ module: "todo-items", verb: "read", allowed: false }]),
  });
  await expectCode(50003, "a denied to-do section beats being the assignee", () => get(mine, CONTRIB));
  ok(!(await listed(mine, CONTRIB)) && !(await found(mine, CONTRIB)), "and hides it from list and search");
  await exec("usp_ProjectPermission_Set", { ProjectId: P, UserId: CONTRIB, OverridesJson: "[]", ActorUserId: PM });

  const E = await project("external", [member(CONTRIB, "Contributor", { isExternal: true })]);
  const outside = await create("external", { ProjectId: E, AssigneePersonId: contrib.PersonId });
  ok((await get(outside, CONTRIB)).ActorAccess === "Contributor", "an external assignee opens their own to-do");
  const notTheirs = await create("external other", { ProjectId: E });
  await expectCode(50003, "and no one else's", () => get(notTheirs, CONTRIB));

  const namesake = await one("usp_Person_Create", {
    ActorUserId: ADMIN, DisplayName: `${stamp} namesake`, Email: null, IsExternal: 0,
  });
  const named = await create("namesake", { ProjectId: P, AssigneePersonId: namesake.PersonId });
  const rule = async (todo, userId, setup = "") =>
    (await query(
      `BEGIN TRAN; ${setup}
       SELECT acc.AccessLevel FROM app.TodoItem AS t
       CROSS APPLY dbo.ufn_TodoItem_AccessLevel(N'User', @u, t.ProjectId, t.CreatedBy, t.AssigneePersonId) AS acc
       WHERE t.TodoItemId = @t;
       ROLLBACK;`,
      { t: todo.TodoItemId, u: userId },
    ))[0].AccessLevel;
  await query("UPDATE app.Person SET DisplayName = @n WHERE PersonId = @p", {
    p: namesake.PersonId, n: contrib.DisplayName,
  });
  ok((await rule(named, CONTRIB)) === null, "the same name with no link grants nothing");
  await query("UPDATE app.Person SET IsDeleted = 1 WHERE PersonId = @p", { p: namesake.PersonId });
  ok(
    (await rule(mine, CONTRIB, `UPDATE app.Person SET IsDeleted = 1 WHERE PersonId = ${contrib.PersonId};`)) === null,
    "a deleted person grants nothing",
  );

  // ---- a card and its to-do are one piece of work ------------------------------------------------
  const board = await one("usp_Board_Create", {
    Name: stamp, ProjectId: P, Description: null, ActorUserId: PM,
    ColumnsJson: JSON.stringify([{ name: "Open", category: "todo" }, { name: "Done", category: "done" }]),
  });
  const [, [column]] = await exec("usp_Board_GetBoard", { BoardId: board.BoardId, ActorUserId: PM });
  const pair = async (name, cardDay, todoDay) => {
    const title = `${stamp} ${name}`;
    const card = await one("usp_BoardCard_Create", {
      BoardId: board.BoardId, BoardColumnId: column.BoardColumnId, BoardSprintId: null, Title: title,
      Notes: null, AssigneeUserId: CONTRIB, DueDate: new Date(cardDay), StoryPoints: null, Color: null,
      ActorUserId: PM,
    });
    const built = await one("usp_Todo_BuildFromBoardCard", { BoardCardId: card.BoardCardId, ActorUserId: PM });
    await update(built, PM, {
      AssigneePersonId: contrib.PersonId, Assignee: null, EffortHours: 3,
      DueDate: todoDay ? new Date(todoDay) : null,
    });
    return title;
  };
  const work = async (title) =>
    (await exec("usp_Assignment_ListForMe", { ActorUserId: CONTRIB }))[0]
      .filter((r) => r.WorkTitle === title)
      .map((r) => `${r.EntityName} ${r.DueDate?.toISOString().slice(0, 10) ?? "-"}`)
      .join();
  // The person's demand spans every project, so each week is compared with what it held before.
  const load = async (from) => {
    const to = new Date(Date.parse(from) + 6 * 86400000).toISOString().slice(0, 10);
    const [grid] = await exec("usp_Resource_WorkloadHeatmap", { ActorUserId: PM, From: from, To: to, ProjectId: P });
    const rows = grid.filter((r) => r.PersonId === contrib.PersonId);
    const sum = (key) => rows.reduce((total, r) => total + Number(r[key]), 0);
    return [sum("DemandHours"), sum("UnestimatedCount")];
  };
  const weeks = ["2043-03-09", "2043-03-02", "2043-03-30", "2043-04-06"];
  const before = new Map();
  for (const from of weeks) before.set(from, await load(from));
  const added = async (from) => {
    const [hours, unestimated] = await load(from);
    return `${hours - before.get(from)[0]}h ${unestimated - before.get(from)[1]}u`;
  };

  const dated = await pair("dated", "2043-03-04", "2043-03-09");
  ok((await work(dated)) === "app.TodoItem 2043-03-09", "a dated to-do is listed once, on its own date");
  ok((await added("2043-03-09")) === "3h 0u", "it counts in its own week");
  ok((await added("2043-03-02")) === "0h 0u", "and its card does not reappear in the card's week");

  const undated = await pair("undated", "2043-04-05", null);
  ok((await work(undated)) === "app.TodoItem 2043-04-05", "an undated to-do takes the card's date");
  ok((await added("2043-03-30")) === "3h 0u", "it counts in the card's week");
  ok((await added("2043-04-06")) === "0h 0u", "and not in the next");

  await exec("usp_ProjectPermission_Set", {
    ProjectId: P, UserId: CONTRIB, ActorUserId: PM,
    OverridesJson: JSON.stringify([{ module: "boards", verb: "read", allowed: false }]),
  });
  ok((await work(undated)) === "app.TodoItem -", "a reader who may not read the card gets no date from it");
  await exec("usp_ProjectPermission_Set", {
    ProjectId: P, UserId: CONTRIB, ActorUserId: PM,
    OverridesJson: JSON.stringify([{ module: "todo-items", verb: "read", allowed: false }]),
  });
  ok((await work(dated)) === "app.BoardCard 2043-03-04", "a reader denied to-dos still sees the card");
  await exec("usp_ProjectPermission_Set", { ProjectId: P, UserId: CONTRIB, OverridesJson: "[]", ActorUserId: PM });

  // ---- one reminder each -------------------------------------------------------------------------
  const inDays = (n) => new Date(Date.parse(today) + n * 86400000).toISOString().slice(0, 10);
  const day = (value) => (value ? value.toISOString().slice(0, 10) : null);
  const remind = (todo, actor, AlertDay) =>
    one("usp_TodoAlert_Create", { TodoItemId: todo.TodoItemId, AlertDay, IsDismissed: 0, ActorUserId: actor });
  const liveRows = (todoItemId) =>
    query(
      `SELECT TodoAlertId, RecipientUserId, AlertDay, IsDismissed, CAST(RowVer AS BIGINT) AS RowVer
       FROM app.TodoAlert WHERE TodoItemId = @t AND IsDeleted = 0 ORDER BY TodoAlertId`,
      { t: todoItemId },
    );
  const dueIds = async (todo, actor) =>
    (await exec("usp_Todo_GetDueAlerts", { ActorUserId: actor }))[0]
      .filter((r) => r.TodoItemId === todo.TodoItemId).map((r) => r.TodoAlertId).join();
  const upcoming = async (todo, actor) =>
    (await exec("usp_Todo_GetUpcomingAlerts", { ActorUserId: actor }))[0]
      .filter((r) => r.TodoItemId === todo.TodoItemId).map((r) => r.TodoAlertId).join();
  const onCalendar = async (todo, actor) =>
    (await exec("usp_Todo_ListCalendar", { ActorUserId: actor, ProjectId: P, From: inDays(-10), To: inDays(10) }))[0]
      .filter((r) => r.TodoItemId === todo.TodoItemId).map((r) => day(r.AlertDay)).join();
  const seen = async (todo, actor) => (await alerts(todo, actor)).map((r) => r.TodoAlertId).join();

  const both = await create("both", { ProjectId: P, AssigneePersonId: contrib.PersonId, DueDate: inDays(0) });
  const shared = await remind(both, PM, inDays(-2));
  const personal = await remind(both, CONTRIB, inDays(-1));
  ok(personal.TodoAlertId !== shared.TodoAlertId, "an assignee sets their own beside the creator's");
  await expectCode(50005, "one each: not a second for the assignee", () => remind(both, CONTRIB, inDays(0)));
  await expectCode(50005, "nor a second shared one", () => remind(both, ADMIN, inDays(0)));
  for (const [actor, alert, when, who] of [
    [CONTRIB, personal, inDays(-1), "the assignee"],
    [PM, shared, inDays(-2), "the creator"],
  ]) {
    ok((await seen(both, actor)) === `${alert.TodoAlertId}`, `${who} is shown their own on the to-do`);
    ok((await dueIds(both, actor)) === `${alert.TodoAlertId}`, `${who} is reminded by it alone`);
    ok((await upcoming(both, actor)) === `${alert.TodoAlertId}`, `${who} sees it once under the bell`);
    ok(day((await listed(both, actor)).AlertDay) === when, `${who}'s list marks its day`);
    ok((await onCalendar(both, actor)) === when, `${who}'s calendar marks its day once`);
  }
  ok((await seen(both, ADMIN)) === `${shared.TodoAlertId}`, "another manager is shown the shared one, not the assignee's");
  await expectCode(50001, "who cannot read the assignee's", () =>
    exec("usp_TodoAlert_GetById", { TodoAlertId: personal.TodoAlertId, ActorUserId: PM }));
  await expectCode(50001, "nor delete it", () =>
    exec("usp_TodoAlert_Delete", { TodoAlertId: personal.TodoAlertId, RowVer: personal.RowVer, ActorUserId: PM }));
  await expectCode(50001, "nor snooze it", () =>
    exec("usp_Todo_Snooze", {
      TodoAlertId: personal.TodoAlertId, SnoozeMinutes: 5, RowVer: personal.RowVer, ActorUserId: PM,
    }));

  const device = async (userId) =>
    (await one("usp_AlertSubscription_Upsert", {
      Endpoint: `https://push.example.test/${Date.now()}-${userId}`, P256dh: "k", Auth: "a", ActorUserId: userId,
    })).AlertSubscriptionId;
  const phones = { [PM]: await device(PM), [CONTRIB]: await device(CONTRIB) };
  const pushed = async () =>
    (await exec("usp_TodoAlert_ListPushDeliveries", { BatchSize: 500, AfterTodoAlertId: shared.TodoAlertId - 1 }))[0]
      .filter((r) => Object.values(phones).includes(r.AlertSubscriptionId))
      .filter((r) => [shared.TodoAlertId, personal.TodoAlertId].includes(r.TodoAlertId))
      .map((r) => `${r.TodoAlertId}>${r.AlertSubscriptionId}`).sort().join();
  const toPm = `${shared.TodoAlertId}>${phones[PM]}`;
  ok((await pushed()) === [toPm, `${personal.TodoAlertId}>${phones[CONTRIB]}`].sort().join(),
    "each reminder is pushed to its own recipient");
  await exec("usp_AlertSubscription_RecordDelivery", {
    TodoAlertId: personal.TodoAlertId, AlertSubscriptionId: phones[CONTRIB], AlertDate: inDays(0), ActorUserId: CONTRIB,
  });
  ok((await pushed()) === toPm, "and recording one leaves the other to go");

  const snoozed = await one("usp_Todo_Snooze", {
    TodoAlertId: personal.TodoAlertId, SnoozeMinutes: 5, RowVer: personal.RowVer, ActorUserId: CONTRIB,
  });
  await exec("usp_Todo_Dismiss", { TodoAlertId: personal.TodoAlertId, RowVer: snoozed.RowVer, ActorUserId: CONTRIB });
  const [sharedRow, ownRow] = await liveRows(both.TodoItemId);
  ok(ownRow.IsDismissed && !sharedRow.IsDismissed && day(sharedRow.AlertDay) === inDays(-2),
    "an assignee's snooze and dismissal leave the shared one alone");

  // A card's new date moves the shared reminder only.
  const title = `${stamp} card reminders`;
  const card = await one("usp_BoardCard_Create", {
    BoardId: board.BoardId, BoardColumnId: column.BoardColumnId, BoardSprintId: null, Title: title,
    Notes: null, AssigneeUserId: CONTRIB, DueDate: new Date(inDays(1)), StoryPoints: null, Color: null,
    ActorUserId: PM,
  });
  const fromCard = await one("usp_Todo_BuildFromBoardCard", { BoardCardId: card.BoardCardId, ActorUserId: PM });
  await update(fromCard, PM, { AssigneePersonId: contrib.PersonId, Assignee: null });
  await remind(fromCard, CONTRIB, inDays(2));
  const [[current]] = await exec("usp_BoardCard_GetById", { BoardCardId: card.BoardCardId, ActorUserId: PM });
  await exec("usp_BoardCard_Update", {
    BoardCardId: card.BoardCardId, RowVer: Number(current.RowVer), Title: title, Notes: null,
    AssigneeUserId: CONTRIB, DueDate: new Date(inDays(5)), StoryPoints: null, Color: null, ActorUserId: PM,
  });
  ok((await liveRows(fromCard.TodoItemId)).map((r) => day(r.AlertDay)).join() === `${inDays(5)},${inDays(2)}`,
    "a card's new date moves the shared reminder and not the assignee's");

  // So does a checklist's.
  const [[stakeholder]] = await exec("usp_Stakeholder_EnsureForMember", {
    ProjectId: P, PersonId: contrib.PersonId, ActorUserId: PM,
  });
  const list = await one("usp_Checklist_Create", { ProjectId: P, Name: stamp, ActorUserId: PM });
  let item = await one("usp_ChecklistItem_Create", { ChecklistId: list.ChecklistId, Title: title, ActorUserId: PM });
  const details = async (due, assignee = null) => {
    const row = (await exec("usp_ChecklistItem_List", { ChecklistId: list.ChecklistId, ActorUserId: PM }))[0][0];
    return one("usp_ChecklistItem_SetDetails", {
      ChecklistItemId: row.ChecklistItemId, StartDate: null, DueDate: due, AssigneeStakeholderId: assignee,
      Priority: null, Notes: null, RowVer: row.RowVer, ActorUserId: PM,
    });
  };
  const schedule = async () =>
    (await exec("usp_ChecklistItem_AddToCalendar", {
      ChecklistItemIdsJson: JSON.stringify([item.ChecklistItemId]), ActorUserId: PM,
    }))[0][0];
  await details(inDays(1));
  item = await schedule();
  const todo = { TodoItemId: item.TodoItemId };
  await update(todo, PM, { AssigneePersonId: contrib.PersonId, Assignee: null });
  await remind(todo, CONTRIB, inDays(2));
  await details(inDays(3));
  const moved = await liveRows(todo.TodoItemId);
  ok(moved.map((r) => `${r.RecipientUserId} ${day(r.AlertDay)}`).join() === `${PM} ${inDays(3)},${CONTRIB} ${inDays(2)}`,
    "a checklist date change moves its own reminder and not the assignee's");
  await details(inDays(4), stakeholder.StakeholderId);
  const assigned = await liveRows(todo.TodoItemId);
  ok(assigned.length === 1 && assigned[0].RecipientUserId === CONTRIB && day(assigned[0].AlertDay) === inDays(2),
    "assigning it to them leaves their reminder as they set it, and no second one");
  await schedule();
  ok((await liveRows(todo.TodoItemId)).length === 1, "which is not doubled by adding to the calendar again");
  await details(inDays(4));
  await schedule();
  ok((await liveRows(todo.TodoItemId)).some((r) => r.RecipientUserId === PM),
    "a reminder they set themselves does not stand in for the checklist's");

  // Reassigned: the former assignee's reminder stops.
  const handed = await create("handed on", { ProjectId: P, AssigneePersonId: contrib.PersonId, DueDate: inDays(0) });
  const kept = await remind(handed, CONTRIB, inDays(-1));
  ok((await dueIds(handed, CONTRIB)) === `${kept.TodoAlertId}`, "the assignee's reminder fires");
  await update(handed, PM, { AssigneePersonId: viewer.PersonId, Assignee: null });
  ok(!(await dueIds(handed, CONTRIB)) && !(await upcoming(handed, CONTRIB)), "and stops once it is reassigned");
  const stillPushed = (await exec("usp_TodoAlert_ListPushDeliveries", {
    BatchSize: 500, AfterTodoAlertId: kept.TodoAlertId - 1,
  }))[0].some((r) => r.TodoAlertId === kept.TodoAlertId);
  ok(!stillPushed, "no push for it either");
  ok(!(await dueIds(handed, VIEWER)) && !(await seen(handed, VIEWER)) && !(await seen(handed, PM)),
    "and nobody inherits it");

  // ---- reassigned away --------------------------------------------------------------------------
  await update(loose, PM, { AssigneePersonId: viewer.PersonId, Assignee: viewer.DisplayName });
  await expectCode(50003, "access ends when it is reassigned", () => get(loose, CONTRIB));
  ok(!(await found(loose, CONTRIB)) && !(await inMyWork(loose, CONTRIB)), "search and work drop it at once");
  ok((await found(loose, VIEWER)) && (await get(loose, VIEWER)).ActorAccess === "Contributor", "the new assignee has it");

  await madeFromRecords();
  await governanceActions();
});

// A to-do made from a checklist item, card or activity belongs to the person that record is assigned
// to, follows them, and counts once with it.
async function madeFromRecords() {
  const personOf = async (userId) =>
    (await query(`SELECT PersonId, DisplayName FROM app.Person WHERE UserId = ${userId} AND IsDeleted = 0`))[0];
  const contrib = await personOf(CONTRIB);
  const viewer = await personOf(VIEWER);
  const { ProjectId: Q } = await one("usp_Project_Create", {
    ProjectName: `${stamp} made`, A1: 0, DA: 0, DAS: 0, DO: 0,
    PurchaseEquipment: 0, SimilarProject: 0, ActorUserId: ADMIN,
  });
  await exec("usp_ProjectAssignee_Set", {
    ProjectId: Q, ActorUserId: ADMIN,
    AssigneesJson: JSON.stringify([
      { role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" },
      { role: "Team member", personName: "c", userId: CONTRIB, accessLevel: "Contributor" },
      { role: "Team member", personName: "v", userId: VIEWER, accessLevel: "Contributor" },
    ]),
  });
  const stakeholderOf = async (person) =>
    (await one("usp_Stakeholder_EnsureForMember", { ProjectId: Q, PersonId: person.PersonId, ActorUserId: PM }));
  const mineAsHolder = await stakeholderOf(contrib);
  const otherAsHolder = await stakeholderOf(viewer);

  const load = async () => {
    const rows = (await exec("usp_Resource_WorkloadHeatmap", { ActorUserId: PM, From: today, To: today }))[0]
      .filter((r) => r.PersonId === contrib.PersonId);
    return [
      rows.reduce((n, r) => n + r.UnestimatedCount, 0),
      rows.reduce((n, r) => n + Number(r.ActualHours), 0),
    ];
  };
  const before = await load();
  const list = await one("usp_Checklist_Create", { ProjectId: Q, Name: stamp, ActorUserId: PM });
  const button = await one("usp_ChecklistColumn_Create", {
    ChecklistId: list.ChecklistId, Name: "Make", Kind: "action", ActionKind: "todo", ActorUserId: PM,
  });
  const created = await one("usp_ChecklistItem_Create", {
    ChecklistId: list.ChecklistId, Title: `${stamp} item`, ActorUserId: PM,
  });
  const itemRow = async () =>
    (await exec("usp_ChecklistItem_List", { ChecklistId: list.ChecklistId, ActorUserId: PM }))[0][0];
  const assignItem = async (holder) =>
    one("usp_ChecklistItem_SetDetails", {
      ChecklistItemId: created.ChecklistItemId, StartDate: null, DueDate: today,
      AssigneeStakeholderId: holder?.StakeholderId ?? null,
      Priority: null, Notes: null, RowVer: (await itemRow()).RowVer, ActorUserId: PM,
    });
  await assignItem(mineAsHolder);
  const scheduled = (await exec("usp_ChecklistItem_AddToCalendar", {
    ChecklistItemIdsJson: JSON.stringify([created.ChecklistItemId]), ActorUserId: PM,
  }))[0][0];
  const pressed = await one("usp_Todo_BuildFromChecklist", {
    ChecklistItemId: created.ChecklistItemId, ChecklistColumnId: button.ChecklistColumnId, ActorUserId: PM,
  });
  const pressedId = JSON.parse(pressed.Cells).find((c) => c.columnId === button.ChecklistColumnId).todoId;

  const [[cardBoard]] = await exec("usp_Board_Create", {
    ProjectId: Q, Name: stamp, Description: null, ActorUserId: PM,
    ColumnsJson: JSON.stringify([{ name: "To do", category: "todo", wipLimit: null }]),
  });
  const column = (await query(`SELECT BoardColumnId FROM app.BoardColumn WHERE BoardId = ${cardBoard.BoardId}`))[0];
  const card = await one("usp_BoardCard_Create", {
    BoardId: cardBoard.BoardId, BoardColumnId: column.BoardColumnId, BoardSprintId: null, Title: `${stamp} card`,
    Notes: null, AssigneeUserId: CONTRIB, DueDate: today, StoryPoints: null, Color: null, ActorUserId: PM,
  });
  const fromCard = await one("usp_Todo_BuildFromBoardCard", { BoardCardId: card.BoardCardId, ActorUserId: PM });
  const activity = await one("usp_DailyActivity_Create", {
    ProjectId: Q, Task: `${stamp} activity`, ActivityDate: today, TimeSpent: "2.50",
    AssignedToPersonId: contrib.PersonId, ActorUserId: PM,
  });
  const undated = await one("usp_DailyActivity_Create", { ProjectId: Q, Task: `${stamp} undated`, ActorUserId: PM });
  const dated = await one("usp_DailyActivity_Create", { ProjectId: Q, Task: `${stamp} dated`, RequestDate: today, ActorUserId: PM });
  const [offered] = await exec("usp_DailyActivity_ListOptions", { ProjectId: Q, ActorUserId: PM });
  const labelOf = (row) => offered.find((o) => o.DailyActivityId === row.DailyActivityId)?.Label;
  ok(labelOf(undated) === `${stamp} undated`, `an activity with no date is offered by its task (got ${labelOf(undated)})`);
  ok(labelOf(dated) === `${stamp} dated (${today})`, `a dated one carries its date (got ${labelOf(dated)})`);
  ok(offered.every((o) => o.Label), "and no label is ever empty");

  // A card with no title borrows its requirement's text, which its assignee may not be allowed to read.
  const need = await one("usp_Requirement_Create", { ProjectId: Q, RequirementType: "BR", Requirement: `${stamp} hidden`, ActorUserId: PM });
  const untitled = await one("usp_BoardCard_Create", {
    BoardId: cardBoard.BoardId, BoardColumnId: column.BoardColumnId, BoardSprintId: null, Title: `${stamp} x`,
    Notes: null, AssigneeUserId: VIEWER, DueDate: today, StoryPoints: null, Color: null, ActorUserId: PM,
  });
  await query(`UPDATE app.BoardCard SET Title = N'', RequirementId = ${need.RequirementId}
               WHERE BoardCardId = ${untitled.BoardCardId}`);
  const denyViewer = (overrides) => exec("usp_ProjectPermission_Set", {
    ProjectId: Q, UserId: VIEWER, ActorUserId: PM, OverridesJson: JSON.stringify(overrides),
  });
  await denyViewer([{ module: "requirements", verb: "read", allowed: false }]);
  const borrowed = await one("usp_Todo_BuildFromBoardCard", { BoardCardId: untitled.BoardCardId, ActorUserId: PM });
  await denyViewer([]);
  ok((await one("usp_TodoItem_GetById", { TodoItemId: borrowed.TodoItemId, ActorUserId: PM })).TodoItem
    === "(untitled card)", "a title the assignee may not see is not borrowed for their to-do");
  const fromActivity = await one("usp_Todo_BuildFromDailyActivity", {
    DailyActivityId: activity.DailyActivityId, ActorUserId: PM,
  });

  const todos = {
    checklist: scheduled.TodoItemId, button: pressedId,
    card: fromCard.TodoItemId, activity: fromActivity.TodoItemId,
  };
  const stored = async (id) =>
    (await query(`SELECT AssigneePersonId, Assignee, UpdatedAtUtc, UpdatedBy FROM app.TodoItem WHERE TodoItemId = ${id}`))[0];
  const holds = async (id, person) => {
    const row = await stored(id);
    return row.AssigneePersonId === (person?.PersonId ?? null) && row.Assignee === (person?.DisplayName ?? null);
  };
  const opens = (id, actor) => one("usp_TodoItem_GetById", { TodoItemId: id, ActorUserId: actor });
  for (const [kind, id] of Object.entries(todos)) {
    ok(await holds(id, contrib), `${kind}: the to-do belongs to the record's person`);
    ok((await opens(id, CONTRIB))?.TodoItemId === id, `${kind}: who opens it`);
    await expectCode(50003, `${kind}: another contributor does not`, () => opens(id, VIEWER));
  }

  const dueNow = (await exec("usp_Todo_GetDueAlerts", { ActorUserId: CONTRIB }))[0];
  ok(dueNow.some((r) => r.TodoItemId === todos.checklist), "the checklist reminder is due for the assignee");
  const pushed = await query(
    `SELECT TodoAlertId FROM app.TodoAlert WHERE TodoItemId = ${todos.checklist} AND RecipientUserId = ${CONTRIB} AND IsDeleted = 0`);
  ok(pushed.length === 1 && (await exec("usp_TodoAlert_ListPushDeliveries", {
    BatchSize: 500, AfterTodoAlertId: pushed[0].TodoAlertId - 1,
  }))[0].some((r) => r.TodoAlertId === pushed[0].TodoAlertId), "and is listed for push");

  const work = async () =>
    (await exec("usp_Assignment_ListForMe", { ActorUserId: CONTRIB }))[0].filter((r) => r.ProjectId === Q);
  const kinds = async () => (await work()).map((r) => r.EntityName.replace("app.", "")).sort().join();
  ok((await kinds()) === "TodoItem,TodoItem,TodoItem,TodoItem", `each record counts once in their work, got ${await kinds()}`);
  const added = (await load()).map((n, i) => n - before[i]).join(" ");
  // The second checklist to-do has no date, so it falls in no week.
  ok(added === "3 2.5", `and on the workload, with the logged hours, got ${added}`);

  const deny = (module) => exec("usp_ProjectPermission_Set", {
    ProjectId: Q, UserId: CONTRIB, ActorUserId: PM,
    OverridesJson: JSON.stringify(module ? [{ module, verb: "read", allowed: false }] : []),
  });
  await deny("todo-items");
  ok((await kinds()) === "BoardCard,ChecklistItem,DailyActivity", `without to-dos the records stay, got ${await kinds()}`);
  for (const [module, kind] of [["boards", "BoardCard"], ["checklists", "ChecklistItem"], ["daily-activities", "DailyActivity"]]) {
    await deny(module);
    ok(!(await kinds()).includes(kind) && (await kinds()).split(",").filter((k) => k === "TodoItem").length === 4,
      `without ${module} the to-dos stay, got ${await kinds()}`);
  }
  await deny(null);

  const assignCard = async (userId) => {
    const row = (await query(`SELECT CONVERT(BIGINT, RowVer) AS RowVer FROM app.BoardCard WHERE BoardCardId = ${card.BoardCardId}`))[0];
    await exec("usp_BoardCard_Update", {
      BoardCardId: card.BoardCardId, RowVer: row.RowVer, Title: `${stamp} card`, Notes: null,
      AssigneeUserId: userId, DueDate: today, StoryPoints: null, Color: null, ActorUserId: PM,
    });
  };
  const assignActivity = async (person) => {
    const row = (await query(`SELECT CONVERT(BIGINT, RowVer) AS RowVer FROM app.DailyActivity WHERE DailyActivityId = ${activity.DailyActivityId}`))[0];
    await exec("usp_DailyActivity_Update", {
      DailyActivityId: activity.DailyActivityId, ProjectId: Q, Task: `${stamp} activity`, ActivityDate: today,
      TimeSpent: "2.50", AssignedToPersonId: person?.PersonId ?? null, RowVer: row.RowVer, ActorUserId: PM,
    });
  };
  const assignAll = async (holder, userId, person) => {
    await assignItem(holder);
    await assignCard(userId);
    await assignActivity(person);
  };
  const all = async (person) => (await Promise.all(Object.values(todos).map((id) => holds(id, person)))).every(Boolean);

  await assignAll(otherAsHolder, VIEWER, viewer);
  ok(await all(viewer), "reassigning the record moves its to-dos");
  ok((await kinds()) === "" && (await opens(todos.button, VIEWER))?.TodoItemId === todos.button, "access moves with it");
  await assignAll(null, null, null);
  ok(await all(null), "clearing the record clears them");
  await assignAll(mineAsHolder, CONTRIB, contrib);
  ok(await all(contrib), "and assigning it again fills them");

  const give = async (id) => {
    const row = await opens(id, PM);
    await exec("usp_TodoItem_Update", {
      TodoItemId: id, ProjectId: row.ProjectId, TodoItem: row.TodoItem, DueDate: row.DueDate,
      DailyActivityId: row.DailyActivityId, Assignee: null, AssigneePersonId: (await personOf(PM)).PersonId, RowVer: row.RowVer, ActorUserId: PM,
    });
  };
  for (const id of Object.values(todos)) await give(id);
  await assignAll(otherAsHolder, VIEWER, viewer);
  ok(await all(await personOf(PM)), "a to-do given to somebody else stays with them");
  await assignAll(mineAsHolder, CONTRIB, contrib);

  // Rows saved before to-dos took their record's person.
  const ids = Object.values(todos).join();
  await query(`UPDATE app.TodoItem SET AssigneePersonId = NULL, Assignee = NULL, UpdatedAtUtc = NULL, UpdatedBy = NULL
               WHERE TodoItemId IN (${ids});
               UPDATE app.Assignment SET IsDeleted = 1 WHERE EntityName = N'app.TodoItem' AND EntityId IN (${ids})`);
  const backfill = readFileSync(join(__dirname, "../migrations/163_todo_assignee_from_source.sql"), "utf8")
    .replace(/^USE .*$/m, "").split(/^GO\s*$/m).filter((batch) => batch.trim());
  for (let run = 0; run < 2; run++) for (const batch of backfill) await query(batch);
  ok(await all(contrib), `the backfill gives them their record's person, got ${JSON.stringify(await Promise.all(Object.entries(todos).map(async ([kind, id]) => [kind, (await stored(id)).AssigneePersonId])))} want ${contrib.PersonId}`);
  ok((await stored(todos.card)).UpdatedAtUtc === null && (await stored(todos.card)).UpdatedBy === null,
    "without touching who changed them last");
  const indexed = await query(
    `SELECT EntityId FROM app.Assignment WHERE EntityName = N'app.TodoItem' AND EntityId IN (${ids}) AND IsDeleted = 0`);
  ok(indexed.length === 4, `and indexes each once, got ${indexed.length}`);
}

// A lesson's action and a follow-on action are their owner's work, under the governance read permission.
async function governanceActions() {
  const { PersonId } = (await query(`SELECT PersonId FROM app.Person WHERE UserId = ${CONTRIB} AND IsDeleted = 0`))[0];
  const { ProjectId } = await one("usp_Project_Create", {
    ProjectName: `${stamp} governance`, A1: 0, DA: 0, DAS: 0, DO: 0,
    PurchaseEquipment: 0, SimilarProject: 0, ActorUserId: ADMIN,
  });
  await exec("usp_ProjectAssignee_Set", {
    ProjectId, ActorUserId: ADMIN,
    AssigneesJson: JSON.stringify([
      { role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" },
      { role: "Team member", personName: "c", userId: CONTRIB, accessLevel: "Contributor", isExternal: true },
    ]),
  });
  await exec("usp_Lesson_Create", {
    ProjectId, DateLogged: today, LoggedBy: "pm", EventText: stamp, Recommendations: `${stamp} lesson`,
    ActionOwnerPersonId: PersonId, ActorUserId: PM,
  });
  await exec("usp_FollowOnAction_Create", {
    ProjectId, Title: `${stamp} follow-on`, OwnerPersonId: PersonId, ActorUserId: PM,
  });
  const listed = async () =>
    (await exec("usp_Assignment_ListForMe", { ActorUserId: CONTRIB }))[0]
      .filter((r) => r.ProjectId === ProjectId).map((r) => r.EntityName).sort().join();
  const read = (allowed) => exec("usp_ProjectPermission_Set", {
    ProjectId, UserId: CONTRIB, ActorUserId: PM,
    OverridesJson: JSON.stringify([{ module: "governance", verb: "read", allowed }]),
  });
  await read(true);
  ok((await listed()) === "app.FollowOnAction,app.Lesson", `the owner sees both actions in their work, got ${await listed()}`);
  await read(false);
  ok((await listed()) === "", `an external member without governance read sees neither, got ${await listed()}`);
}
