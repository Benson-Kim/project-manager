// Behaviour checks for the shared space — the records that belong to no project (migrations 109,
// 110). Whiteboards and the to-do and daily activity column names live in a space: one project, or
// the shared space. This suite proves the two never leak into each other, that the shared space
// takes the levels ADR-0021 gives it, and that a cell cannot name a column from another space —
// the key that migration 110 moved onto ProjectKey, because a composite foreign key is not checked
// at all when one of its columns is NULL. Runs against the seeded database in the CI db-apply job
// (E2E_SEED=1: users 1 admin, 3 e2e-pm, 4 e2e-contributor) and locally:
// node db/tests/projectless-space-procs.cjs. Creates throwaway projects and rows, so never point
// it at a real database.
// Env: DB_SERVER, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME (DB_NAME must be set; .env fills the rest).
require("./support/test-env.cjs");
const sql = require("mssql");

const ADMIN = 1;
const PM = 3;
const CONTRIB = 4;
const TODO_BUILT_IN = JSON.stringify([
  { key: "TodoItem", name: "To-do item" },
  { key: "Assignee", name: "Assignee" },
]);
let pool;
let failures = 0;
let passes = 0;

async function exec(proc, params) {
  const req = pool.request();
  for (const [k, v] of Object.entries(params)) {
    if (k.endsWith("Json")) req.input(k, sql.NVarChar(sql.MAX), v);
    else req.input(k, v);
  }
  return (await req.execute(proc)).recordsets;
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
  const [[row]] = await exec("usp_Project_Create", {
    ProjectName: name,
    A1: 0,
    DA: 0,
    DAS: 0,
    DO: 0,
    PurchaseEquipment: 0,
    SimilarProject: 0,
    ActorUserId: PM,
  });
  return row.ProjectId;
}

const board = async (projectId, name, actor = PM) =>
  (await exec("usp_Whiteboard_Create", { ProjectId: projectId, Name: name, ActorUserId: actor }))[0][0];
const boards = async (projectId, actor = PM) =>
  (await exec("usp_Whiteboard_List", { ProjectId: projectId, ActorUserId: actor }))[0];

const todo = async (projectId, name, actor = PM) =>
  (await exec("usp_TodoItem_Create", { ProjectId: projectId, TodoItem: name, ActorUserId: actor }))[0][0];
const addColumn = async (projectId, name, actor = PM) =>
  (
    await exec("usp_TodoItemColumn_Create", {
      ProjectId: projectId,
      Name: name,
      Kind: "text",
      BuiltInJson: TODO_BUILT_IN,
      ActorUserId: actor,
    })
  )[0][0];
const setCell = async (todoId, columnId, value, rowVer, actor = PM) =>
  (
    await exec("usp_TodoItemCell_Set", {
      TodoItemId: todoId,
      TodoItemColumnId: columnId,
      Value: value,
      RowVer: rowVer,
      ActorUserId: actor,
    })
  )[0][0];

const setLabel = async (projectId, key, label, rowVer, actor = PM) =>
  (
    await exec("usp_DailyActivityLabel_Set", {
      ProjectId: projectId,
      ColumnKey: key,
      Label: label,
      RowVer: rowVer,
      BuiltInJson: JSON.stringify([{ key: "Requester", name: "Requester" }]),
      ActorUserId: actor,
    })
  )[0][0];
const labels = async (projectId, actor = PM) =>
  (await exec("usp_DailyActivityLabel_List", { ProjectId: projectId, ActorUserId: actor }))[0];

(async () => {
  pool = await sql.connect({
    server: process.env.DB_SERVER || "localhost",
    port: Number(process.env.DB_PORT || 1433),
    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    options: { trustServerCertificate: true, encrypt: true },
    requestTimeout: 300000,
  });
  const stamp = Date.now();
  const P = await project(`shared-space-${stamp}`);
  await exec("usp_ProjectAssignee_Set", {
    ProjectId: P,
    AssigneesJson: JSON.stringify([
      { role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" },
      { role: "Team member", personName: "c", userId: CONTRIB, accessLevel: "Contributor" },
    ]),
    ActorUserId: PM,
  });

  // --- whiteboards: two spaces, never one ---------------------------------
  const shared = await board(null, `Shared ${stamp}`);
  const inProject = await board(P, `Project ${stamp}`);
  const sharedNames = (await boards(null)).map((r) => r.WhiteboardId);
  const projectNames = (await boards(P)).map((r) => r.WhiteboardId);
  ok(sharedNames.includes(shared.WhiteboardId), "the shared list holds the whiteboard with no project");
  ok(!sharedNames.includes(inProject.WhiteboardId), "the shared list leaves a project's whiteboard out");
  ok(projectNames.includes(inProject.WhiteboardId), "the project's list holds its own whiteboard");
  ok(!projectNames.includes(shared.WhiteboardId), "the project's list leaves the shared whiteboard out");

  // One name may be used once per space, and the same name in two spaces is no clash.
  await expectCode(50005, "a second shared whiteboard with that name", () =>
    board(null, `Shared ${stamp}`),
  );
  const twin = await board(P, `Shared ${stamp}`);
  ok(twin.WhiteboardId > 0, "a project may use a name the shared space already uses");

  // Every active user may write in the shared space; deleting needs Manager (Admin).
  const byContributor = await board(null, `Contributor ${stamp}`, CONTRIB);
  ok(byContributor.WhiteboardId > 0, "any user adds a whiteboard to the shared space");
  await expectCode(50003, "a contributor deleting a shared whiteboard", () =>
    exec("usp_Whiteboard_Delete", {
      WhiteboardId: byContributor.WhiteboardId,
      RowVer: byContributor.RowVer,
      ActorUserId: CONTRIB,
    }),
  );
  await exec("usp_Whiteboard_Delete", {
    WhiteboardId: byContributor.WhiteboardId,
    RowVer: byContributor.RowVer,
    ActorUserId: ADMIN,
  });
  ok(
    !(await boards(null)).some((r) => r.WhiteboardId === byContributor.WhiteboardId),
    "an administrator deletes it, and the shared list drops it",
  );

  // --- column names: renaming one space never renames another -------------
  const before = (await labels(P)).length;
  // The shared space may already carry a name for this column; keep its version either way.
  const already = (await labels(null)).find((r) => r.ColumnKey === "Requester");
  await setLabel(null, "Requester", `Asked by ${stamp}`, already ? already.RowVer : null);
  ok(
    (await labels(null)).some((r) => r.Label === `Asked by ${stamp}`),
    "the shared space keeps its own name for a built-in column",
  );
  ok((await labels(P)).length === before, "the project's own names are untouched");

  // --- added columns and their cells: the key holds across spaces ---------
  const sharedColumn = await addColumn(null, `Follow up ${stamp}`);
  const projectColumn = await addColumn(P, `Follow up ${stamp}`);
  ok(
    sharedColumn.TodoItemColumnId !== projectColumn.TodoItemColumnId,
    "one column name serves both spaces, as two columns",
  );

  const loose = await todo(null, `loose ${stamp}`, CONTRIB);
  const owned = await todo(P, `owned ${stamp}`);
  const filled = await setCell(
    loose.TodoItemId,
    sharedColumn.TodoItemColumnId,
    "ring back",
    loose.RowVer,
    CONTRIB,
  );
  ok(
    JSON.parse(filled.CustomCellsJson).some((c) => c.text === "ring back"),
    "a to-do with no project fills a cell in the shared space's column",
  );
  await expectCode(50001, "a to-do with no project in a project's column", () =>
    setCell(loose.TodoItemId, projectColumn.TodoItemColumnId, "no", filled.RowVer, CONTRIB),
  );
  await expectCode(50001, "a project's to-do in the shared space's column", () =>
    setCell(owned.TodoItemId, sharedColumn.TodoItemColumnId, "no", owned.RowVer),
  );

  await pool.close();
  console.log(`${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
