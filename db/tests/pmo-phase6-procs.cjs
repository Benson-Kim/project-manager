// Behaviour checks for project templates and cloning, board flow and deliverable status sync, flow
// metrics, who has a record open, and minutes print layouts (ADR-0092). The risk in each is a leak
// or a silent widening: a clone carrying people, actuals or hidden records into a new project, a
// card move changing a deliverable the mover may not update, a presence list naming someone to a
// person who may not open the record, or a print layout that is not the JSON it claims to be.
//
// Runs against the seeded database in the CI db-apply job (E2E_SEED=1: users 1 admin, 3 e2e-pm,
// 4 e2e-contributor, 5 e2e-viewer) and locally: node db/tests/pmo-phase6-procs.cjs.
// Leaves rows behind, so never point it at a real database.
// Env: DB_SERVER, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME (DB_NAME must be set; .env fills the rest).
// Reads go through the procedures only, as the CI login may run nothing else. What only a table
// shows (flow stamps, move history, presence pruning) is pinned in src/tests/pmo-phase6-sql-guardrails.test.ts.
require("./support/test-env.cjs");
const crypto = require("node:crypto");
const sql = require("mssql");
const { openAuditTrail } = require("./support/audit-trail.cjs");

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
async function list(proc, params) {
  return (await exec(proc, { PageSize: 100, ...params }))[0];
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

const d = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const day = (value) => (value ? new Date(value).toISOString().slice(0, 10) : null);

async function project(name, extra = {}) {
  const row = await one("usp_Project_Create", {
    ProjectName: name, A1: 0, DA: 0, DAS: 0, DO: 0,
    PurchaseEquipment: 0, SimilarProject: 0, ActorUserId: PM, ...extra,
  });
  return row.ProjectId;
}
const members = (projectId, assignees) =>
  exec("usp_ProjectAssignee_Set", {
    ProjectId: projectId, AssigneesJson: JSON.stringify(assignees), ActorUserId: PM,
  });
const overrides = (projectId, userId, list) =>
  exec("usp_ProjectPermission_Set", {
    ProjectId: projectId, UserId: userId, OverridesJson: JSON.stringify(list), ActorUserId: PM,
  });
const COLUMNS = JSON.stringify([
  { name: "To do", category: "todo", wipLimit: null },
  { name: "In progress", category: "doing", wipLimit: null },
  { name: "Done", category: "done", wipLimit: null },
]);

(async () => {
  pool = await sql.connect({
    server: process.env.DB_SERVER || "localhost",
    port: Number(process.env.DB_PORT || 1433),
    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    options: { trustServerCertificate: true, encrypt: true },
  });
  const stamp = `p6-${Date.now().toString(36)}`;
  const trail = await openAuditTrail(exec);

  // P1: Manager, Contributor and Viewer. P2: the contributor is an external Viewer. P3: the PM only.
  const P1 = await project(`${stamp}-p1`, { StartDate: d(0) });
  const P2 = await project(`${stamp}-p2`);
  const P3 = await project(`${stamp}-p3`);
  await members(P1, [
    { role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" },
    { role: "Team member", personName: "c", userId: CONTRIB, accessLevel: "Contributor" },
    { role: "Team member", personName: "v", userId: VIEWER, accessLevel: "Viewer" },
  ]);
  await members(P2, [
    { role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" },
    { role: "Stakeholder", personName: "c", userId: CONTRIB, accessLevel: "Viewer", isExternal: true },
  ]);

  // ---- project templates ---------------------------------------------------------------------
  const current = await one("usp_Project_GetById", { ProjectId: P1, ActorUserId: PM });
  ok(current.IsTemplate === false, "a new project is not a template");
  await expectCode(50003, "a contributor cannot mark a project as a template", () =>
    exec("usp_Project_SetTemplate", { ActorUserId: CONTRIB, ProjectId: P1, IsTemplate: 1, RowVer: current.RowVer }));
  const marked = await one("usp_Project_SetTemplate", {
    ActorUserId: PM, ProjectId: P1, IsTemplate: 1, RowVer: current.RowVer,
  });
  ok(marked.IsTemplate === true, "a manager marks the project as a template");
  await expectCode(50002, "a stale row version is refused", () =>
    exec("usp_Project_SetTemplate", { ActorUserId: PM, ProjectId: P1, IsTemplate: 0, RowVer: current.RowVer }));
  ok((await one("usp_Project_GetById", { ProjectId: P1, ActorUserId: VIEWER })).IsTemplate === true, "a viewer sees the flag");

  // ---- clone -----------------------------------------------------------------------------------
  const parent = await one("usp_KeyDeliverable_Create", {
    ProjectId: P1, KeyRequirement: `${stamp} parent`, StartDate: d(2), Deadline: d(10), ActualDate: d(1),
    Status: "In Progress", PercentComplete: 40, ActorUserId: PM,
  });
  await one("usp_KeyDeliverable_Create", {
    ProjectId: P1, KeyRequirement: `${stamp} child`, Deadline: d(8),
    ParentKeyDeliverableId: parent.KeyDeliverableId, ActorUserId: PM,
  });
  await one("usp_Requirement_Create", {
    ProjectId: P1, RequirementType: "BR", Requirement: `${stamp} requirement`, IsMet: 1,
    KeyDeliverableIds: JSON.stringify([parent.KeyDeliverableId]), ActorUserId: PM,
  });
  await one("usp_RiskIssue_Create", { ProjectId: P1, Description: `${stamp} risk`, DueDate: d(5), ActorUserId: PM });
  await one("usp_Objective_Create", { ProjectId: P1, ObjectiveText: `${stamp} objective`, ActorUserId: PM });
  const board = await one("usp_Board_Create", {
    ProjectId: P1, Name: `${stamp} board`, Description: null, ColumnsJson: COLUMNS, ActorUserId: PM,
  });

  // A parent takes its dates from its children, so the copy is compared with the source as stored.
  const sources = await list("usp_KeyDeliverable_List", { ActorUserId: PM, ProjectId: P1 });
  const plus30 = (value) => (value ? day(new Date(new Date(value).getTime() + 30 * 86400000)) : null);

  const all = JSON.stringify({
    objectives: true, deliverables: true, requirements: true, boards: true,
    checklists: true, customColumns: true, risks: true, financials: false,
  });
  const { NewProjectId: C1 } = await one("usp_Project_Clone", {
    ActorUserId: PM, SourceProjectId: P1, Name: `${stamp}-clone`, StartDate: d(30), IncludeJson: all,
  });
  ok(C1 && C1 !== P1, "a clone is a new project");
  const kds = await list("usp_KeyDeliverable_List", { ActorUserId: PM, ProjectId: C1 });
  const newParent = kds.find((k) => k.KeyRequirement === `${stamp} parent`);
  const newChild = kds.find((k) => k.KeyRequirement === `${stamp} child`);
  ok(kds.length === 2 && newParent && newChild, "both deliverables are copied");
  ok(newChild && newParent && newChild.ParentKeyDeliverableId === newParent.KeyDeliverableId, "the copy keeps its tree");
  const moved = sources.every((src) => {
    const copy = kds.find((k) => k.KeyRequirement === src.KeyRequirement);
    return copy && day(copy.StartDate) === plus30(src.StartDate) && day(copy.Deadline) === plus30(src.Deadline);
  });
  ok(sources.length === 2 && moved && newParent && day(newParent.Deadline) !== null, "dates move with the new start");
  ok(newParent && newParent.ActualDate === null && !newParent.PercentComplete && newParent.Status !== "In Progress",
    "no actual, progress or status is copied");
  const reqs = await list("usp_Requirement_List", { ActorUserId: PM, ProjectId: C1 });
  const linked = reqs.length === 1 ? JSON.parse(reqs[0].DeliverablesJson || "[]").map((l) => l.id) : [];
  ok(reqs.length === 1 && reqs[0].IsMet === false, "a requirement starts unmet");
  ok(newParent && linked.length === 1 && linked[0] === newParent.KeyDeliverableId, "and links the copied deliverable");
  const risks = await list("usp_RiskIssue_List", { ActorUserId: PM, ProjectId: C1 });
  ok(risks.length === 1 && risks[0].Status === "Open", "a risk restarts open");
  const boards = await list("usp_Board_List", { ActorUserId: PM, ProjectId: C1 });
  const cols = boards.length === 1 ? (await exec("usp_Board_GetBoard", { BoardId: boards[0].BoardId, ActorUserId: PM }))[1] : [];
  ok(cols.length === 3, "a board keeps its columns");
  const objectives = await list("usp_Objective_List", { ActorUserId: PM, ProjectId: C1 });
  ok(objectives.length === 1, "an objective is copied");
  const copy = await one("usp_Project_GetById", { ProjectId: C1, ActorUserId: PM });
  ok(copy.IsTemplate === false, "a clone is not a template");
  await expectCode(50003, "no team member is copied", () =>
    exec("usp_Project_GetById", { ProjectId: C1, ActorUserId: CONTRIB }));
  const audits = (await trail.of("app.Project", C1, { withJson: true })).filter((r) => r.Action === "Create");
  ok(audits.length === 1 && JSON.parse(audits[0].AfterJson).ClonedFromProjectId === P1, "one audit row names the source");
  const hits = (await exec("usp_Search_Global", { ActorUserId: PM, Search: `${stamp} child`, Kinds: null, TopPerKind: 25 }))[0];
  ok(newChild && hits.some((h) => h.Id === newChild.KeyDeliverableId), "the copy is searchable");

  await expectCode(50004, "an unknown part is refused", () =>
    exec("usp_Project_Clone", { ActorUserId: PM, SourceProjectId: P1, Name: `${stamp}-x`, IncludeJson: '{"people":true}' }));
  await expectCode(50004, "a part that is not true or false is refused", () =>
    exec("usp_Project_Clone", { ActorUserId: PM, SourceProjectId: P1, Name: `${stamp}-x`, IncludeJson: '{"boards":1}' }));
  await expectCode(50003, "a non-member cannot clone", () =>
    exec("usp_Project_Clone", { ActorUserId: CONTRIB, SourceProjectId: P3, Name: `${stamp}-x`, IncludeJson: null }));
  await overrides(P1, VIEWER, [{ module: "risks-issues", verb: "read", allowed: false }]);
  await expectCode(50003, "a part the actor cannot read is refused", () =>
    exec("usp_Project_Clone", { ActorUserId: VIEWER, SourceProjectId: P1, Name: `${stamp}-x`, IncludeJson: '{"risks":true}' }));
  const { NewProjectId: C2 } = await one("usp_Project_Clone", {
    ActorUserId: VIEWER, SourceProjectId: P1, Name: `${stamp}-viewer`, IncludeJson: '{"deliverables":true}',
  });
  const viewerClone = await one("usp_Project_GetById", { ProjectId: C2, ActorUserId: VIEWER });
  ok(viewerClone.ProjectId === C2, "a viewer's clone is theirs to manage");
  // Left in place, the clone keeps the viewer a manager, and the people tests fail on every later run.
  await exec("usp_Project_Delete", { ProjectId: C2, RowVer: viewerClone.RowVer, ActorUserId: VIEWER });

  await one("usp_KeyDeliverable_Create", { ProjectId: P2, KeyRequirement: `${stamp} shared`, ActorUserId: PM });
  await one("usp_KeyDeliverable_Create", {
    ProjectId: P2, KeyRequirement: `${stamp} internal`, VisibilityScope: "Internal", ActorUserId: PM,
  });
  const { NewProjectId: C3 } = await one("usp_Project_Clone", {
    ActorUserId: CONTRIB, SourceProjectId: P2, Name: `${stamp}-external`, IncludeJson: '{"deliverables":true}',
  });
  const external = await list("usp_KeyDeliverable_List", { ActorUserId: CONTRIB, ProjectId: C3 });
  ok(external.length === 1 && external[0].KeyRequirement === `${stamp} shared`, "an external member copies only what they see");

  // ---- minutes print layouts -------------------------------------------------------------------
  const layout = (extra = {}) => JSON.stringify({ version: 1, sections: ["attendees", "minutes"], ...extra });
  const mine = await one("usp_MinutesPrintTemplate_Create", { ActorUserId: CONTRIB, Name: `${stamp} mine`, LayoutJson: layout() });
  ok(mine.ProjectId === null && mine.CanEdit === true, "a personal template belongs to its owner");
  await expectCode(50005, "a personal name is unique to its owner", () =>
    exec("usp_MinutesPrintTemplate_Create", { ActorUserId: CONTRIB, Name: `${stamp} mine`, LayoutJson: layout() }));
  ok(!(await exec("usp_MinutesPrintTemplate_List", { ActorUserId: VIEWER }))[0]
    .some((t) => t.MinutesPrintTemplateId === mine.MinutesPrintTemplateId), "nobody else lists it");
  await expectCode(50001, "nobody else edits it", () =>
    exec("usp_MinutesPrintTemplate_Update", {
      ActorUserId: VIEWER, MinutesPrintTemplateId: mine.MinutesPrintTemplateId, Name: "x", LayoutJson: layout(), RowVer: mine.RowVer,
    }));
  await expectCode(50004, "a layout that is not JSON is refused", () =>
    exec("usp_MinutesPrintTemplate_Create", { ActorUserId: CONTRIB, Name: `${stamp} bad`, LayoutJson: "{" }));
  await expectCode(50004, "a layout of another version is refused", () =>
    exec("usp_MinutesPrintTemplate_Create", { ActorUserId: CONTRIB, Name: `${stamp} bad`, LayoutJson: JSON.stringify({ version: 2 }) }));
  await expectCode(50004, "a layout over the size cap is refused", () =>
    exec("usp_MinutesPrintTemplate_Create", { ActorUserId: CONTRIB, Name: `${stamp} bad`, LayoutJson: layout({ pad: "x".repeat(20001) }) }));
  await expectCode(50003, "a contributor cannot share a template", () =>
    exec("usp_MinutesPrintTemplate_Create", { ActorUserId: CONTRIB, Name: `${stamp} team`, LayoutJson: layout(), ProjectId: P1 }));
  const shared = await one("usp_MinutesPrintTemplate_Create", { ActorUserId: PM, Name: `${stamp} team`, LayoutJson: layout(), ProjectId: P1 });
  const second = await one("usp_MinutesPrintTemplate_Create", { ActorUserId: PM, Name: `${stamp} board`, LayoutJson: layout(), ProjectId: P1 });
  const seen = (await exec("usp_MinutesPrintTemplate_List", { ActorUserId: VIEWER, ProjectId: P1 }))[0]
    .find((t) => t.MinutesPrintTemplateId === shared.MinutesPrintTemplateId);
  ok(seen && seen.CanEdit === false, "a viewer lists a shared template and cannot edit it");
  await one("usp_MinutesPrintTemplate_SetDefault", { ActorUserId: PM, MinutesPrintTemplateId: shared.MinutesPrintTemplateId, RowVer: shared.RowVer });
  await one("usp_MinutesPrintTemplate_SetDefault", { ActorUserId: PM, MinutesPrintTemplateId: second.MinutesPrintTemplateId, RowVer: second.RowVer });
  const defaults = (await exec("usp_MinutesPrintTemplate_List", { ActorUserId: PM, ProjectId: P1 }))[0]
    .filter((t) => t.ProjectId === P1 && t.IsDefault);
  ok(defaults.length === 1 && defaults[0].MinutesPrintTemplateId === second.MinutesPrintTemplateId, "a project has one default");
  await expectCode(50002, "a stale template is refused", () =>
    exec("usp_MinutesPrintTemplate_Update", {
      ActorUserId: PM, MinutesPrintTemplateId: second.MinutesPrintTemplateId, Name: "x", LayoutJson: layout(), RowVer: second.RowVer,
    }));
  const latest = (await exec("usp_MinutesPrintTemplate_List", { ActorUserId: PM, ProjectId: P1 }))[0]
    .find((t) => t.MinutesPrintTemplateId === shared.MinutesPrintTemplateId);
  await exec("usp_MinutesPrintTemplate_Delete", { ActorUserId: PM, MinutesPrintTemplateId: shared.MinutesPrintTemplateId, RowVer: latest.RowVer });
  ok(!(await exec("usp_MinutesPrintTemplate_List", { ActorUserId: PM, ProjectId: P1 }))[0]
    .some((t) => t.MinutesPrintTemplateId === shared.MinutesPrintTemplateId), "a deleted template leaves the list");

  const meeting = await one("usp_Meeting_Create", { ProjectId: P1, Subject: `${stamp} meeting`, ActorUserId: PM });
  await expectCode(50003, "a viewer cannot set a meeting's print layout", () =>
    exec("usp_Meeting_SetPrintLayout", { ActorUserId: VIEWER, MeetingId: meeting.MeetingId, LayoutJson: layout(), RowVer: meeting.RowVer }));
  await expectCode(50004, "a meeting's layout is checked too", () =>
    exec("usp_Meeting_SetPrintLayout", { ActorUserId: CONTRIB, MeetingId: meeting.MeetingId, LayoutJson: "[]", RowVer: meeting.RowVer }));
  const printed = await one("usp_Meeting_SetPrintLayout", {
    ActorUserId: CONTRIB, MeetingId: meeting.MeetingId, LayoutJson: layout(), RowVer: meeting.RowVer,
  });
  ok(printed.PrintLayoutJson === layout(), "a contributor sets the print layout");
  await expectCode(50002, "a stale meeting is refused", () =>
    exec("usp_Meeting_SetPrintLayout", { ActorUserId: CONTRIB, MeetingId: meeting.MeetingId, LayoutJson: null, RowVer: meeting.RowVer }));
  ok((await one("usp_Meeting_GetById", { MeetingId: meeting.MeetingId, ActorUserId: VIEWER })).PrintLayoutJson === layout(),
    "a reader gets the layout with the meeting");
  const cleared = await one("usp_Meeting_SetPrintLayout", {
    ActorUserId: CONTRIB, MeetingId: meeting.MeetingId, LayoutJson: null, RowVer: printed.RowVer,
  });
  ok(cleared.PrintLayoutJson === null, "clearing the layout goes back to the default");

  // ---- board flow and deliverable status sync ----------------------------------------------
  const B = board.BoardId;
  const view = () => exec("usp_Board_GetBoard", { BoardId: B, ActorUserId: PM });
  const [todo, doing, done] = (await view())[1];
  const mapColumn = (col, status, actor = PM) =>
    one("usp_BoardColumn_Update", {
      BoardColumnId: col.BoardColumnId, RowVer: col.RowVer, Name: col.Name, Category: col.Category,
      WipLimit: null, ActorUserId: actor, MappedDeliverableStatus: status, MappedStatusSet: 1,
    });
  await expectCode(50004, "a column maps only to a status in the list", () => mapColumn(done, `${stamp} nope`));
  const doneCol = await mapColumn(done, "Completed");
  ok(doneCol.MappedDeliverableStatus === "Completed", "a column maps to a deliverable status");
  await mapColumn(doing, "In Progress");
  const header = await one("usp_Board_GetById", { BoardId: B, ActorUserId: PM });
  const synced = await one("usp_Board_Update", {
    BoardId: B, RowVer: header.RowVer, Name: header.Name, Description: null, ActorUserId: PM, SyncDeliverableStatus: 1,
  });
  ok(synced.SyncDeliverableStatus === true, "a board turns status sync on");

  const kdA = await one("usp_KeyDeliverable_Create", { ProjectId: P1, KeyRequirement: `${stamp} a`, ActorUserId: PM });
  const kdB = await one("usp_KeyDeliverable_Create", { ProjectId: P1, KeyRequirement: `${stamp} b`, ActorUserId: PM });
  await exec("usp_BoardCard_PackageDeliverables", {
    BoardId: B, BoardColumnId: todo.BoardColumnId,
    KeyDeliverableIds: JSON.stringify([kdA.KeyDeliverableId, kdB.KeyDeliverableId]), ActorUserId: PM,
  });
  const card = async (kdId) => (await view())[4].find((c) => c.KeyDeliverableId === kdId);
  const move = async (kdId, to, actor) => {
    const c = await card(kdId);
    return one("usp_BoardCard_Move", { BoardCardId: c.BoardCardId, RowVer: c.RowVer, ToColumnId: to.BoardColumnId, ActorUserId: actor });
  };
  const status = async (kdId) =>
    (await one("usp_KeyDeliverable_GetById", { KeyDeliverableId: kdId, ActorUserId: PM })).Status;
  const flow = async () => {
    const [, weeks, aging] = await exec("usp_Board_GetMetrics", { ActorUserId: PM, BoardId: B });
    return { completed: weeks.reduce((n, w) => n + w.Completed, 0), aging: aging.map((r) => r.BoardCardId) };
  };

  const a = (await card(kdA.KeyDeliverableId)).BoardCardId;
  const before = await status(kdA.KeyDeliverableId);
  await move(kdA.KeyDeliverableId, doing, CONTRIB);
  ok((await card(kdA.KeyDeliverableId)).BoardColumnId === doing.BoardColumnId, "a contributor moves the card");
  ok((await status(kdA.KeyDeliverableId)) === before, "a contributor's move never changes the deliverable");
  let now = await flow();
  ok(now.completed === 0 && now.aging.includes(a), "a card in progress is aging, not finished");

  await move(kdA.KeyDeliverableId, done, PM);
  now = await flow();
  ok(now.completed === 1 && !now.aging.includes(a), "the last column completes the card");
  ok((await status(kdA.KeyDeliverableId)) === "Completed", "a manager's move sets the mapped status");
  await move(kdA.KeyDeliverableId, doing, PM);
  now = await flow();
  ok(now.completed === 0 && now.aging.includes(a), "moving back reopens it");
  ok((await status(kdA.KeyDeliverableId)) === "In Progress", "and follows the column's status");

  await overrides(P1, CONTRIB, [{ module: "key-deliverables", verb: "update", allowed: true }]);
  await move(kdB.KeyDeliverableId, done, CONTRIB);
  ok((await status(kdB.KeyDeliverableId)) === "Completed", "a contributor granted deliverable updates syncs too");
  const b = (await card(kdB.KeyDeliverableId)).BoardCardId;
  now = await flow();
  ok(now.completed === 1 && !now.aging.includes(b), "a card that skips a column is completed");

  const latestHeader = await one("usp_Board_GetById", { BoardId: B, ActorUserId: PM });
  await one("usp_Board_Update", {
    BoardId: B, RowVer: latestHeader.RowVer, Name: latestHeader.Name, Description: null, ActorUserId: PM, SyncDeliverableStatus: 0,
  });
  await move(kdA.KeyDeliverableId, done, PM);
  ok((await status(kdA.KeyDeliverableId)) === "In Progress", "a board with sync off leaves the deliverable alone");

  // ---- flow metrics ---------------------------------------------------------------------------
  const sprint = await one("usp_BoardSprint_Create", {
    BoardId: B, Name: `${stamp} sprint`, StartDate: d(-3), EndDate: d(4), ActorUserId: PM,
  });
  const open = await one("usp_BoardCard_Create", {
    BoardId: B, BoardColumnId: todo.BoardColumnId, BoardSprintId: sprint.BoardSprintId,
    Title: `${stamp} open`, StoryPoints: 3, ActorUserId: PM,
  });
  const [stats, weeks, aging, burn] = await exec("usp_Board_GetMetrics", { ActorUserId: VIEWER, BoardId: B });
  ok(stats.length === 1 && stats[0].LeadTimeP50 !== null && stats[0].CycleTimeP85 !== null, "lead and cycle times are measured");
  ok(weeks.reduce((n, w) => n + w.Completed, 0) === 2, "both finished cards count in their week");
  ok(aging.some((r) => r.BoardCardId === open.BoardCardId) &&
    !aging.some((r) => r.BoardCardId === b), "only unfinished cards are aging");
  const days = burn.filter((r) => r.SprintId === sprint.BoardSprintId);
  ok(days.length === 8 && Number(days[0].IdealRemaining) === 3, "a sprint burns down day by day from its points");
  ok(days[0].Remaining === 3 && days[days.length - 1].Remaining === null, "a day still to come has no remaining yet");
  await expectCode(50004, "a range that ends before it starts is refused", () =>
    exec("usp_Board_GetMetrics", { ActorUserId: PM, BoardId: B, From: d(0), To: d(-1) }));
  await expectCode(50004, "a range over two years is refused", () =>
    exec("usp_Board_GetMetrics", { ActorUserId: PM, BoardId: B, From: d(-800), To: d(0) }));
  const hidden = await one("usp_Board_Create", {
    ProjectId: P3, Name: `${stamp} hidden`, Description: null, ColumnsJson: COLUMNS, ActorUserId: PM,
  });
  await expectCode(50003, "a non-member reads no metrics", () =>
    exec("usp_Board_GetMetrics", { ActorUserId: CONTRIB, BoardId: hidden.BoardId }));

  // ---- who has a record open -------------------------------------------------------------------
  const wb = await one("usp_Whiteboard_Create", { ProjectId: P1, Name: `${stamp} wb`, ActorUserId: PM });
  const beat = async (actor, clientId, mode, entity = "whiteboard", id = wb.WhiteboardId) =>
    (await exec("usp_EditSession_Heartbeat", { ActorUserId: actor, EntityName: entity, EntityId: id, ClientId: clientId, Mode: mode }))[0];
  const tab1 = crypto.randomUUID();
  const tab2 = crypto.randomUUID();
  let present = await beat(CONTRIB, tab1, "edit");
  ok(present.length === 1 && present[0].UserId === CONTRIB && present[0].Mode === "edit", "a heartbeat lists the actor");
  present = await beat(VIEWER, crypto.randomUUID(), "view");
  ok(present.length === 2 && present.find((p) => p.UserId === CONTRIB).Mode === "edit", "another reader sees who is editing");
  ok(present.every((p) => !Object.keys(p).some((k) => /mail/i.test(k))), "and never an email address");
  await beat(CONTRIB, tab2, "view");
  present = await beat(VIEWER, crypto.randomUUID(), "view");
  ok(present.filter((p) => p.UserId === CONTRIB).length === 1, "two tabs of one person show once");
  const notMine = await one("usp_EditSession_Release", { ActorUserId: VIEWER, EntityName: "whiteboard", EntityId: wb.WhiteboardId, ClientId: tab2 });
  ok(notMine.Released === false, "nobody releases another person's tab");
  const released = await one("usp_EditSession_Release", { ActorUserId: CONTRIB, EntityName: "whiteboard", EntityId: wb.WhiteboardId, ClientId: tab1 });
  ok(released.Released === true, "the owner releases their tab");
  present = await beat(VIEWER, crypto.randomUUID(), "view");
  ok(present.find((p) => p.UserId === CONTRIB).Mode === "view", "the remaining tab only views");
  await one("usp_EditSession_Release", { ActorUserId: CONTRIB, EntityName: "whiteboard", EntityId: wb.WhiteboardId, ClientId: tab2 });
  present = await beat(VIEWER, crypto.randomUUID(), "view");
  ok(!present.some((p) => p.UserId === CONTRIB), "a person whose tabs are all released drops off");
  await expectCode(50004, "an unknown record kind is refused", () => beat(PM, crypto.randomUUID(), "view", "risk-issue"));
  await expectCode(50004, "an unknown mode is refused", () => beat(PM, crypto.randomUUID(), "own"));
  const internalMeeting = await one("usp_Meeting_Create", {
    ProjectId: P2, Subject: `${stamp} internal`, VisibilityScope: "Internal", ActorUserId: PM,
  });
  await expectCode(50001, "an external member never learns who has an Internal meeting open", () =>
    beat(CONTRIB, crypto.randomUUID(), "view", "meeting", internalMeeting.MeetingId));
  const p3Board = await one("usp_Whiteboard_Create", { ProjectId: P3, Name: `${stamp} p3`, ActorUserId: PM });
  await expectCode(50003, "a non-member cannot join a whiteboard", () =>
    beat(CONTRIB, crypto.randomUUID(), "view", "whiteboard", p3Board.WhiteboardId));

  console.log(`${passes} passed, ${failures} failed`);
  await pool.close();
  process.exit(failures ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(2);
});
