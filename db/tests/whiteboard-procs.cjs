// Behaviour checks for the whiteboard procs (migration 086): create, list, read, rename, save and
// delete; the access level each needs; a project's whiteboards kept from members of other projects;
// versions on every write; the JSON checks and size cap on a saved scene; and names or scene text
// shaped like SQL stored as plain text. Runs against the seeded database in the CI db-apply job
// (E2E_SEED=1: users 1 admin, 3 e2e-pm, 4 e2e-contributor, 5 e2e-viewer) and locally:
// node db/tests/whiteboard-procs.cjs. Creates throwaway projects and leaves soft-deleted rows
// behind, so never point it at a real database.
// Env: DB_SERVER, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME (DB_NAME must be set; .env fills the rest).
const { exec, expectCode, ok, query, run } = require("./support/harness.cjs");
const { openAuditTrail } = require("./support/audit-trail.cjs");
const { randomBytes } = require("crypto");

const ADMIN = 1;
const PM = 3;
const CONTRIB = 4;
const VIEWER = 5;
const CAP = 800000;

async function project(name) {
  const [[row]] = await exec("usp_Project_Create", {
    ProjectName: name, A1: 0, DA: 0, DAS: 0, DO: 0,
    PurchaseEquipment: 0, SimilarProject: 0, ActorUserId: PM,
  });
  return row.ProjectId;
}
const create = async (projectId, name, actor = PM) =>
  (await exec("usp_Whiteboard_Create", { ProjectId: projectId, Name: name, ActorUserId: actor }))[0][0];
const list = async (projectId, actor = PM) =>
  (await exec("usp_Whiteboard_List", { ProjectId: projectId, ActorUserId: actor }))[0];
const get = async (id, actor = PM) =>
  (await exec("usp_Whiteboard_GetById", { WhiteboardId: id, ActorUserId: actor }))[0][0];
const rename = async (id, name, rowVer, actor = PM) =>
  (await exec("usp_Whiteboard_Rename", { WhiteboardId: id, Name: name, RowVer: rowVer, ActorUserId: actor }))[0][0];
const save = async (id, json, rowVer, actor = PM) =>
  (await exec("usp_Whiteboard_Update", { WhiteboardId: id, BoardJson: json, RowVer: rowVer, ActorUserId: actor }))[0][0];
const remove = async (id, rowVer, actor = PM) =>
  (await exec("usp_Whiteboard_Delete", { WhiteboardId: id, RowVer: rowVer, ActorUserId: actor }))[0][0];
let trail;
const audits = (id) => trail.of("app.Whiteboard", id, { withJson: true });

const scene = (label) => JSON.stringify({
  version: 1,
  elements: [
    { id: "r1", type: "rectangle", x: 40, y: 60, width: 160, height: 80, angle: 0, strokeColor: "#1e1e1e" },
    { id: "t1", type: "text", x: 60, y: 90, width: 120, height: 25, angle: 0, text: label, originalText: label },
  ],
  appState: { viewBackgroundColor: "#ffffff" },
});

run(async () => {
  trail = await openAuditTrail(exec);
  const stamp = Date.now();
  const P = await project(`whiteboard-${stamp}`);
  const Q = await project(`whiteboard-q-${stamp}`);
  await exec("usp_ProjectAssignee_Set", {
    ProjectId: P,
    AssigneesJson: JSON.stringify([
      { role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" },
      { role: "Team member", personName: "c", userId: CONTRIB, accessLevel: "Contributor" },
      { role: "Team member", personName: "v", userId: VIEWER, accessLevel: "Viewer" },
    ]),
    ActorUserId: PM,
  });

  // Create and read.
  const a = await create(P, "  Kick-off  ");
  ok(a.Name === "Kick-off", `a name is trimmed, got "${a.Name}"`);
  ok(typeof a.RowVer === "string" || typeof a.RowVer === "number", "create answers with a version");
  const opened = await get(a.WhiteboardId);
  ok(opened.ProjectId === P, "the whiteboard reads back with its project");
  const fresh = JSON.parse(opened.BoardJson);
  ok(fresh.version === 1 && fresh.elements.length === 0, "a new whiteboard is an empty version 1 scene");
  ok(fresh.appState.viewBackgroundColor === "#ffffff", "a new whiteboard has a white background");
  await expectCode(50005, "a second whiteboard with the same name", () => create(P, "kick-off"));
  await expectCode(50004, "a blank name", () => create(P, "   "));
  await expectCode(50004, "a name over 120 characters", () => create(P, "x".repeat(121)));
  const b = await create(P, "Brainstorm", CONTRIB);
  ok((await list(P, VIEWER)).map((r) => r.Name).join() === "Brainstorm,Kick-off", "the list is by name and a viewer reads it");
  ok((await list(P)).every((r) => !("BoardJson" in r)), "the list leaves the scenes out");

  // Access levels.
  await expectCode(50003, "a viewer cannot create", () => create(P, "Viewer's", VIEWER));
  ok((await get(a.WhiteboardId, VIEWER)).WhiteboardId === a.WhiteboardId, "a viewer opens a whiteboard");
  await expectCode(50003, "a viewer cannot save", () => save(a.WhiteboardId, scene("x"), opened.RowVer, VIEWER));
  await expectCode(50003, "a viewer cannot rename", () => rename(a.WhiteboardId, "V", opened.RowVer, VIEWER));
  await expectCode(50003, "a contributor cannot delete", () => remove(b.WhiteboardId, b.RowVer, CONTRIB));

  // Another project's members see nothing here (object-level access on the row's own project).
  await expectCode(50003, "a non-member cannot list", () => list(Q, CONTRIB));
  const q = await create(Q, "Private");
  await expectCode(50003, "a non-member cannot open by id", () => get(q.WhiteboardId, CONTRIB));
  await expectCode(50003, "a non-member cannot save by id", () => save(q.WhiteboardId, scene("x"), q.RowVer, CONTRIB));
  await expectCode(50003, "a non-member cannot rename by id", () => rename(q.WhiteboardId, "Mine", q.RowVer, CONTRIB));
  await expectCode(50003, "a non-member cannot delete by id", () => remove(q.WhiteboardId, q.RowVer, CONTRIB));
  ok((await get(q.WhiteboardId)).Name === "Private", "the other project's whiteboard is untouched");
  await expectCode(50001, "a missing id", () => get(2147483000));

  // Saving the scene.
  const saved = await save(a.WhiteboardId, scene("Agenda"), opened.RowVer, CONTRIB);
  ok(saved.ProjectId === P && saved.RowVer !== opened.RowVer, "a save answers with the project and a new version");
  const reread = JSON.parse((await get(a.WhiteboardId)).BoardJson);
  ok(reread.elements[1].text === "Agenda" && reread.elements[0].type === "rectangle", "the scene reads back whole");
  await expectCode(50002, "a save under a stale version", () => save(a.WhiteboardId, scene("late"), opened.RowVer));
  await expectCode(50004, "a save that is not JSON", () => save(a.WhiteboardId, "not json", saved.RowVer));
  await expectCode(50004, "a save of another scene version", () =>
    save(a.WhiteboardId, JSON.stringify({ version: 2, elements: [] }), saved.RowVer));
  await expectCode(50004, "a save without its elements", () => save(a.WhiteboardId, '{"version":1}', saved.RowVer));
  await expectCode(50004, "a save whose elements are not a list", () =>
    save(a.WhiteboardId, '{"version":1,"elements":{}}', saved.RowVer));
  await expectCode(50004, "a save whose elements are text", () =>
    save(a.WhiteboardId, '{"version":1,"elements":"[]"}', saved.RowVer));
  const huge = JSON.stringify({ version: 1, elements: [], pad: "x".repeat(CAP) });
  await expectCode(50004, `a save over ${CAP} characters`, () => save(a.WhiteboardId, huge, saved.RowVer));
  ok(JSON.parse((await get(a.WhiteboardId)).BoardJson).elements.length === 2, "a refused save changes nothing");
  const rows = await audits(a.WhiteboardId);
  const saveRow = rows.find((r) => r.AfterJson && r.AfterJson.includes('"elements":2'));
  ok(!!saveRow, "a save is audited with its element count");
  ok(rows.every((r) => !(r.AfterJson || "").includes("Agenda")), "the audit log does not copy the scene");

  // Names and scene text shaped like SQL are stored as plain text (parameters only, no dynamic SQL).
  const hostileName = "Plan'); DROP TABLE app.Whiteboard;--";
  const h = await create(P, hostileName);
  ok(h.Name === hostileName, "a name with quotes and SQL is stored as typed");
  ok((await list(P)).some((r) => r.Name === hostileName), "the list reads that name back as typed");
  await expectCode(50005, "the same SQL-shaped name again is a duplicate, not a statement", () => create(P, hostileName));
  const hostileText = "x'; DELETE FROM app.Whiteboard; SELECT N'";
  const hs = await save(h.WhiteboardId, scene(hostileText), h.RowVer);
  ok(JSON.parse((await get(h.WhiteboardId)).BoardJson).elements[1].text === hostileText, "scene text with SQL reads back as typed");
  const second = await rename(h.WhiteboardId, "a' OR '1'='1", hs.RowVer);
  ok(second.Name === "a' OR '1'='1", "a rename with quotes is stored as typed");
  ok((await create(P, "100%_done")).Name === "100%_done", "a name with LIKE wildcards is accepted");
  ok((await create(P, "100X-done")).Name === "100X-done", "and does not clash with a name it would match as a pattern");
  ok((await list(P)).some((r) => r.WhiteboardId === b.WhiteboardId), "the whiteboard table is still there");
  ok((await get(b.WhiteboardId)).Name === "Brainstorm", "other whiteboards are untouched");

  // Rename.
  const renamed = await rename(a.WhiteboardId, "Kick-off v2", saved.RowVer, CONTRIB);
  ok(renamed.Name === "Kick-off v2" && renamed.ProjectId === P, "a contributor renames");
  await expectCode(50002, "a rename under a stale version", () => rename(a.WhiteboardId, "Again", saved.RowVer));
  await expectCode(50005, "a rename onto another whiteboard's name", () => rename(a.WhiteboardId, "Brainstorm", renamed.RowVer));
  ok((await rename(a.WhiteboardId, "Kick-off v2", renamed.RowVer)).Name === "Kick-off v2", "keeping its own name is no clash");

  // Delete.
  const current = await get(a.WhiteboardId);
  await expectCode(50002, "a delete under a stale version", () => remove(a.WhiteboardId, saved.RowVer));
  const gone = await remove(a.WhiteboardId, current.RowVer);
  ok(gone.ProjectId === P, "a manager deletes");
  await expectCode(50001, "a deleted whiteboard cannot be opened", () => get(a.WhiteboardId));
  await expectCode(50001, "a deleted whiteboard cannot be saved", () => save(a.WhiteboardId, scene("x"), current.RowVer));
  ok(!(await list(P)).some((r) => r.WhiteboardId === a.WhiteboardId), "a deleted whiteboard leaves the list");
  ok((await create(P, "Kick-off v2")).Name === "Kick-off v2", "a deleted whiteboard's name can be used again");
  const kinds = (await audits(a.WhiteboardId)).map((r) => r.Action);
  ok(kinds[0] === "Create" && kinds.includes("Update") && kinds[kinds.length - 1] === "Delete", `create, saves, renames and delete are audited, got ${kinds}`);

  // Two editors saving at once: exactly one wins.
  const race = await create(P, `Race ${stamp}`);
  const results = await Promise.allSettled([
    save(race.WhiteboardId, scene("one"), race.RowVer),
    save(race.WhiteboardId, scene("two"), race.RowVer, CONTRIB),
  ]);
  ok(results.filter((r) => r.status === "fulfilled").length === 1, "two saves on one version: one lands");
  ok(results.filter((r) => r.status === "rejected").every((r) => r.reason.number === 50002), "the other gets a conflict");

  await pictures(P, Q, stamp);
  await makerDeletes(P, stamp);
});

const setActive = (userId, active) =>
  query("UPDATE auth.[User] SET IsActive = @Active WHERE UserId = @UserId", { Active: active, UserId: userId });

// A whiteboard with no project may also be deleted by whoever made it; a project's may not.
async function makerDeletes(P, stamp) {
  const shared = await create(null, `Maker ${stamp}`, CONTRIB);
  const id = shared.WhiteboardId;
  ok((await get(id, CONTRIB)).MakerMayDelete === true, "the maker is offered Delete");
  ok((await get(id, PM)).MakerMayDelete === false, "nobody else who is no manager is");
  await expectCode(50003, "another non-manager cannot delete a shared whiteboard", () => remove(id, shared.RowVer, PM));
  await expectCode(50002, "the maker's delete under a stale version", () => remove(id, "1", CONTRIB));

  await setActive(CONTRIB, false);
  try {
    await expectCode(50003, "a maker who lost edit access cannot delete", () => remove(id, shared.RowVer, CONTRIB));
  } finally {
    await setActive(CONTRIB, true);
  }
  ok((await get(id)).WhiteboardId === id, "the refused deletes left it");

  await remove(id, shared.RowVer, CONTRIB);
  await expectCode(50001, "the maker deleted it", () => get(id));
  const last = (await audits(id)).at(-1);
  ok(last.Action === "Delete", `the maker's delete is audited, got ${last.Action}`);

  const others = await create(null, `Maker others ${stamp}`, CONTRIB);
  await remove(others.WhiteboardId, others.RowVer, ADMIN);
  await expectCode(50001, "a manager deletes another's shared whiteboard", () => get(others.WhiteboardId));

  const inProject = await create(P, `Maker in project ${stamp}`, CONTRIB);
  ok((await get(inProject.WhiteboardId, CONTRIB)).MakerMayDelete === false, "a project's whiteboard gives its maker nothing");
  await expectCode(50003, "its maker cannot delete it", () => remove(inProject.WhiteboardId, inProject.RowVer, CONTRIB));

  const moved = await create(null, `Maker moved ${stamp}`, CONTRIB);
  await query("UPDATE app.Whiteboard SET ProjectId = @ProjectId WHERE WhiteboardId = @Id", { ProjectId: P, Id: moved.WhiteboardId });
  const { RowVer } = await get(moved.WhiteboardId);
  await expectCode(50003, "nor once a shared whiteboard belongs to a project", () => remove(moved.WhiteboardId, RowVer, CONTRIB));
}

const MB = 1024 * 1024;
const QUOTA = 100 * MB;
const addPicture = async (id, over = {}, actor = PM) =>
  (await exec("usp_Whiteboard_AddFile", {
    WhiteboardId: id, FileName: "photo.png", ContentType: "image/png", SizeBytes: MB,
    Sha256: "a".repeat(64), StoragePath: `aa/aa/${"a".repeat(64)}`, QuotaBytes: QUOTA, ActorUserId: actor, ...over,
  }))[0][0].FileAttachmentId;
const getPicture = async (fileId, actor = PM) =>
  (await exec("usp_Whiteboard_GetFile", { FileAttachmentId: fileId, ActorUserId: actor }))[0][0];
const listPictures = async (id, actor = PM) =>
  (await exec("usp_Whiteboard_ListFiles", { WhiteboardId: id, ActorUserId: actor }))[0].map((r) => r.FileAttachmentId);
const showing = (id, ...fileIds) => JSON.stringify({
  version: 1,
  elements: fileIds.map((f, i) => ({ id: `p${i}`, type: "image", fileId: `wb-${id}-${f}` })),
  appState: { viewBackgroundColor: "#ffffff" },
});
const saveWith = async (id, json, quota = QUOTA, actor = PM) => {
  const { RowVer } = await get(id, actor);
  return (await exec("usp_Whiteboard_Update", {
    WhiteboardId: id, BoardJson: json, RowVer, ActorUserId: actor, QuotaBytes: quota,
  }))[0][0];
};
const usedBytes = async (id, actor = PM) =>
  Number((await exec("usp_Whiteboard_CanAddFile", { WhiteboardId: id, ActorUserId: actor }))[0][0].UsedBytes);
const pictureRow = async (id, fileId) =>
  (await exec("usp_Whiteboard_ListFiles", { WhiteboardId: id, ActorUserId: PM }))[0]
    .find((r) => r.FileAttachmentId === fileId);
const renamePicture = async (fileId, name, rowVer, actor = PM) =>
  (await exec("usp_Whiteboard_RenameFile", { FileAttachmentId: fileId, FileName: name, RowVer: rowVer, ActorUserId: actor }))[0][0];
const removePicture = (fileId, rowVer, actor = PM) =>
  exec("usp_Whiteboard_RemoveFile", { FileAttachmentId: fileId, RowVer: rowVer, ActorUserId: actor });
const binned = async (projectId, entity) =>
  (await exec("usp_RecycleBin_List", { ProjectId: projectId, EntityName: entity, ActorUserId: PM }))
    .flat()
    .filter((r) => "EntityId" in r)
    .map((r) => Number(r.EntityId));
const restore = (projectId, entity, id, quota = QUOTA) =>
  exec("usp_RecycleBin_Restore", {
    EntityName: entity, EntityId: id, ProjectId: projectId, ActorUserId: PM, QuotaBytes: quota, CollisionPolicy: "refuse",
  });

// The pictures on a whiteboard (migration 164): who may add and see them, and how they follow the drawing.
async function pictures(P, Q, stamp) {
  const board = (await create(P, `Pictures ${stamp}`)).WhiteboardId;
  const first = await addPicture(board, {}, CONTRIB);
  const second = await addPicture(board, { FileName: "second.jpg", ContentType: "image/jpeg" });
  ok((await getPicture(first, VIEWER)).ContentType === "image/png", "a viewer sees a picture");
  await expectCode(50003, "a viewer cannot add a picture", () => addPicture(board, {}, VIEWER));
  await expectCode(50003, "a viewer is refused before an upload", () =>
    exec("usp_Whiteboard_CanAddFile", { WhiteboardId: board, ActorUserId: VIEWER }));
  await expectCode(50004, "a file that is no picture", () => addPicture(board, { ContentType: "application/pdf" }));
  await expectCode(50004, "an SVG", () => addPicture(board, { ContentType: "image/svg+xml" }));
  await expectCode(50004, "a location", () => exec("usp_Whiteboard_AddFile", {
    WhiteboardId: board, FileName: "x", StorageLocation: "https://example.test/x.png", ActorUserId: PM }));
  await expectCode(50006, "a picture over the quota", () => addPicture(board, { QuotaBytes: MB }));
  await expectCode(50001, "a missing whiteboard", () => addPicture(2147483000));

  const hidden = (await create(Q, "Pictures")).WhiteboardId;
  const secret = await addPicture(hidden);
  await expectCode(50003, "a non-member cannot open a picture by id", () => getPicture(secret, CONTRIB));
  await expectCode(50003, "a non-member cannot list pictures", () => listPictures(hidden, CONTRIB));
  await expectCode(50003, "a non-member cannot add one", () => addPicture(hidden, {}, CONTRIB));
  await saveWith(board, showing(hidden, secret), QUOTA, CONTRIB);
  await expectCode(50003, "naming another whiteboard's picture does not open it", () => getPicture(secret, CONTRIB));
  ok((await listPictures(hidden)).join() === String(secret), "nor does it touch that whiteboard's pictures");

  // That save showed neither of this whiteboard's own pictures, so both went; the drawing brings back what it shows.
  ok((await listPictures(board)).length === 0, "pictures the drawing does not show are removed");
  await expectCode(50001, "a removed picture is not served", () => getPicture(first));
  await saveWith(board, showing(board, first, second, first));
  ok((await listPictures(board)).length === 2, "pictures shown again come back");
  await saveWith(board, showing(board, second));
  ok((await listPictures(board)).join() === String(second), "taking one out removes only that one");
  await expectCode(50006, "a picture that comes back still has to fit", () => saveWith(board, showing(board, first, second), MB));
  await expectCode(50004, "and needs a quota to be checked against", () => saveWith(board, showing(board, first, second), null));
  ok((await listPictures(board)).join() === String(second), "a refused save changes no picture");
  await saveWith(board, showing(board, first, second));
  const kinds = (await trail.of("app.FileAttachment", first)).map((r) => r.Action).join();
  ok(kinds === "Create,Delete,Restore,Delete,Restore", `each step is audited, got ${kinds}`);
  ok((await usedBytes(board)) === 2 * MB, "only pictures in use count towards the quota");

  // Deleting the whiteboard takes its pictures; restoring it brings back what it shows.
  await saveWith(board, showing(board, second));
  await remove(board, (await get(board)).RowVer);
  await expectCode(50001, "a deleted whiteboard's picture is not served", () => getPicture(second));
  ok(!(await binned(P, "app.FileAttachment")).includes(second), "its pictures are not listed on their own");
  await restore(P, "app.Whiteboard", board);
  ok((await listPictures(board)).join() === String(second), "a restored whiteboard has its pictures again");
  await expectCode(50004, "a picture is not restored on its own", () => restore(P, "app.FileAttachment", first));

  await removingAndRenaming(board, hidden, secret, stamp);
  await sharedAllowances(stamp);
  await refusedRestore(P, stamp);
  await deletedProject(stamp);
  await keptForRestore(stamp);
  await unreadableDrawings(stamp);
  await deletedUnderUpload(stamp);
  await uploadsBesideSaves(P, stamp);
}

async function removingAndRenaming(board, hidden, secret, stamp) {
  const P = (await get(board)).ProjectId;
  const own = (await create(P, `Renaming ${stamp}`)).WhiteboardId;
  const fileId = await addPicture(own, { FileName: "drawing.png" });
  await saveWith(own, showing(own, fileId));
  const { RowVer } = await pictureRow(own, fileId);
  await expectCode(50003, "a viewer cannot rename a picture", () => renamePicture(fileId, "Mine", RowVer, VIEWER));
  await expectCode(50003, "a viewer cannot remove a picture", () => removePicture(fileId, RowVer, VIEWER));
  const other = await pictureRow(hidden, secret);
  await expectCode(50003, "a non-member cannot rename a picture", () => renamePicture(secret, "Mine", other.RowVer, CONTRIB));
  await expectCode(50003, "a non-member cannot remove a picture", () => removePicture(secret, other.RowVer, CONTRIB));
  ok((await pictureRow(hidden, secret)).FileName === other.FileName, "the other project's picture is untouched");

  const renamed = await renamePicture(fileId, "Plan", RowVer, CONTRIB);
  ok(renamed.FileName === "Plan.png", `a renamed picture keeps its extension, got ${renamed.FileName}`);
  await expectCode(50002, "a rename of a picture under a stale version", () => renamePicture(fileId, "Late", RowVer));
  await expectCode(50002, "a removal of a picture under a stale version", () => removePicture(fileId, RowVer));
  const typed = await renamePicture(fileId, "Final.png", renamed.RowVer);
  ok(typed.FileName === "Final.png", `an extension typed again is not doubled, got ${typed.FileName}`);
  const swapped = await renamePicture(fileId, "Final.jpg", typed.RowVer);
  ok(swapped.FileName === "Final.jpg.png", `another extension does not replace it, got ${swapped.FileName}`);
  await expectCode(50004, "a blank picture name", () => renamePicture(fileId, "  ", swapped.RowVer));

  await removePicture(fileId, swapped.RowVer, CONTRIB);
  await expectCode(50001, "a picture removed by hand is not served", () => getPicture(fileId));
  await saveWith(own, showing(own, fileId));
  ok((await getPicture(fileId)).FileAttachmentId === fileId, "the next save that still shows it brings it back");
}

// A whiteboard with no project: each person's own allowance pays for what they added. Allowances span
// every projectless file a person has, so each quota here is set from what they already use.
async function sharedAllowances(stamp) {
  const shared = (await create(null, `Shared pictures ${stamp}`)).WhiteboardId;
  const filler = (await create(null, `Shared filler ${stamp}`)).WhiteboardId;
  const roomy = 1000 * MB;
  const fillerSize = (await usedBytes(shared, CONTRIB)) + 20 * MB;
  await addPicture(filler, { SizeBytes: fillerSize, QuotaBytes: roomy });

  const pmBefore = await usedBytes(shared);
  const contribBefore = await usedBytes(shared, CONTRIB);
  const theirs = await addPicture(shared, { SizeBytes: 3 * MB, QuotaBytes: roomy }, CONTRIB);
  ok((await usedBytes(shared)) === pmBefore, "another person's picture is not charged to me");
  ok((await usedBytes(shared, CONTRIB)) === contribBefore + 3 * MB, "it is charged to whoever added it");
  const mine = await addPicture(shared, { QuotaBytes: pmBefore + MB });
  await expectCode(50006, "an upload over my own allowance", () =>
    addPicture(shared, { QuotaBytes: contribBefore + 4 * MB - 1 }, CONTRIB));

  await saveWith(shared, showing(shared));
  await saveWith(shared, showing(shared, mine, theirs), roomy, CONTRIB);
  ok((await listPictures(shared)).length === 2, "a shared whiteboard's pictures come back too");

  await saveWith(shared, showing(shared));
  const pm = await usedBytes(shared);
  const contrib = await usedBytes(shared, CONTRIB);
  ok(pm > contrib + 3 * MB, "the saver below is over the quota the other person's picture needs");
  await saveWith(shared, showing(shared, theirs), contrib + 3 * MB);
  ok((await listPictures(shared)).join() === String(theirs), "a picture comes back on its owner's room, not the saver's");

  await saveWith(shared, showing(shared));
  await expectCode(50006, "a picture whose owner has no room, saved by someone who has", () =>
    saveWith(shared, showing(shared, mine, theirs), pm + MB - 1, CONTRIB));
  ok((await listPictures(shared)).length === 0, "and none of that save's pictures comes back");
  await saveWith(shared, showing(shared, mine, theirs), pm + MB, CONTRIB);
  ok((await listPictures(shared)).length === 2, "both come back once each owner has room");

  for (const id of [shared, filler]) await remove(id, (await get(id)).RowVer, ADMIN);
}

async function refusedRestore(P, stamp) {
  const anchor = (await create(P, `Anchor ${stamp}`)).WhiteboardId;
  const board = (await create(P, `Too big ${stamp}`)).WhiteboardId;
  const fileId = await addPicture(board, { SizeBytes: 2 * MB });
  await saveWith(board, showing(board, fileId));
  await remove(board, (await get(board)).RowVer);
  const used = await usedBytes(anchor);
  await expectCode(50006, "a restore whose pictures no longer fit", () =>
    restore(P, "app.Whiteboard", board, used + 2 * MB - 1));
  await expectCode(50001, "the refused whiteboard stays deleted", () => get(board));
  await expectCode(50001, "its picture stays unserved", () => getPicture(fileId));
  ok((await binned(P, "app.Whiteboard")).includes(board), "it is still in the recycle bin");
  ok((await usedBytes(anchor)) === used, "and nothing was charged");
  await restore(P, "app.Whiteboard", board, used + 2 * MB);
  ok((await getPicture(fileId)).FileAttachmentId === fileId, "it restores once there is room");
}

const deletedFlags = async (...ids) => {
  const rows = await query(
    `SELECT FileAttachmentId, IsDeleted FROM app.FileAttachment WHERE FileAttachmentId IN (${ids.map(Number).join()})`,
  );
  return ids.map((id) => Number(rows.find((r) => r.FileAttachmentId === id).IsDeleted)).join();
};

async function deletedProject(stamp) {
  const elsewhere = (await create(await project(`whiteboard-s-${stamp}`), "Kept")).WhiteboardId;
  const kept = await addPicture(elsewhere);
  const shared = (await create(null, `Kept shared ${stamp}`)).WhiteboardId;
  const keptShared = await addPicture(shared);
  const arriving = (await create(null, `Arriving ${stamp}`)).WhiteboardId;
  const unstamped = await addPicture(arriving);
  const R = await project(`whiteboard-r-${stamp}`);
  const board = (await create(R, "Doomed")).WhiteboardId;
  const fileId = await addPicture(board);
  await saveWith(board, showing(board, fileId));
  ok((await getPicture(fileId)).FileAttachmentId === fileId, "the picture is served before its project is deleted");
  await query("UPDATE app.Whiteboard SET ProjectId = @ProjectId WHERE WhiteboardId = @Id", { ProjectId: R, Id: arriving });
  const removed = await addPicture(board);
  await removePicture(removed, (await pictureRow(board, removed)).RowVer);
  const binnedBoard = (await create(R, "Binned")).WhiteboardId;
  const binnedPicture = await addPicture(binnedBoard);
  await saveWith(binnedBoard, showing(binnedBoard, binnedPicture));
  await remove(binnedBoard, (await get(binnedBoard)).RowVer);
  const [[{ RowVer }]] = await exec("usp_Project_GetById", { ProjectId: R, ActorUserId: ADMIN });
  await exec("usp_Project_Delete", { ProjectId: R, RowVer, ActorUserId: ADMIN });
  for (const actor of [PM, ADMIN])
    await expectCode(50001, `a deleted project's picture is not served to user ${actor}`, () => getPicture(fileId, actor));
  await expectCode(50003, "nor can it be listed", () => listPictures(board));
  await expectCode(50003, "nor added to", () => addPicture(board));

  ok((await deletedFlags(fileId, unstamped)) === "1,1", "a deleted project's pictures are deleted with it");
  ok((await deletedFlags(kept, keptShared)) === "0,0", "pictures on another project's and a shared whiteboard stay");
  for (const id of [fileId, unstamped, removed, binnedPicture]) {
    const deletes = (await trail.of("app.FileAttachment", id)).filter((r) => r.Action === "Delete").length;
    ok(deletes === 1, `picture ${id} has one delete audit row, got ${deletes}`);
  }
  await expectCode(50001, "a deleted project's whiteboard cannot be restored", () =>
    restore(R, "app.Whiteboard", binnedBoard));
  await expectCode(50001, "nor its picture", () => restore(R, "app.FileAttachment", fileId));
  ok((await deletedFlags(fileId, binnedPicture)) === "1,1", "so its pictures stay deleted");
  await remove(shared, (await get(shared)).RowVer, ADMIN);
}

const ownPicture = async (board, actor = PM) => {
  const sha = randomBytes(32).toString("hex");
  const id = await addPicture(board, { Sha256: sha, StoragePath: `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}` }, actor);
  return { id, sha };
};
const longAgo = async (boards, pictures) => {
  await query(`UPDATE app.FileAttachment SET DeletedAtUtc = DATEADD(DAY, -40, SYSUTCDATETIME())
               WHERE IsDeleted = 1 AND FileAttachmentId IN (${pictures.map((p) => Number(p.id)).join()})`);
  await query(`UPDATE app.Whiteboard SET DeletedAtUtc = DATEADD(DAY, -40, SYSUTCDATETIME())
               WHERE IsDeleted = 1 AND WhiteboardId IN (${boards.map(Number).join()})`);
};
const retained = async () =>
  new Set((await exec("usp_FileAttachment_ListRetainedSystem", { GraceDays: 30 }))[0].map((r) => r.Sha256));
const deleteProject = async (projectId) => {
  const [[{ RowVer }]] = await exec("usp_Project_GetById", { ProjectId: projectId, ActorUserId: ADMIN });
  await exec("usp_Project_Delete", { ProjectId: projectId, RowVer, ActorUserId: ADMIN });
};

// The file sweep keeps what a restore of a deleted whiteboard would bring back, however old.
async function keptForRestore(stamp) {
  const P = await project(`whiteboard-k-${stamp}`);
  const board = (await create(P, "Binned")).WhiteboardId;
  const shown = await ownPicture(board);
  const gone = await ownPicture(board);
  await saveWith(board, showing(board, shown.id));
  await remove(board, (await get(board)).RowVer);
  const shared = (await create(null, `Kept sweep ${stamp}`)).WhiteboardId;
  const sharedPicture = await ownPicture(shared);
  await saveWith(shared, showing(shared, sharedPicture.id));
  await remove(shared, (await get(shared)).RowVer, ADMIN);
  const doomed = await project(`whiteboard-d-${stamp}`);
  const lost = (await create(doomed, "Lost")).WhiteboardId;
  const lostPicture = await ownPicture(lost);
  await saveWith(lost, showing(lost, lostPicture.id));
  await remove(lost, (await get(lost)).RowVer);
  await deleteProject(doomed);

  await longAgo([board, shared, lost], [shown, gone, sharedPicture, lostPicture]);
  const kept = await retained();
  ok(kept.has(shown.sha), "a long-deleted whiteboard keeps the picture it showed");
  ok(!kept.has(gone.sha), "a picture taken off before the delete is freed");
  ok(!kept.has(sharedPicture.sha), "a shared whiteboard cannot be restored, so its picture is freed");
  ok(!kept.has(lostPicture.sha), "nor can one of a deleted project");

  await restore(P, "app.Whiteboard", board);
  ok((await getPicture(shown.id)).Sha256 === shown.sha, "the restored whiteboard serves its picture");
}

// A drawing the sweep cannot read frees nothing, and does not stop it.
async function unreadableDrawings(stamp) {
  const P = await project(`whiteboard-u-${stamp}`);
  const boards = [];
  for (const [name, json] of [["Empty", ""], ["Cut off", '{"elements":['], ["No list", "{}"], ["Sound", null]]) {
    const id = (await create(P, name)).WhiteboardId;
    const picture = await ownPicture(id);
    await saveWith(id, showing(id, picture.id));
    await remove(id, (await get(id)).RowVer);
    boards.push({ id, json, picture });
  }
  await longAgo(boards.map((b) => b.id), boards.map((b) => b.picture));
  const original = [];
  await query("ALTER TABLE app.Whiteboard NOCHECK CONSTRAINT CK_Whiteboard_Json");
  try {
    for (const { id, json } of boards.filter((b) => b.json !== null)) {
      const [row] = await query("SELECT BoardJson FROM app.Whiteboard WHERE WhiteboardId = @Id", { Id: id });
      original.push({ id, json: row.BoardJson });
      await query("UPDATE app.Whiteboard SET BoardJson = @Json WHERE WhiteboardId = @Id", { Id: id, Json: json });
    }
    const kept = await retained().catch((e) => e);
    ok(kept instanceof Set, `the sweep's list survives an unreadable drawing, got ${kept.message}`);
    for (const { picture } of boards) ok(kept instanceof Set && kept.has(picture.sha), `picture ${picture.id} is kept`);
  } finally {
    for (const { id, json } of original)
      await query("UPDATE app.Whiteboard SET BoardJson = @Json WHERE WhiteboardId = @Id", { Id: id, Json: json });
    await query("ALTER TABLE app.Whiteboard WITH CHECK CHECK CONSTRAINT CK_Whiteboard_Json");
  }
}

// An upload and a save that arrive while the project is being deleted, held there by a lock on the
// search index, which the delete clears last.
async function deletedUnderUpload(stamp) {
  const P = await project(`whiteboard-h-${stamp}`);
  const board = (await create(P, "Held")).WhiteboardId;
  const back = await ownPicture(board);
  await saveWith(board, showing(board));
  const { RowVer } = await get(board);
  const pause = (ms) => new Promise((done) => setTimeout(done, ms));

  const hold = query(`BEGIN TRAN; DECLARE @n INT = (SELECT COUNT(*) FROM app.SearchDocument WITH (TABLOCKX));
                      WAITFOR DELAY '00:00:06'; ROLLBACK;`);
  await pause(1000);
  const deleting = deleteProject(P);
  await pause(2000);
  const late = Promise.allSettled([
    ownPicture(board),
    exec("usp_Whiteboard_Update", {
      WhiteboardId: board, BoardJson: showing(board, back.id), RowVer, ActorUserId: PM, QuotaBytes: QUOTA,
    }),
  ]);
  await Promise.all([hold, deleting]);
  await late;
  const [{ Live }] = await query(
    `SELECT COUNT(*) AS Live FROM app.FileAttachment AS f
     JOIN app.WhiteboardFile AS l ON l.FileAttachmentId = f.FileAttachmentId
     WHERE l.WhiteboardId = @Id AND f.IsDeleted = 0`, { Id: board });
  ok(Live === 0, `no picture is left live under the deleted project, got ${Live}`);

  const still = await project(`whiteboard-y-${stamp}`);
  const stale = (await create(still, "Stale")).WhiteboardId;
  const picture = await ownPicture(stale);
  await saveWith(stale, showing(stale, picture.id));
  await query(`UPDATE app.FileAttachment SET IsDeleted = 1, DeletedAtUtc = SYSUTCDATETIME(), DeletedBy = 1
               WHERE FileAttachmentId = @Id`, { Id: picture.id });
  await query("UPDATE app.Project SET IsDeleted = 1 WHERE ProjectId = @Id", { Id: still });
  await query(
    "BEGIN TRAN; EXEC dbo.usp_Whiteboard_SyncFiles @WhiteboardId = @Id, @QuotaBytes = @Quota, @ActorUserId = @Actor; COMMIT;",
    { Id: stale, Quota: QUOTA, Actor: PM },
  );
  ok((await deletedFlags(picture.id)) === "1", "a deleted project's whiteboard brings no picture back");
}

// Uploads and saves at once. Each save brings a picture back, so it takes the quota lock the uploads
// take. Which side goes first is not fixed; neither may fail.
async function uploadsBesideSaves(P, stamp) {
  const boards = [];
  for (let i = 0; i < 6; i++) {
    const id = (await create(P, `Busy ${i} ${stamp}`)).WhiteboardId;
    boards.push({ id, old: await addPicture(id) });
  }
  for (let round = 1; round <= 3; round++) {
    for (const { id } of boards) await saveWith(id, showing(id));
    const pairs = await Promise.all(boards.map(async ({ id, old }) => ({
      id,
      old,
      results: await Promise.allSettled([addPicture(id), saveWith(id, showing(id, old))]),
    })));
    const failed = pairs.flatMap((p) => p.results).filter((r) => r.status === "rejected")
      .map((r) => `${r.reason.number} ${r.reason.message}`);
    ok(failed.length === 0, `round ${round}: no upload or save fails (deadlock, lock timeout), got ${failed.join("; ")}`);
    for (const { id, old, results: [upload] } of pairs) {
      if (upload.status !== "fulfilled") continue;
      await saveWith(id, showing(id, old, upload.value));
      for (const fileId of [old, upload.value])
        ok((await getPicture(fileId)).FileAttachmentId === fileId, `round ${round}: picture ${fileId} can still be shown`);
      await saveWith(id, showing(id));
    }
  }
}
