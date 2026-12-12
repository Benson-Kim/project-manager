// Behaviour checks for page templates the user owns (ADR-0093). The risk is a leak or a silent
// widening: someone else's personal template listed or changed, a shared template written by a
// person who does not manage its project, a project's templates read by a non-member or by a member
// whose notes are hidden from them, two templates of one name in one scope, a stale save landing,
// or one person's hidden starters changing another person's menu.
//
// Runs against the seeded database in the CI db-apply job (E2E_SEED=1: users 1 admin, 3 e2e-pm,
// 4 e2e-contributor, 5 e2e-viewer) and locally: node db/tests/note-page-template-procs.cjs.
// Leaves rows behind, so never point it at a real database.
// Env: DB_SERVER, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME (DB_NAME must be set; .env fills the rest).
require("./support/test-env.cjs");
const sql = require("mssql");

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
const overrides = (projectId, userId, list) =>
  exec("usp_ProjectPermission_Set", {
    ProjectId: projectId, UserId: userId, OverridesJson: JSON.stringify(list), ActorUserId: PM,
  });

const template = (actor, name, extra = {}) => ({
  ActorUserId: actor,
  Name: name,
  Description: "Agenda, notes and actions",
  Title: "Meeting {{today}}",
  FontFamily: "font-serif",
  FontSize: "16px",
  Html: "<h2>Agenda</h2><p>{{projectName}}</p>",
  ...extra,
});
const list = async (actor, projectId = null) => {
  const [templates, hidden] = await exec("usp_NotePageTemplate_List", { ActorUserId: actor, ProjectId: projectId });
  return { templates, hidden: hidden.map((h) => h.StarterKey) };
};
const has = (rows, id) => rows.some((t) => t.NotePageTemplateId === id);

(async () => {
  pool = await sql.connect({
    server: process.env.DB_SERVER || "localhost",
    port: Number(process.env.DB_PORT || 1433),
    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    options: { trustServerCertificate: true, encrypt: true },
  });
  const stamp = `npt-${Date.now().toString(36)}`;

  // P1: Manager, Contributor and Viewer. P2: the PM only.
  const P1 = await project(`${stamp}-p1`);
  const P2 = await project(`${stamp}-p2`);
  await members(P1, [
    { role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" },
    { role: "Team member", personName: "c", userId: CONTRIB, accessLevel: "Contributor" },
    { role: "Team member", personName: "v", userId: VIEWER, accessLevel: "Viewer" },
  ]);

  // ---- personal scope --------------------------------------------------------------------------
  const mine = await one("usp_NotePageTemplate_Create", template(CONTRIB, `  ${stamp} mine  `));
  ok(mine.ProjectId === null && mine.OwnerUserId === CONTRIB && mine.CanEdit === true,
    "a personal template belongs to its owner");
  ok(mine.Name === `${stamp} mine`, "the name is trimmed");
  ok(mine.Title === "Meeting {{today}}" && mine.Html.includes("{{projectName}}"),
    "placeholders are stored as typed");
  ok(mine.FontFamily === "font-serif" && mine.FontSize === "16px", "the typeface and size are kept");
  ok(has((await list(CONTRIB)).templates, mine.NotePageTemplateId), "its owner lists it on a page with no project");
  ok(has((await list(CONTRIB, P1)).templates, mine.NotePageTemplateId), "and on a project's page");
  ok(!has((await list(VIEWER, P1)).templates, mine.NotePageTemplateId), "nobody else lists it");
  await expectCode(50005, "a personal name is unique to its owner", () =>
    exec("usp_NotePageTemplate_Create", template(CONTRIB, `${stamp} mine`)));
  const theirs = await one("usp_NotePageTemplate_Create", template(VIEWER, `${stamp} mine`));
  ok(theirs.NotePageTemplateId !== mine.NotePageTemplateId, "another person may use the same name");
  await expectCode(50001, "nobody else edits it", () =>
    exec("usp_NotePageTemplate_Update", {
      ...template(VIEWER, "x"), NotePageTemplateId: mine.NotePageTemplateId, RowVer: mine.RowVer,
    }));
  await expectCode(50001, "nobody else deletes it", () =>
    exec("usp_NotePageTemplate_Delete", {
      ActorUserId: VIEWER, NotePageTemplateId: mine.NotePageTemplateId, RowVer: mine.RowVer,
    }));

  // ---- the fields ------------------------------------------------------------------------------
  await expectCode(50004, "a blank name is refused", () =>
    exec("usp_NotePageTemplate_Create", template(CONTRIB, "   ")));
  await expectCode(50004, "a name over 120 characters is refused, not cut short", () =>
    exec("usp_NotePageTemplate_Create", template(CONTRIB, "n".repeat(121))));
  await expectCode(50004, "a description over 300 characters is refused", () =>
    exec("usp_NotePageTemplate_Create", template(CONTRIB, `${stamp} long`, { Description: "d".repeat(301) })));
  await expectCode(50004, "a page title over 200 characters is refused", () =>
    exec("usp_NotePageTemplate_Create", template(CONTRIB, `${stamp} long`, { Title: "t".repeat(201) })));
  await expectCode(50004, "a typeface the page does not offer is refused", () =>
    exec("usp_NotePageTemplate_Create", template(CONTRIB, `${stamp} font`, { FontFamily: "comic" })));
  await expectCode(50004, "a text size the page does not offer is refused", () =>
    exec("usp_NotePageTemplate_Create", template(CONTRIB, `${stamp} size`, { FontSize: "99px" })));
  await expectCode(50004, "a body over 100000 characters is refused", () =>
    exec("usp_NotePageTemplate_Create", template(CONTRIB, `${stamp} big`, { Html: `<p>${"x".repeat(100000)}</p>` })));
  const bare = await one("usp_NotePageTemplate_Create", template(CONTRIB, `${stamp} bare`, {
    Description: "  ", Title: null, Html: "",
  }));
  ok(bare.Description === null && bare.Title === null && bare.Html === "", "a template may be only a typeface");

  // ---- shared scope ----------------------------------------------------------------------------
  await expectCode(50003, "a contributor cannot share a template with the project", () =>
    exec("usp_NotePageTemplate_Create", template(CONTRIB, `${stamp} team`, { ProjectId: P1 })));
  await expectCode(50003, "a stranger cannot share a template with a project they are not on", () =>
    exec("usp_NotePageTemplate_Create", template(CONTRIB, `${stamp} team`, { ProjectId: P2 })));
  await expectCode(50001, "nor with a project that does not exist", () =>
    exec("usp_NotePageTemplate_Create", template(PM, `${stamp} team`, { ProjectId: -1 })));
  const shared = await one("usp_NotePageTemplate_Create", template(PM, `${stamp} team`, { ProjectId: P1 }));
  ok(shared.ProjectId === P1 && shared.CanEdit === true, "a manager shares a template with the project");
  await expectCode(50005, "a shared name is unique in its project", () =>
    exec("usp_NotePageTemplate_Create", template(PM, `${stamp} team`, { ProjectId: P1 })));
  const personalTwin = await one("usp_NotePageTemplate_Create", template(PM, `${stamp} team`));
  ok(personalTwin.ProjectId === null, "the same name may be personal beside a shared one");
  const seen = (await list(VIEWER, P1)).templates.find((t) => t.NotePageTemplateId === shared.NotePageTemplateId);
  ok(seen && seen.CanEdit === false, "a viewer lists a shared template and cannot edit it");
  ok(!has((await list(VIEWER)).templates, shared.NotePageTemplateId), "a page with no project lists no shared template");
  await expectCode(50003, "a stranger cannot list another project's templates", () =>
    exec("usp_NotePageTemplate_List", { ActorUserId: CONTRIB, ProjectId: P2 }));
  await expectCode(50003, "a contributor cannot change a shared template", () =>
    exec("usp_NotePageTemplate_Update", {
      ...template(CONTRIB, "x"), NotePageTemplateId: shared.NotePageTemplateId, RowVer: shared.RowVer,
    }));
  await expectCode(50003, "a viewer cannot delete a shared template", () =>
    exec("usp_NotePageTemplate_Delete", {
      ActorUserId: VIEWER, NotePageTemplateId: shared.NotePageTemplateId, RowVer: shared.RowVer,
    }));

  await overrides(P1, VIEWER, [{ module: "notes", verb: "read", allowed: false }]);
  await expectCode(50003, "a member whose notes are hidden cannot list the project's templates", () =>
    exec("usp_NotePageTemplate_List", { ActorUserId: VIEWER, ProjectId: P1 }));
  await overrides(P1, VIEWER, []);

  // ---- row versions ----------------------------------------------------------------------------
  const renamed = await one("usp_NotePageTemplate_Update", {
    ...template(PM, `${stamp} team v2`, { Html: "<h2>Decisions</h2>" }),
    NotePageTemplateId: shared.NotePageTemplateId, RowVer: shared.RowVer,
  });
  ok(renamed.Name === `${stamp} team v2` && renamed.Html === "<h2>Decisions</h2>", "a manager updates it");
  ok(renamed.RowVer !== shared.RowVer, "and the version moves");
  await expectCode(50002, "a stale update is refused", () =>
    exec("usp_NotePageTemplate_Update", {
      ...template(PM, `${stamp} team v3`), NotePageTemplateId: shared.NotePageTemplateId, RowVer: shared.RowVer,
    }));
  await expectCode(50002, "a stale delete is refused", () =>
    exec("usp_NotePageTemplate_Delete", {
      ActorUserId: PM, NotePageTemplateId: shared.NotePageTemplateId, RowVer: shared.RowVer,
    }));
  await expectCode(50005, "a rename onto another name in the scope is refused", () =>
    exec("usp_NotePageTemplate_Update", {
      ...template(CONTRIB, `${stamp} bare`), NotePageTemplateId: mine.NotePageTemplateId, RowVer: mine.RowVer,
    }));
  await exec("usp_NotePageTemplate_Delete", {
    ActorUserId: PM, NotePageTemplateId: shared.NotePageTemplateId, RowVer: renamed.RowVer,
  });
  ok(!has((await list(PM, P1)).templates, shared.NotePageTemplateId), "a deleted template leaves the list");

  // ---- quota -----------------------------------------------------------------------------------
  // The project is new on every run, so its shared scope starts empty.
  const inScope = (await list(PM, P1)).templates.filter((t) => t.ProjectId === P1).length;
  for (let i = inScope; i < 100; i += 1) {
    await exec("usp_NotePageTemplate_Create", template(PM, `${stamp} q${i}`, { ProjectId: P1 }));
  }
  await expectCode(50006, "a scope holds at most 100 templates", () =>
    exec("usp_NotePageTemplate_Create", template(PM, `${stamp} one too many`, { ProjectId: P1 })));
  ok(!!(await one("usp_NotePageTemplate_Create", template(PM, `${stamp} one too many`))),
    "the limit is per scope: a personal template still saves");

  // ---- hidden starters -------------------------------------------------------------------------
  const hidden = (await exec("usp_NotePageTemplate_SetStarterHidden", {
    ActorUserId: CONTRIB, StarterKey: "decision-record", Hidden: 1,
  }))[0].map((h) => h.StarterKey);
  ok(hidden.includes("decision-record"), "a person hides a starter");
  ok((await list(CONTRIB, P1)).hidden.includes("decision-record"), "and it stays hidden in their list");
  const again = (await exec("usp_NotePageTemplate_SetStarterHidden", {
    ActorUserId: CONTRIB, StarterKey: "decision-record", Hidden: 1,
  }))[0];
  ok(again.filter((h) => h.StarterKey === "decision-record").length === 1, "hiding twice keeps one mark");
  ok(!(await list(VIEWER)).hidden.includes("decision-record"), "another person's menu is not changed");
  await expectCode(50004, "a key that is not a starter's shape is refused", () =>
    exec("usp_NotePageTemplate_SetStarterHidden", { ActorUserId: CONTRIB, StarterKey: "Decision Record", Hidden: 1 }));
  await expectCode(50004, "an over-long key is refused", () =>
    exec("usp_NotePageTemplate_SetStarterHidden", { ActorUserId: CONTRIB, StarterKey: "k".repeat(41), Hidden: 1 }));
  const shown = (await exec("usp_NotePageTemplate_SetStarterHidden", {
    ActorUserId: CONTRIB, StarterKey: "decision-record", Hidden: 0,
  }))[0].map((h) => h.StarterKey);
  ok(!shown.includes("decision-record"), "a hidden starter is shown again");

  console.log(`${passes} passed, ${failures} failed`);
  await pool.close();
  process.exit(failures ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(2);
});
