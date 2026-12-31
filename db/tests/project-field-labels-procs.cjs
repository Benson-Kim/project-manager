// Behaviour checks for the names of the four built-in project fields: who may rename,
// all four saved together or not at all, swaps, the row versions, names unique ignoring case, the
// input refused, the original name stored as no row, projects left untouched, and one audit row per
// name that changed. Runs against the seeded database in the CI db-apply job (E2E_SEED=1: users
// 1 admin, 3 e2e-pm) and locally: node db/tests/project-field-labels-procs.cjs.
// Renames the installation's fields and clears the names afterwards, and creates throwaway accounts
// and projects, so never point it at a real database.
// Env: DB_SERVER, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME (DB_NAME must be set; .env fills the rest).
const { exec, expectCode, ok, one, run } = require("./support/harness.cjs");
const { openAuditTrail } = require("./support/audit-trail.cjs");

const ADMIN = 1;
const PM = 3;
const KEYS = ["DO", "DA", "DAS", "A1"];
const BUILT_IN = JSON.stringify(KEYS.map((key) => ({ key, name: key })));
const ENTITY = "app.ProjectFieldLabel";

const list = async (actor = PM) => {
  const [rows] = await exec("usp_ProjectFieldLabel_List", { ActorUserId: actor });
  return new Map(rows.map((r) => [r.FieldKey, { label: r.Label, rowVer: Number(r.RowVer) }]));
};

/** The four fields as a person who loaded `seen` sends them, with `names` typed over it. */
const fields = (seen, names = {}) =>
  KEYS.map((key) => ({
    fieldKey: key,
    label: key in names ? names[key] : (seen.get(key)?.label ?? null),
    rowVer: seen.get(key)?.rowVer ?? null,
  }));
const send = (rows, actor = PM) =>
  exec("usp_ProjectFieldLabel_Save", {
    LabelsJson: JSON.stringify(rows), BuiltInJson: BUILT_IN, ActorUserId: actor,
  });
const save = async (names, actor = PM) => send(fields(await list(), names), actor);
const labels = async () =>
  JSON.stringify(Object.fromEntries([...(await list())].map(([k, v]) => [k, v.label]).sort()));
const expectLabels = async (wanted, what) =>
  ok((await labels()) === JSON.stringify(Object.fromEntries(Object.entries(wanted).sort())),
    `${what}: got ${await labels()}`);

const clear = () => save({ DO: null, DA: null, DAS: null, A1: null }, ADMIN);

run(async () => {
  await clear();
  const audit = await openAuditTrail(exec);
  const rowsFor = async (key) => (await audit.of(ENTITY, key, { withJson: true }));

  const project = await one("usp_Project_Create", {
    ProjectName: `field-names-${Date.now()}`, A1: 1, DA: 0, DAS: 1, DO: 0,
    PurchaseEquipment: 0, SimilarProject: 0, ActorUserId: PM,
  });
  const flags = async () => {
    const row = await one("usp_Project_GetById", { ProjectId: project.ProjectId, ActorUserId: PM });
    return JSON.stringify([row.DO, row.DA, row.DAS, row.A1, Number(row.RowVer)]);
  };
  const before = await flags();

  // ---- who may rename ---------------------------------------------------------------------------
  const [roles] = await exec("usp_Role_List", {});
  const stranger = await one("usp_User_Create", {
    Username: `fld${Date.now().toString(36)}`, PasswordHash: "placeholder-not-a-hash",
    DisplayName: "field names", Email: null, RoleId: roles.find((r) => r.Name === "User").RoleId,
    MustChangePassword: true, ActorUserId: ADMIN,
  });
  await expectCode(50003, "someone who manages no project is refused", () =>
    save({ DO: "x" }, stranger.UserId), "rename these fields");
  await exec("usp_ProjectAssignee_Set", {
    ProjectId: project.ProjectId, ActorUserId: PM,
    AssigneesJson: JSON.stringify([
      { role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" },
      { role: "Team member", personName: "c", userId: stranger.UserId, accessLevel: "Contributor" },
    ]),
  });
  await expectCode(50003, "a Contributor is refused", () => save({ DO: "x" }, stranger.UserId));
  ok((await list(stranger.UserId)).size === 0, "but reads the names, and a refusal saved none");
  await save({ DO: "By an admin" }, ADMIN);
  await expectLabels({ DO: "By an admin" }, "an Admin may rename");

  // ---- a save, and a name equal to the original ---------------------------------------------------
  await save({ DO: "  Design office  ", DA: "DA", A1: "First level" });
  await expectLabels({ DO: "Design office", A1: "First level" },
    "names are trimmed and the original name is stored as no row");

  // ---- unchanged names write nothing --------------------------------------------------------------
  const unchanged = await list();
  const auditCount = await audit.count(ENTITY);
  await save({});
  ok((await audit.count(ENTITY)) === auditCount, "saving without a change audits nothing");
  ok((await list()).get("DO").rowVer === unchanged.get("DO").rowVer, "and moves no version");

  // ---- a swap in one save -------------------------------------------------------------------------
  await save({ DO: "First level", A1: "Design office" });
  await expectLabels({ DO: "First level", A1: "Design office" }, "two names swap in one save");
  await save({ DO: "DA", DA: "DO" });
  await expectLabels({ DO: "DA", DA: "DO", A1: "Design office" }, "original names swap too");

  // ---- stale versions -----------------------------------------------------------------------------
  const seen = await list();
  await save({ A1: "Changed by someone" });
  await expectCode(50002, "a stale version of an untouched field", () =>
    send(fields(seen, { DO: "Mine" })), "CONFLICT");
  const beforeAdd = await list();
  await save({ DAS: "Added meanwhile" });
  await expectCode(50002, "a name someone added meanwhile", () => send(fields(beforeAdd, { DO: "Mine" })));
  const beforeRemove = await list();
  await save({ DAS: null });
  await expectCode(50002, "a name someone removed meanwhile", () => send(fields(beforeRemove, { DO: "Mine" })));
  await expectLabels({ DO: "DA", DA: "DO", A1: "Changed by someone" }, "a conflict saves nothing");

  // ---- duplicates, ignoring case ------------------------------------------------------------------
  await expectCode(50004, "two names alike", () => save({ DO: "Alike", DA: "ALIKE" }), "different name");
  await expectCode(50004, "a name equal to another field's original", () => save({ DO: "das" }), "different name");
  await expectCode(50004, "going back to an original that another field uses", async () => {
    await save({ DO: "Kept", DA: "DO" });
    await save({ DO: null });
  }, "different name");
  await expectLabels({ DO: "Kept", DA: "DO", A1: "Changed by someone" }, "a refused save changes nothing");

  // ---- the input refused --------------------------------------------------------------------------
  const now = await list();
  await expectCode(50004, "a blank name", () => send(fields(now, { DO: "   " })), "characters");
  await expectCode(50004, "a name of 81 characters", () => send(fields(now, { DO: "x".repeat(81) })), "characters");
  await expectCode(50004, "a very long name is refused, not cut short", () =>
    send(fields(now, { DO: "x".repeat(5000) })), "characters");
  await expectCode(50004, "an unknown field", () =>
    send(fields(now).map((f) => (f.fieldKey === "DO" ? { ...f, fieldKey: "ProjectName" } : f))), "once");
  await expectCode(50004, "a field named twice", () =>
    send(fields(now).map((f) => (f.fieldKey === "DA" ? { ...f, fieldKey: "DO" } : f))), "once");
  await expectCode(50004, "a field left out", () => send(fields(now).slice(1)), "once");
  await expectCode(50004, "not an array", () => send({ fieldKey: "DO" }), "JSON array");
  await save({ DO: "x".repeat(80) });
  ok((await list()).get("DO").label.length === 80, "80 characters fit");

  // ---- back to the original names ------------------------------------------------------------------
  await clear();
  ok((await list()).size === 0, "clearing removes the rows");
  ok((await flags()) === before, "no project's values or version moved");

  const account = await one("usp_User_GetById", { UserId: stranger.UserId, ActorUserId: ADMIN });
  await exec("usp_User_Deactivate", { UserId: stranger.UserId, RowVer: account.RowVer, ActorUserId: ADMIN });

  // ---- audit --------------------------------------------------------------------------------------
  const das = await rowsFor("DAS");
  ok(das.length === 2, `one row for each change of DAS (got ${das.length})`);
  const [added, removed] = das;
  ok(added.Action === "Rename" && JSON.parse(added.BeforeJson).label === null
    && JSON.parse(added.AfterJson).label === "Added meanwhile", "the audit keeps the new name");
  ok(JSON.parse(removed.BeforeJson).label === "Added meanwhile"
    && JSON.parse(removed.AfterJson).label === null, "and the name that was removed");
}, async () => {
  await clear();
});
