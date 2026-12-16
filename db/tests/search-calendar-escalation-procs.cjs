// Behaviour checks for the search index, the project calendar and its feed links, escalations and
// attachments on more records (ADR-0091). The risk in each is a leak: a search, a calendar feed or
// an alert showing someone a record they may not open; and a double count: an evaluation that
// raises the same alert twice, or an upload that slips past the attachment quota.
//
// Runs against the seeded database in the CI db-apply job (E2E_SEED=1: users 1 admin, 3 e2e-pm,
// 4 e2e-contributor, 5 e2e-viewer) and locally: node db/tests/search-calendar-escalation-procs.cjs.
// Leaves rows behind, so never point it at a real database.
// Env: DB_SERVER, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME (DB_NAME must be set; .env fills the rest).
const { exec, expectCode, ok, one, run } = require("./support/harness.cjs");
const crypto = require("node:crypto");

const ADMIN = 1;
const PM = 3;
const CONTRIB = 4;
const VIEWER = 5;

const d = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const hashOf = () => crypto.createHash("sha256").update(crypto.randomBytes(32)).digest();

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
const search = async (actor, text, kinds = null) =>
  (await exec("usp_Search_Global", { ActorUserId: actor, Search: text, Kinds: kinds, TopPerKind: 25 }))[0];

run(async () => {
  const stamp = `p5-${Date.now().toString(36)}`;

  // P1: Manager, Contributor and Viewer. P2: the contributor is an external Viewer.
  const P1 = await project(`${stamp}-p1`);
  const P2 = await project(`${stamp}-p2`);
  await members(P1, [
    { role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" },
    { role: "Team member", personName: "c", userId: CONTRIB, accessLevel: "Contributor" },
    { role: "Team member", personName: "v", userId: VIEWER, accessLevel: "Viewer" },
  ]);
  await members(P2, [
    { role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" },
    { role: "Stakeholder", personName: "c", userId: CONTRIB, accessLevel: "Viewer", isExternal: true },
  ]);

  // ---- search index ---------------------------------------------------------------------------
  const word = `${stamp}zq`;
  const risk = await one("usp_RiskIssue_Create", {
    ProjectId: P1, Description: `<p>Flood <b>${word}</b> &amp; damage</p>`, DueDate: d(-5),
    ActorUserId: PM,
  });
  let hits = await search(VIEWER, word, "risk-issue");
  ok(hits.some((h) => h.Kind === "risk-issue" && h.Id === risk.RiskIssueId), "a risk is found by its text");
  ok(hits.every((h) => !/[<>]/.test(h.Title)), "and its title carries no markup");
  ok((await search(ADMIN, `${word}`, "decision")).length === 0, "a kind filter narrows the kinds");

  const internal = await one("usp_KeyDeliverable_Create", {
    ProjectId: P2, KeyRequirement: `${word} internal item`, VisibilityScope: "Internal", ActorUserId: PM,
  });
  ok((await search(PM, word)).some((h) => h.Id === internal.KeyDeliverableId), "a manager finds an Internal item");
  ok(!(await search(CONTRIB, word)).some((h) => h.Id === internal.KeyDeliverableId), "an external member never does");

  const ownTodo = await one("usp_TodoItem_Create", { TodoItem: `${word} own to-do`, ActorUserId: CONTRIB });
  ok((await search(CONTRIB, word)).some((h) => h.Kind === "todo-item" && h.Id === ownTodo.TodoItemId), "a to-do with no project is found by its owner");
  ok(!(await search(ADMIN, word)).some((h) => h.Kind === "todo-item" && h.Id === ownTodo.TodoItemId), "and by nobody else");

  await exec("usp_RiskIssue_Delete", { RiskIssueId: risk.RiskIssueId, RowVer: risk.RowVer, ActorUserId: PM });
  ok(!(await search(PM, word)).some((h) => h.Kind === "risk-issue" && h.Id === risk.RiskIssueId), "a deleted risk leaves the index");

  const page = (await exec("usp_Search_Browse", { ActorUserId: PM, Kind: "assumption-constraint", Page: 1, PageSize: 5 }))[0];
  ok(Array.isArray(page), "the longest kind name browses");
  await expectCode(50004, "an unknown kind is refused", () => search(PM, word, "lesson"));

  // ---- project calendar --------------------------------------------------------------------------
  await one("usp_KeyDeliverable_Create", {
    ProjectId: P1, KeyRequirement: `${stamp} milestone`, Deadline: d(-3), IsMilestone: 1, ActorUserId: PM,
  });
  await one("usp_KeyDeliverable_Create", {
    ProjectId: P1, KeyRequirement: `${stamp} hidden`, Deadline: d(2), VisibilityScope: "Internal", ActorUserId: PM,
  });
  const cal = async (actor, shared = 0) =>
    (await exec("usp_ProjectCalendar_List", { ActorUserId: actor, ProjectId: P1, From: d(-30), To: d(30), Kinds: null, SharedOnly: shared }))[0];
  const full = await cal(PM);
  ok(full.some((i) => i.ItemKind === "milestone" && i.Title === `${stamp} milestone`), "the calendar lists a milestone");
  ok(full.some((i) => i.Title === `${stamp} hidden`), "and an Internal item to its manager");
  const late = await one("usp_Meeting_Create", {
    ProjectId: P1, Subject: `${stamp} late meeting`, StartDate: d(4), StartTime: "23:45:00", EndTime: "01:00:00", ActorUserId: PM,
  });
  for (const [day, shown] of [[4, true], [5, true], [6, false]])
    ok((await exec("usp_ProjectCalendar_List", { ActorUserId: PM, ProjectId: P1, From: d(day), To: d(day), Kinds: "meeting", SharedOnly: 0 }))[0]
      .some((i) => i.ItemId === late.MeetingId) === shown, `a meeting past midnight is ${shown ? "" : "not "}listed on day ${day}`);
  await expectCode(50004, "a meeting cannot end at its start time", () =>
    exec("usp_Meeting_Create", { ProjectId: P1, Subject: `${stamp} no length`, StartTime: "10:00:00", EndTime: "10:00:00", ActorUserId: PM }));
  const sharedOnly = await cal(PM, 1);
  ok(!sharedOnly.some((i) => i.VisibilityScope === "Internal"), "a shared-only feed drops every Internal item");
  ok(!sharedOnly.some((i) => i.ItemKind === "absence"), "and every absence");
  await expectCode(50004, "a window over 1100 days is refused", () =>
    exec("usp_ProjectCalendar_List", { ActorUserId: PM, ProjectId: P1, From: d(0), To: d(1200), Kinds: null, SharedOnly: 0 }));
  const P3 = await project(`${stamp}-p3`);
  await expectCode(50003, "a stranger to the project cannot read its calendar", () =>
    exec("usp_ProjectCalendar_List", { ActorUserId: CONTRIB, ProjectId: P3, From: d(0), To: d(5), Kinds: null, SharedOnly: 0 }));

  // ---- feed links --------------------------------------------------------------------------------
  const hash = hashOf();
  const link = await one("usp_ProjectCalendarFeed_Create", { ActorUserId: VIEWER, ProjectId: P1, TokenHash: hash, Label: "phone", TimeZone: "Asia/Kolkata" });
  ok(link && link.TokenHash === undefined, "a new link never answers its hash");
  const resolved = await one("usp_ProjectCalendarFeed_Resolve", { TokenHash: hash });
  ok(resolved && resolved.UserId === VIEWER && resolved.ProjectId === P1 && resolved.TimeZone === "Asia/Kolkata",
    "a link resolves to its reader, project and time zone");
  const lastUse = async () => (await exec("usp_ProjectCalendarFeed_List", { ActorUserId: VIEWER, ProjectId: P1 }))[0]
    .find((l) => l.CalendarFeedTokenId === link.CalendarFeedTokenId).LastUsedAtUtc;
  const firstUse = await lastUse();
  await one("usp_ProjectCalendarFeed_Resolve", { TokenHash: hash });
  ok(firstUse && (await lastUse()).getTime() === firstUse.getTime(), "a link read again at once writes nothing");
  await expectCode(50004, "a link's time zone with stray characters is refused", () =>
    exec("usp_ProjectCalendarFeed_Create", { ActorUserId: VIEWER, ProjectId: P1, TokenHash: hashOf(), Label: null, TimeZone: "UTC;" }));
  await expectCode(50005, "a hash already in use is refused", () =>
    exec("usp_ProjectCalendarFeed_Create", { ActorUserId: VIEWER, ProjectId: P1, TokenHash: hash, Label: null }));
  await expectCode(50003, "someone else's link cannot be revoked", () =>
    exec("usp_ProjectCalendarFeed_Revoke", { ActorUserId: PM, CalendarFeedTokenId: link.CalendarFeedTokenId }));
  await exec("usp_ProjectCalendarFeed_Revoke", { ActorUserId: VIEWER, CalendarFeedTokenId: link.CalendarFeedTokenId });
  ok(!(await exec("usp_ProjectCalendarFeed_Resolve", { TokenHash: hash }))[0]?.length, "a revoked link resolves to nothing");
  for (let i = 0; i < 10; i++)
    await exec("usp_ProjectCalendarFeed_Create", { ActorUserId: CONTRIB, ProjectId: P1, TokenHash: hashOf(), Label: null }).catch(() => {});
  await expectCode(50004, "an eleventh live link is refused", () =>
    exec("usp_ProjectCalendarFeed_Create", { ActorUserId: CONTRIB, ProjectId: P1, TokenHash: hashOf(), Label: null }));

  // ---- escalations -------------------------------------------------------------------------------
  await expectCode(50003, "a contributor cannot change escalations", () =>
    exec("usp_EscalationRule_Upsert", { ActorUserId: CONTRIB, ProjectId: P1, RuleKind: "milestone_overdue", IsEnabled: 1, ThresholdDays: 0 }));
  const rule = await one("usp_EscalationRule_Upsert", {
    ActorUserId: PM, ProjectId: P1, RuleKind: "milestone_overdue", IsEnabled: 1, ThresholdDays: 0,
  });
  await expectCode(50002, "a stale save of a rule is refused", () =>
    exec("usp_EscalationRule_Upsert", { ActorUserId: PM, ProjectId: P1, RuleKind: "milestone_overdue", IsEnabled: 0, ThresholdDays: 0, RowVer: String(BigInt(rule.RowVer) + 1n) }));
  const rules = (await exec("usp_EscalationRule_List", { ActorUserId: VIEWER, ProjectId: P1 }))[0];
  ok(rules.length === 8 && rules.some((r) => r.RuleKind === "stage_outside_tolerance"), "every kind is listed, the stage rule too");
  const first = (await exec("usp_Escalation_Evaluate", { ProjectId: P1, Today: d(0) }))[0];
  ok(first.some((a) => a.RecipientUserId === PM && a.RuleKind === "milestone_overdue"), "an overdue milestone reaches the manager");
  const again = (await exec("usp_Escalation_Evaluate", { ProjectId: P1, Today: d(0) }))[0];
  ok(again.length === 0, "evaluating again raises nothing new");
  const mine = (await exec("usp_EscalationAlert_ListForActor", { ActorUserId: PM, IncludeDismissed: 0 }))[0];
  const alert = mine.find((a) => a.ProjectId === P1);
  ok(alert, "the manager lists the alert");
  await expectCode(50003, "someone else's alert cannot be dismissed", () =>
    exec("usp_EscalationAlert_Dismiss", { ActorUserId: VIEWER, EscalationAlertId: alert.EscalationAlertId }));
  await exec("usp_EscalationAlert_Dismiss", { ActorUserId: PM, EscalationAlertId: alert.EscalationAlertId });
  const after = (await exec("usp_EscalationAlert_ListForActor", { ActorUserId: PM, IncludeDismissed: 0 }))[0];
  ok(!after.some((a) => a.EscalationAlertId === alert.EscalationAlertId), "a dismissed alert leaves the list");

  const SP = await project(`${stamp}-stages`);
  const setMode = async (mode) => {
    const { RowVer } = await one("usp_Project_GetById", { ProjectId: SP, ActorUserId: PM });
    await exec("usp_Project_SetGovernanceMode", { ProjectId: SP, GovernanceMode: mode, RowVer, ActorUserId: PM });
  };
  await setMode("PRINCE2");
  const stage = await one("usp_ProjectStage_Create", {
    ProjectId: SP, Name: `${stamp} delivery`, PlannedStart: d(-30), PlannedEnd: d(-5),
    BaselineBudget: 1000, ActorUserId: PM,
  });
  await exec("usp_Tolerance_Set", { ProjectId: SP, StageId: stage.StageId, TimePlusDays: 2, CostPlusPct: 10, ActorUserId: PM });
  const stageRule = await one("usp_EscalationRule_Upsert", { ActorUserId: PM, ProjectId: SP, RuleKind: "stage_outside_tolerance", IsEnabled: 1 });
  const readings = async () => (await exec("usp_Escalation_ListStageReadings", { ProjectId: SP }))[0];
  ok((await readings()).some((r) => r.StageId === stage.StageId && r.TimePlusDays === 2), "a PRINCE2 stage is read against its own tolerance");
  const stageRun = async (StageBreaches) =>
    (await exec("usp_Escalation_Evaluate", { ProjectId: SP, Today: d(0), StageBreaches }))[0];
  const reading = (value) => JSON.stringify([{ stageId: stage.StageId, reading: value }]);
  ok((await stageRun(reading("amber"))).length === 0, "a stage still inside its tolerance raises nothing");
  ok((await stageRun(reading("red"))).some((a) => a.RecipientUserId === PM && a.RuleKind === "stage_outside_tolerance"),
    "a stage outside its tolerance reaches the manager");
  ok((await stageRun(reading("red"))).length === 0, "and is raised once");
  await expectCode(50004, "stage readings that are not JSON are refused", () => stageRun("red"));
  await setMode("Standard");
  ok((await readings()).length === 0, "a Standard project's stages are not read");
  const stageRuleSave = (IsEnabled, RowVer) =>
    one("usp_EscalationRule_Upsert", { ActorUserId: PM, ProjectId: SP, RuleKind: "stage_outside_tolerance", IsEnabled, RowVer });
  const stageRuleOff = await stageRuleSave(0, stageRule.RowVer);
  ok(stageRuleOff && !stageRuleOff.IsEnabled, "the stage rule can still be switched off on a Standard project");
  await expectCode(50004, "but not switched on there", () => stageRuleSave(1, stageRuleOff.RowVer));

  // ---- attachments --------------------------------------------------------------------------------
  const sha = crypto.createHash("sha256").update(stamp).digest("hex");
  const file = (extra) => ({
    FileName: "plan.pdf", ContentType: "application/pdf", SizeBytes: 600, Sha256: sha,
    StoragePath: `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}`, StorageLocation: null, QuotaBytes: 1000, ActorUserId: PM, IsInline: 0, ...extra,
  });
  const added = await one("usp_Project_AddFile", file({ ProjectId: P1 }));
  ok(added && added.FileName === "plan.pdf", "a file is attached to a project");
  await expectCode(50006, "a file over the project's quota is refused", () =>
    exec("usp_Project_AddFile", file({ ProjectId: P1 })));
  await expectCode(50003, "a viewer cannot attach to a project", () =>
    exec("usp_Project_AddFile", file({ ProjectId: P1, ActorUserId: VIEWER })));
  const listed = (await exec("usp_Project_ListFiles", { ProjectId: P1, ActorUserId: VIEWER }))[0];
  ok(listed.some((f) => f.FileAttachmentId === added.FileAttachmentId), "a viewer lists the project's files");
  await expectCode(50001, "an external member never reaches an Internal item's files", () =>
    exec("usp_KeyDeliverable_ListFiles", { KeyDeliverableId: internal.KeyDeliverableId, ActorUserId: CONTRIB }));
  const renamed = await one("usp_Project_RenameFile", {
    FileAttachmentId: added.FileAttachmentId, FileName: "budget", RowVer: added.RowVer, ActorUserId: PM,
  });
  ok(renamed.FileName === "budget.pdf", "a renamed file keeps its extension");
  await exec("usp_Project_RemoveFile", { FileAttachmentId: added.FileAttachmentId, RowVer: renamed.RowVer, ActorUserId: PM });
  ok(!(await exec("usp_Project_ListFiles", { ProjectId: P1, ActorUserId: PM }))[0].length, "a removed file leaves the list");

  // ---- the recycle bin brings a removed file back to its record, and hides Internal ones ----------
  const binFiles = async (projectId, actor) =>
    (await exec("usp_RecycleBin_List", { ProjectId: projectId, ActorUserId: actor, EntityName: "app.FileAttachment" }))[0];
  const binRow = async (projectId, actor, id) => (await binFiles(projectId, actor)).find((r) => r.EntityId === id);
  const projectRow = await binRow(P1, PM, added.FileAttachmentId);
  ok(projectRow && !projectRow.ParentDeleted, "a file removed from a project can be restored");
  ok(projectRow && projectRow.ParentLabel === `${stamp}-p1`, "and names the project it came from");

  const P4 = await project(`${stamp}-p4`);
  await members(P4, [
    { role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" },
    { role: "Stakeholder", personName: "c", userId: CONTRIB, accessLevel: "Manager", isExternal: true },
  ]);
  const fileOn = (proc, owner, label) => {
    const h = crypto.createHash("sha256").update(`${stamp}-${label}`).digest("hex");
    return one(proc, file({ ...owner, Sha256: h, StoragePath: `${h.slice(0, 2)}/${h.slice(2, 4)}/${h}`, QuotaBytes: 5000 }));
  };
  const shownItem = await one("usp_KeyDeliverable_Create", {
    ProjectId: P4, KeyRequirement: `${stamp} shown item`, ActorUserId: PM,
  });
  const hiddenItem = await one("usp_KeyDeliverable_Create", {
    ProjectId: P4, KeyRequirement: `${stamp} hidden item`, VisibilityScope: "Internal", ActorUserId: PM,
  });
  const shownFile = await fileOn("usp_KeyDeliverable_AddFile", { KeyDeliverableId: shownItem.KeyDeliverableId }, "shown");
  const hiddenFile = await fileOn("usp_KeyDeliverable_AddFile", { KeyDeliverableId: hiddenItem.KeyDeliverableId }, "hidden");
  for (const f of [shownFile, hiddenFile])
    await exec("usp_KeyDeliverable_RemoveFile", { FileAttachmentId: f.FileAttachmentId, RowVer: f.RowVer, ActorUserId: PM });

  const shownRow = await binRow(P4, PM, shownFile.FileAttachmentId);
  ok(shownRow && !shownRow.ParentDeleted, "a file removed from a live deliverable can be restored");
  ok(shownRow && shownRow.ParentLabel === `${stamp} shown item`, "and names the deliverable it came from");
  const externalBin = (await binFiles(P4, CONTRIB)).map((r) => r.EntityId);
  ok(externalBin.includes(shownFile.FileAttachmentId), "an external manager sees a Shared item's removed file");
  ok(!externalBin.includes(hiddenFile.FileAttachmentId), "but never an Internal item's");
  ok(await binRow(P4, PM, hiddenFile.FileAttachmentId), "which an internal manager does see");
  const restoreFile = (actor, id) =>
    exec("usp_RecycleBin_Restore", { ProjectId: P4, EntityName: "app.FileAttachment", EntityId: id, ActorUserId: actor, QuotaBytes: 5000 });
  await expectCode(50001, "an external manager cannot restore an Internal item's file", () =>
    restoreFile(CONTRIB, hiddenFile.FileAttachmentId));
  await restoreFile(PM, shownFile.FileAttachmentId);
  ok((await exec("usp_KeyDeliverable_ListFiles", { KeyDeliverableId: shownItem.KeyDeliverableId, ActorUserId: PM }))[0]
    .some((f) => f.FileAttachmentId === shownFile.FileAttachmentId), "a restored file is back on its deliverable");

  await exec("usp_KeyDeliverable_Delete", { KeyDeliverableId: hiddenItem.KeyDeliverableId, RowVer: hiddenItem.RowVer, ActorUserId: PM });
  ok((await binRow(P4, PM, hiddenFile.FileAttachmentId))?.ParentDeleted, "a file whose deliverable is deleted waits for it");
  await expectCode(50004, "and is not restored before it", () => restoreFile(PM, hiddenFile.FileAttachmentId));

  const cardBoard = await one("usp_Board_Create", {
    ProjectId: P4, Name: `${stamp} board`, Description: null, ActorUserId: PM,
    ColumnsJson: JSON.stringify([{ name: "To do", category: "todo", wipLimit: null }]),
  });
  const [, cardCols] = await exec("usp_Board_GetBoard", { BoardId: cardBoard.BoardId, ActorUserId: PM });
  const card = await one("usp_BoardCard_Create", {
    BoardId: cardBoard.BoardId, BoardColumnId: cardCols[0].BoardColumnId, BoardSprintId: null, Title: `${stamp} card`,
    Notes: null, AssigneeUserId: null, DueDate: null, StoryPoints: null, Color: null, ActorUserId: PM,
  });
  const cardFile = await fileOn("usp_BoardCard_AddFile", { BoardCardId: card.BoardCardId }, "card");
  await exec("usp_BoardCard_RemoveFile", { FileAttachmentId: cardFile.FileAttachmentId, RowVer: cardFile.RowVer, ActorUserId: PM });
  const cardRow = await binRow(P4, PM, cardFile.FileAttachmentId);
  ok(cardRow && !cardRow.ParentDeleted && cardRow.ParentLabel === `${stamp} card`, "a card's removed file names its card");

  // ---- calendar connections: own rows only, a stale sync loses, signing in again starts afresh ----
  const zone = "Africa/Nairobi";
  const saveConnection = (actor, extra = {}) =>
    one("usp_CalendarConnection_Save", {
      ActorUserId: actor, Provider: "icloud", AccountEmail: `${stamp}@example.test`,
      EncryptedRefreshToken: crypto.randomBytes(48), CalendarId: `${stamp}-calendar`, TimeZone: zone, ...extra,
    });
  const conn = await saveConnection(PM);
  const connId = conn.CalendarConnectionId;
  ok(conn.Status === "active" && conn.TimeZone === zone && !("EncryptedRefreshToken" in conn),
    "a saved calendar starts active and never hands its sign-in back");
  await expectCode(50004, "an unknown calendar provider is refused", () => saveConnection(PM, { Provider: "other" }));
  await expectCode(50004, "a sign-in that did not complete is refused", () =>
    saveConnection(PM, { EncryptedRefreshToken: crypto.randomBytes(8) }));
  await expectCode(50004, "a time zone with stray characters is refused", () => saveConnection(PM, { TimeZone: `${zone};` }));
  const myCalendars = async (actor) => (await exec("usp_CalendarConnection_ListMine", { ActorUserId: actor }))[0];
  ok((await myCalendars(PM)).some((c) => c.CalendarConnectionId === connId), "the owner sees the calendar");
  ok(!(await myCalendars(CONTRIB)).some((c) => c.CalendarConnectionId === connId), "nobody else sees it");

  const forSync = (actor, id = connId) =>
    one("usp_CalendarConnection_GetForSync", { ActorUserId: actor, CalendarConnectionId: id });
  await expectCode(50003, "another user cannot read the calendar for a sync", () => forSync(CONTRIB));
  await expectCode(50001, "a missing calendar is not found", () => forSync(PM, -1));
  const read1 = await forSync(PM);
  const record = (actor, row, extra = {}) =>
    exec("usp_CalendarConnection_RecordSync", {
      ActorUserId: actor, CalendarConnectionId: connId, RowVer: row.RowVer,
      SyncToken: `${stamp}-cursor`, Status: "active", CalendarId: null, ...extra,
    });
  await expectCode(50003, "another user cannot record a sync", () => record(CONTRIB, read1));
  await expectCode(50004, "an unknown sync status is refused", () => record(PM, read1, { Status: "paused" }));
  await record(PM, read1, { CalendarId: `${stamp}-found` });
  const read2 = await forSync(PM);
  ok(read2.SyncToken === `${stamp}-cursor` && read2.CalendarId === `${stamp}-found` && read2.LastSyncUtc,
    "a sync keeps its cursor and the calendar it found");
  await expectCode(50002, "a sync from a stale read loses", () => record(PM, read1));
  await record(PM, read2, { Status: "reconnect", SyncToken: null, LastError: "signed out" });
  const read3 = await forSync(PM);
  ok(read3.Status === "reconnect" && read3.SyncToken === `${stamp}-cursor` && read3.CalendarId === `${stamp}-found`,
    "a failed sync keeps the cursor and the calendar");
  const active = async () => (await exec("usp_CalendarConnection_ListActive", { Limit: 100000 }))[0];
  ok(!(await active()).some((c) => c.CalendarConnectionId === connId), "a calendar waiting for its owner is left out of the background run");

  const [[synced]] = await exec("usp_TodoItem_Create", { TodoItem: `${stamp} synced`, DueDate: d(3), ActorUserId: PM });
  const eventLink = {
    todoItemId: synced.TodoItemId, occursAt: null, externalEventId: `${stamp}-event`, etag: "1",
    pushedHash: crypto.createHash("sha256").update(stamp).digest("hex"),
  };
  const apply = (actor, changes) =>
    exec("usp_CalendarEventLink_Apply", { ActorUserId: actor, CalendarConnectionId: connId, Changes: JSON.stringify(changes) });
  const links = async (actor = PM, from = null) =>
    (await exec("usp_CalendarEventLink_List", { ActorUserId: actor, CalendarConnectionId: connId, WindowFrom: from }))[0];
  await expectCode(50003, "another user cannot write the event links", () => apply(CONTRIB, [eventLink]));
  await expectCode(50003, "or read them", () => links(CONTRIB));
  await expectCode(50004, "a link without its full pushed hash is refused", () => apply(PM, [{ ...eventLink, pushedHash: "abc" }]));
  await expectCode(50004, "a link to a to-do that does not exist is refused", () => apply(PM, [{ ...eventLink, todoItemId: -1 }]));
  const [[theirs]] = await exec("usp_TodoItem_Create", { TodoItem: `${stamp} theirs`, DueDate: d(3), ActorUserId: CONTRIB });
  const theirLink = { ...eventLink, todoItemId: theirs.TodoItemId, externalEventId: `${stamp}-theirs` };
  await expectCode(50003, "a link to someone else's to-do is refused", () => apply(PM, [theirLink]));
  await expectCode(50003, "and so is a batch that holds one", () => apply(PM, [eventLink, theirLink]));
  ok((await links()).length === 0, "nothing of a refused batch is saved");
  await apply(PM, [eventLink]);
  await apply(PM, [{ ...eventLink, etag: "2" }]);
  const linked = await links();
  ok(linked.length === 1 && linked[0].ETag === "2", "applying a link again replaces it");
  await apply(PM, [{ todoItemId: synced.TodoItemId, occursAt: null, remove: true }]);
  ok((await links()).length === 0, "a removed link is gone");
  const at = (hour) => ({ ...eventLink, occursAt: `2026-12-14T${hour}:00:00`, externalEventId: `${stamp}-at-${hour}` });
  await apply(PM, [at("09"), at("10")]);
  ok((await links()).length === 2, "two occurrences of a to-do on one day keep a link each");
  await apply(PM, [{ todoItemId: synced.TodoItemId, occursAt: "2026-12-14T09:00:00", remove: true }]);
  const left = await links();
  ok(left.length === 1 && left[0].ExternalEventId === `${stamp}-at-10`
    && left[0].OccursAt.toISOString().slice(0, 19) === "2026-12-14T10:00:00",
    "removing one occurrence's link keeps the other, at its own time");
  await apply(PM, [{ todoItemId: synced.TodoItemId, occursAt: "2026-12-14T10:00:00", remove: true }]);
  await apply(PM, [eventLink]);

  // ---- an overdue to-do's event stays, and links of past occurrences do not pile up ----
  const overdueOf = async (from) => (await links(PM, from)).find((l) => l.ExternalEventId === eventLink.externalEventId).OverdueDay;
  ok((await overdueOf(d(3))) === null && (await overdueOf(d(4))).toISOString().slice(0, 10) === d(3), "an open to-do from before the window is overdue");
  const [[done]] = await exec("usp_TodoItem_Create", { TodoItem: `${stamp} done`, DueDate: d(3), Status: "Completed", ActorUserId: PM });
  await apply(PM, [{ ...eventLink, todoItemId: done.TodoItemId, externalEventId: `${stamp}-done` }]);
  ok((await links(PM, d(4))).find((l) => l.ExternalEventId === `${stamp}-done`).OverdueDay === null, "a completed one is not");
  await apply(PM, [at("09"), at("10")]);
  await record(PM, await forSync(PM), { LinksBefore: "2026-12-14" });
  ok((await links()).length === 4, "links from the window's first day on are kept");
  await record(PM, await forSync(PM), { Status: "reconnect", LinksBefore: "2026-12-15" });
  ok((await links()).length === 4, "a sync that failed drops none");
  await record(PM, await forSync(PM), { LinksBefore: "2026-12-15" });
  ok((await links()).every((l) => l.OccursAt === null) && (await links()).length === 2, "older occurrences are dropped and one-offs kept");

  // ---- a calendar made during a sync is kept at once ----
  const beforeNew = await forSync(PM);
  const useCalendar = (actor, row, id = `${stamp}-made`) =>
    one("usp_CalendarConnection_SetCalendar", { ActorUserId: actor, CalendarConnectionId: connId, RowVer: row.RowVer, CalendarId: id });
  await expectCode(50003, "another user cannot change the calendar a sync writes to", () => useCalendar(CONTRIB, beforeNew));
  await expectCode(50004, "a sync cannot drop its calendar", () => useCalendar(PM, beforeNew, " "));
  const { RowVer: newRowVer } = await useCalendar(PM, beforeNew);
  const afterNew = await forSync(PM);
  ok(afterNew.CalendarId === `${stamp}-made` && afterNew.SyncToken === null && afterNew.RowVer.equals(newRowVer) && (await links()).length === 0,
    "a new calendar starts with no links and no cursor, and the sync can go on");
  await expectCode(50002, "a stale sync cannot change it", () => useCalendar(PM, beforeNew));

  const resaved = await saveConnection(PM);
  const read4 = await forSync(PM);
  ok(resaved.CalendarConnectionId === connId && read4.Status === "active" && read4.SyncToken === null && (await links()).length === 0,
    "signing in again reuses the calendar and starts its links afresh");

  // ---- a calendar that keeps failing goes behind the others in the background run ----
  const other = await saveConnection(CONTRIB);
  const attempt = (actor, row, extra = {}) =>
    exec("usp_CalendarConnection_RecordAttempt", { ActorUserId: actor, CalendarConnectionId: connId, RowVer: row.RowVer, ...extra });
  await expectCode(50003, "another user cannot note a try", () => attempt(CONTRIB, read4));
  const rotated = crypto.randomBytes(48);
  await attempt(PM, read4, { EncryptedRefreshToken: rotated });
  const tried = await forSync(PM);
  ok(tried.EncryptedRefreshToken.equals(rotated) && tried.Status === "active" && tried.LastSyncUtc === null,
    "a failed try keeps the rotated sign-in and does not count as a sync");
  await expectCode(50002, "a try from a stale read is dropped", () => attempt(PM, read4));
  const order = (await active()).map((c) => c.CalendarConnectionId);
  ok(order.indexOf(other.CalendarConnectionId) < order.indexOf(connId), "a calendar that failed waits behind one not yet tried");
  await exec("usp_CalendarConnection_Delete", { ActorUserId: CONTRIB, CalendarConnectionId: other.CalendarConnectionId });

  // ---- three failures in a row show as failing; the calendar is still tried, and one success clears it ----
  const myConnection = async () => (await myCalendars(PM)).find((c) => c.CalendarConnectionId === connId);
  const fail = async () => attempt(PM, await forSync(PM), { LastError: "unreachable" });
  await fail();
  await fail();
  await attempt(PM, await forSync(PM));
  ok((await myConnection()).Status === "active", "two failures and a try that is not one leave a calendar active");
  await fail();
  const failing = await myConnection();
  ok(failing.Status === "error" && failing.LastError === "unreachable", "a third failure in a row shows as failing");
  ok((await active()).some((c) => c.CalendarConnectionId === connId), "a failing calendar is still tried in the background");
  await record(PM, await forSync(PM));
  const cleared = await myConnection();
  ok(cleared.Status === "active" && cleared.LastError === null, "one sync that works clears it");
  await fail();
  await fail();
  ok((await myConnection()).Status === "active", "and the count starts again");
  await record(PM, await forSync(PM), { Status: "reconnect", LastError: "signed out" });
  await fail();
  const refused = await myConnection();
  ok(refused.Status === "reconnect" && refused.LastError === "signed out", "a failure never hides that the owner has to connect again");
  await saveConnection(PM);
  await fail();
  ok((await myConnection()).Status === "active", "connecting again starts the count afresh");

  // ---- calendar links: one live link per person, and none outlives the password or the account ----
  const hexHash = () => hashOf().toString("hex");
  const makeLink = (actor, hash) => one("usp_CalendarFeed_Create", { ActorUserId: actor, TokenHash: hash });
  const opens = async (hash) => (await one("usp_CalendarFeed_Resolve", { TokenHash: hash }))?.UserId;
  const opensProject = async (hash) => (await one("usp_ProjectCalendarFeed_Resolve", { TokenHash: hash }))?.UserId;
  const userRole = (await exec("usp_Role_List", {}))[0].find((r) => r.Name === "User");
  const account = await one("usp_User_Create", {
    Username: `${stamp}-links`, PasswordHash: "placeholder-not-a-hash", DisplayName: `${stamp} links`,
    RoleId: userRole.RoleId, ActorUserId: ADMIN,
  });
  const who = account.UserId;
  await members(P1, [
    { role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" },
    { role: "Team member", personName: "links", userId: who, accessLevel: "Viewer" },
  ]);
  const setPassword = () =>
    exec("usp_User_SetPassword", { UserId: who, PasswordHash: "placeholder-not-a-hash", ActorUserId: who });
  let answered = true;
  for (let round = 0; round < 10; round += 1) {
    const calls = [0, 1, 2].flatMap(() => [makeLink(who, hexHash()), setPassword()]);
    answered &&= (await Promise.allSettled(calls)).every((call) => call.status === "fulfilled");
  }
  ok(answered, "links and password changes made at the same moment wait for each other");
  const together = Array.from({ length: 6 }, hexHash);
  await Promise.all(together.map((hash) => makeLink(who, hash)));
  const live = [];
  for (const hash of together) if ((await opens(hash)) === who) live.push(hash);
  ok(live.length === 1, "of links made at the same moment exactly one opens");
  const both = async () => {
    const mine = hexHash();
    const team = hashOf();
    await makeLink(who, mine);
    await one("usp_ProjectCalendarFeed_Create", { ActorUserId: who, ProjectId: P1, TokenHash: team, Label: null });
    ok((await opens(mine)) === who && (await opensProject(team)) === who, "new links open");
    return { mine, team };
  };
  const ownLinkAudit = async () => (await exec("usp_Audit_List", { ActorUserId: ADMIN, Search: `${stamp}-links`, PageSize: 100 }))[0]
    .filter((r) => r.EntityName === "app.CalendarFeedToken");
  const ownLink = await ownLinkAudit();
  ok(ownLink.some((r) => r.Action === "Create") && ownLink.some((r) => r.Action === "Revoke"), "a person's own link is audited when made and when replaced");
  const closed = async ({ mine, team }) => !(await opens(mine)) && !(await opensProject(team));

  const beforeSignOut = await both();
  await exec("usp_User_BumpSessionVersion", { UserId: who, ActorUserId: who });
  ok((await opens(beforeSignOut.mine)) === who && (await opensProject(beforeSignOut.team)) === who, "signing out keeps the links");
  await setPassword();
  ok(await closed(beforeSignOut), "a new password turns both kinds of link off");
  const beforeLeaving = await both();
  const { RowVer: userRowVer } = await one("usp_User_GetById", { UserId: who, ActorUserId: ADMIN });
  await exec("usp_User_Deactivate", { UserId: who, RowVer: userRowVer, ActorUserId: ADMIN });
  const setActive = async (isActive) => {
    const row = await one("usp_User_GetById", { UserId: who, ActorUserId: ADMIN });
    await exec("usp_User_Update", {
      UserId: who, DisplayName: row.DisplayName, Email: row.Email, RoleId: row.RoleId, IsActive: isActive,
      MustChangePassword: 0, RowVer: row.RowVer, ActorUserId: ADMIN,
    });
  };
  await setActive(1);
  ok(await closed(beforeLeaving), "and reactivating an account does not bring its links back");
  const beforeSwitchOff = await both();
  await setActive(0);
  await setActive(1);
  ok(await closed(beforeSwitchOff), "nor when it was switched off in the account form");

  await apply(PM, [eventLink]);
  await expectCode(50003, "another user cannot disconnect the calendar", () =>
    exec("usp_CalendarConnection_Delete", { ActorUserId: CONTRIB, CalendarConnectionId: connId }));
  await exec("usp_CalendarConnection_Delete", { ActorUserId: PM, CalendarConnectionId: connId });
  ok(!(await myCalendars(PM)).some((c) => c.CalendarConnectionId === connId), "disconnecting removes the calendar with its links");
});
