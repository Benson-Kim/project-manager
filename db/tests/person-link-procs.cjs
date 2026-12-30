// Behaviour checks for linking saved names to people. A name is linked only when it is one
// person's, never to a namesake guessed at, never to someone the actor may not see, and a
// rename someone makes to themself claims nothing that was typed before it.
//
// Runs against the seeded database (E2E_SEED=1: users 1 admin, 3 e2e-pm, 4 e2e-contributor).
// Leaves rows behind, so never point it at a real database: node db/tests/person-link-procs.cjs.
const { randomBytes } = require("node:crypto");
const { exec, expectCode, ok, one, query, run } = require("./support/harness.cjs");

const ADMIN = 1;
const PM = 3;
const CONTRIB = 4;
const stamp = `L${Date.now().toString(36)}`;

const newPerson = (actor, name, extra = {}) =>
  one("usp_Person_Create", {
    ActorUserId: actor, DisplayName: name, Email: null, IsExternal: 0, RoleTitle: null,
    Department: null, DefaultWeeklyHours: 40, DefaultHourlyRate: null, ...extra,
  });
const person = (personId) => one("usp_Person_GetById", { ActorUserId: ADMIN, PersonId: personId });
const rename = async (actor, personId, name) => {
  const p = await person(personId);
  return one("usp_Person_Update", {
    ActorUserId: actor, PersonId: personId, DisplayName: name, Email: p.Email, IsExternal: p.IsExternal,
    RoleTitle: p.RoleTitle, Department: p.Department, DefaultWeeklyHours: p.DefaultWeeklyHours,
    DefaultHourlyRate: p.DefaultHourlyRate, RowVer: p.RowVer,
  });
};
const risk = (projectId, extra = {}, actor = PM) =>
  one("usp_RiskIssue_Create", {
    ProjectId: projectId, Description: `${stamp} risk`, Category: "Risk", DateIdentified: null,
    Status: "Open", Priority: "High", Impact: null, Probability: null, MitigationPlan: null,
    Owner: null, DueDate: null, VisibilityScope: "Shared", ActorUserId: actor, ...extra,
  });
const readRisk = (riskIssueId) => one("usp_RiskIssue_GetById", { RiskIssueId: riskIssueId, ActorUserId: ADMIN });
const saveRisk = async (riskIssueId, changes = {}, actor = PM, rowVer) => {
  const r = await readRisk(riskIssueId);
  return one("usp_RiskIssue_Update", {
    RiskIssueId: riskIssueId, ProjectId: r.ProjectId, Description: r.Description, Category: r.Category,
    DateIdentified: r.DateIdentified, Status: r.Status, Priority: r.Priority, Impact: r.Impact,
    Probability: r.Probability, MitigationPlan: r.MitigationPlan, Owner: r.Owner,
    OwnerPersonId: r.OwnerPersonId, DueDate: r.DueDate, VisibilityScope: r.VisibilityScope,
    RaisedBy: r.RaisedBy, RaisedByPersonId: r.RaisedByPersonId, RowVer: rowVer ?? r.RowVer,
    ActorUserId: actor, ...changes,
  });
};
const todo = (actor, extra = {}) =>
  one("usp_TodoItem_Create", { TodoItem: `${stamp} private`, ActorUserId: actor, ...extra });
const readTodo = (todoItemId, actor) => one("usp_TodoItem_GetById", { TodoItemId: todoItemId, ActorUserId: actor });
const saveTodo = async (todoItemId, actor, changes = {}) => {
  const t = await readTodo(todoItemId, actor);
  return one("usp_TodoItem_Update", {
    TodoItemId: todoItemId, ProjectId: t.ProjectId, TodoItem: t.TodoItem, Status: t.Status,
    Priority: t.Priority, Assignee: t.Assignee, AssigneePersonId: t.AssigneePersonId,
    RowVer: t.RowVer, ActorUserId: actor, ...changes,
  });
};

async function account(name) {
  const username = `${stamp}-${randomBytes(4).toString("hex")}`;
  const role = await one("usp_User_GetById", { UserId: CONTRIB, ActorUserId: ADMIN });
  const user = await one("usp_User_Create", {
    Username: username, PasswordHash: "not-a-usable-hash", DisplayName: name, Email: null,
    RoleId: role.RoleId, MustChangePassword: 1, ActorUserId: ADMIN,
  });
  const listed = (await exec("usp_Person_List", { ActorUserId: ADMIN, Search: name, IncludeInactive: 1 }))[0];
  return { userId: user.UserId, personId: listed.find((p) => p.UserId === user.UserId).PersonId };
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
      ProjectName: `${stamp} links`, A1: 0, DA: 0, DAS: 0, DO: 0, PurchaseEquipment: 0,
      SimilarProject: 0, ActorUserId: PM,
    })
  ).ProjectId;

  const gone = await newPerson(PM, `${stamp} Gone Owner`);
  const orphan = await risk(project, { OwnerPersonId: gone.PersonId });
  await exec("usp_Person_Delete", {
    PersonId: gone.PersonId, RowVer: (await person(gone.PersonId)).RowVer, ActorUserId: PM,
  });
  const after = await saveRisk(orphan.RiskIssueId, { Description: `${stamp} still editable` }).catch((e) => e);
  ok(!(after instanceof Error), "a record whose person was removed still saves");
  const orphaned = await readRisk(orphan.RiskIssueId);
  ok(orphaned.Owner === `${stamp} Gone Owner` && orphaned.OwnerPersonId === null, "and keeps the name as text");

  const josé = await newPerson(PM, `${stamp} José Silva`);
  const typed = await risk(project, { Owner: `  ${stamp.toUpperCase()}   josé  silva ` });
  ok(typed.OwnerPersonId === josé.PersonId && typed.Owner === null, "one person's name links, whatever its case and spacing");
  const plain = await risk(project, { Owner: `${stamp} Jose Silva` });
  ok(plain.OwnerPersonId === null, "an accent is part of the name");

  const early = await risk(project, { Owner: `${stamp} Twin Name` });
  const first = await newPerson(PM, `${stamp} Twin Name`);
  ok((await readRisk(early.RiskIssueId)).OwnerPersonId === first.PersonId, "a new person takes the records that name them");
  const twins = await risk(project, { Owner: `${stamp} Held Name` });
  await newPerson(PM, `${stamp} Held Name`, { Email: `${stamp}a@example.test` });
  await newPerson(PM, `${stamp} Held Name`, { Email: `${stamp}b@example.test` });
  await saveRisk(twins.RiskIssueId, { OwnerPersonId: null, Owner: `${stamp} Held Name`, Description: `${stamp} edit` });
  ok(true, "namesakes do not block an edit to a row already linked or holding that name");
  await expectCode(50004, "a new name two people share is refused", () =>
    risk(project, { Owner: `${stamp} Held Name` }), "Pick one from the list");
  const kept = await risk(project, { Owner: `${stamp} Nobody Listed` });
  ok(kept.Owner === `${stamp} Nobody Listed` && kept.OwnerPersonId === null, "an unlisted name stays text");
  await saveRisk(kept.RiskIssueId, { Description: `${stamp} edited` });
  ok(true, "and saves again");

  const stale = (await readRisk(typed.RiskIssueId)).RowVer;
  const both = await Promise.allSettled([
    saveRisk(typed.RiskIssueId, { Owner: `${stamp} José Silva`, OwnerPersonId: null }, PM, stale),
    saveRisk(typed.RiskIssueId, { Description: `${stamp} other` }, PM, stale),
  ]);
  ok(both.filter((r) => r.status === "fulfilled").length === 1, "two saves of one version: one wins");
  await saveRisk(typed.RiskIssueId, { Description: `${stamp} next` });
  ok((await readRisk(typed.RiskIssueId)).OwnerPersonId === josé.PersonId, "the next cell edit keeps the link");

  const claimant = await account(`${stamp} Claimant`);
  const target = `${stamp} Private Contact`;
  const secret = await todo(PM, { Assignee: target });
  const before = await readTodo(secret.TodoItemId, PM);
  await rename(claimant.userId, claimant.personId, target);
  await expectCode(50003, "renaming yourself to a typed name gives no access", () =>
    readTodo(secret.TodoItemId, claimant.userId));
  await saveTodo(secret.TodoItemId, PM, { TodoItem: `${stamp} private edited` });
  const saved = await readTodo(secret.TodoItemId, PM);
  ok(saved.AssigneePersonId === null, "and a later ordinary save does not link it either");
  ok(before.Assignee === saved.Assignee, "the name is untouched");
  await rename(ADMIN, claimant.personId, `${target} Junior`);
  const vouched = await todo(PM, { Assignee: `${target} Senior` });
  const stamped = await readTodo(vouched.TodoItemId, PM);
  await rename(ADMIN, claimant.personId, `${target} Senior`);
  const linked = await readTodo(vouched.TodoItemId, PM);
  ok(linked.AssigneePersonId === claimant.personId, "an administrator's rename links them");
  ok(+linked.UpdatedAtUtc === +stamped.UpdatedAtUtc, "without counting as an edit");

  const awaited = await risk(project, { Owner: `${stamp} New Starter` });
  const starter = await account(`${stamp} New Starter`);
  ok((await readRisk(awaited.RiskIssueId)).OwnerPersonId === starter.personId, "a new account links its name");

  const binned = await risk(project, { Owner: `${stamp} Back Later` });
  await exec("usp_RiskIssue_Delete", { RiskIssueId: binned.RiskIssueId, RowVer: binned.RowVer, ActorUserId: PM });
  await exec("usp_Person_Create", {
    ActorUserId: PM, DisplayName: `${stamp} Back Later`, Email: null, IsExternal: 0, RoleTitle: null,
    Department: null, DefaultWeeklyHours: 40, DefaultHourlyRate: null,
  });
  await exec("usp_RecycleBin_Restore", {
    ProjectId: project, EntityName: "app.RiskIssue", EntityId: binned.RiskIssueId, ActorUserId: ADMIN,
  });
  ok((await readRisk(binned.RiskIssueId)).OwnerPersonId !== null, "a restored record is linked");

  const hidden = await newPerson(PM, `${stamp} Out Of Sight`);
  await exec("usp_ProjectAssignee_Set", {
    ProjectId: project, ActorUserId: ADMIN,
    AssigneesJson: JSON.stringify([
      { role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" },
      { role: "Team member", personName: "x", userId: starter.userId, accessLevel: "Contributor", isExternal: true },
    ]),
  });
  const outside = await risk(project, { Owner: `${stamp} Out Of Sight` }, starter.userId);
  ok(outside.OwnerPersonId === null && outside.Owner === `${stamp} Out Of Sight`, "an external's typed name reveals nobody");
  await expectCode(50004, "nor can they send the id of someone they cannot see", () =>
    risk(project, { OwnerPersonId: hidden.PersonId }, starter.userId), "people directory");

  const author = await newPerson(PM, `${stamp} Author`);
  const raised = await risk(project, { RaisedBy: `${stamp} Author` });
  ok(raised.RaisedByPersonId === author.PersonId && raised.RaisedBy === `${stamp} Author`, "a new column holds name and link");
  const twin = await newPerson(PM, `${stamp} Author Twin`);
  const source = await person(author.PersonId);
  await exec("usp_Person_Merge", {
    ActorUserId: ADMIN, SourcePersonId: author.PersonId, TargetPersonId: twin.PersonId, RowVer: source.RowVer,
  });
  const merged = await readRisk(raised.RiskIssueId);
  ok(merged.RaisedByPersonId === twin.PersonId && merged.RaisedBy === `${stamp} Author Twin`, "merging moves it");
  await exec("usp_Person_Delete", {
    PersonId: twin.PersonId, RowVer: (await person(twin.PersonId)).RowVer, ActorUserId: ADMIN,
  });
  const removed = await readRisk(raised.RiskIssueId);
  ok(removed.RaisedByPersonId === null && removed.RaisedBy === `${stamp} Author Twin`, "removal keeps the name");

  const members = async (...typed) =>
    (await exec("usp_ProjectAssignee_Set", {
      ProjectId: project, ActorUserId: ADMIN,
      AssigneesJson: JSON.stringify([
        { role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" },
        ...typed.map((personName) => ({ role: "Team member", personName, accessLevel: "Contributor" })),
      ]),
    }))[0];
  const member = (rows, name) => rows.find((r) => r.PersonName === name);

  const single = await newPerson(PM, `${stamp} Sole Member`);
  const pair = `${stamp} Pair Name`;
  const keeper = await newPerson(PM, pair, { Email: `${stamp}c@example.test` });
  const extra = await newPerson(PM, pair, { Email: `${stamp}d@example.test` });
  const rows = await members(`${stamp} Sole Member`, pair);
  ok(member(rows, `${stamp} Sole Member`).PersonId === single.PersonId, "a member typed by name is that person");
  ok(member(rows, pair).PersonId === null, "a name two people share is kept as text");
  await exec("usp_Person_Merge", {
    ActorUserId: ADMIN, SourcePersonId: extra.PersonId, TargetPersonId: keeper.PersonId,
    RowVer: (await person(extra.PersonId)).RowVer,
  });
  ok(member(await members(`${stamp} Sole Member`, pair), pair).PersonId === keeper.PersonId,
    "merging two namesakes links the records that waited");

  const solo = await account(`${stamp} Solo`);
  const right = `${stamp} Right Spelling`;
  const waiting = await risk(project, { Owner: right });
  await rename(solo.userId, solo.personId, right);
  ok((await readRisk(waiting.RiskIssueId)).OwnerPersonId === null, "a self rename claims nothing");
  await rename(ADMIN, solo.personId, right);
  ok((await readRisk(waiting.RiskIssueId)).OwnerPersonId === solo.personId,
    "an administrator saving them unchanged vouches for the name");

  const other = await account(`${stamp} Other`);
  const spelled = `${stamp} Spelled Out`;
  const second = await risk(project, { Owner: spelled });
  await rename(other.userId, other.personId, spelled);
  const user = await one("usp_User_GetById", { UserId: other.userId, ActorUserId: ADMIN });
  await exec("usp_User_Update", {
    UserId: other.userId, DisplayName: spelled, Email: null, RoleId: user.RoleId, IsActive: 1,
    MustChangePassword: 1, RowVer: user.RowVer, ActorUserId: ADMIN,
  });
  ok((await readRisk(second.RiskIssueId)).OwnerPersonId === other.personId,
    "saving their account vouches for the name too");

  const away = await account(`${stamp} Away`);
  const setActive = async (userId, isActive) => {
    const row = await one("usp_User_GetById", { UserId: userId, ActorUserId: ADMIN });
    await exec("usp_User_Update", {
      UserId: userId, DisplayName: row.DisplayName, Email: null, RoleId: row.RoleId, IsActive: isActive,
      MustChangePassword: 1, RowVer: row.RowVer, ActorUserId: ADMIN,
    });
  };
  await setActive(away.userId, 0);
  const meanwhile = await risk(project, { Owner: `${stamp} Away` });
  ok(meanwhile.OwnerPersonId === null, "someone deactivated is not linked");
  await setActive(away.userId, 1);
  ok((await readRisk(meanwhile.RiskIssueId)).OwnerPersonId === away.personId, "reactivating them links their name");

  const long = `${stamp} ${"Long ".repeat(30)}`.trim();
  const longPerson = await newPerson(PM, long);
  const note = await one("usp_Note_Create", { ProjectId: project, Title: `${stamp} note`, ActorUserId: PM });
  const ownerNote = async (changes) => {
    const current = await one("usp_Note_GetById", { NoteId: note.NoteId, ActorUserId: PM });
    return one("usp_Note_Update", {
      NoteId: note.NoteId, Title: current.Title, OwnerName: current.OwnerName, OwnerPersonId: current.OwnerPersonId,
      RowVer: current.RowVer, ActorUserId: PM, ...changes,
    });
  };
  const owned = await ownerNote({ OwnerPersonId: longPerson.PersonId, OwnerName: null });
  ok(owned.OwnerName.length === 120, "a long name is cut to the column");
  ok((await ownerNote({})).OwnerPersonId === longPerson.PersonId, "saving the cut name keeps the person");
  ok((await ownerNote({ OwnerPersonId: null })).OwnerPersonId === longPerson.PersonId,
    "and so does the same name sent without the id");

  const moving = await newPerson(PM, `${stamp} Before Rename`);
  const loaded = await risk(project, { OwnerPersonId: moving.PersonId });
  await rename(ADMIN, moving.PersonId, `${stamp} After Rename`);
  const resaved = await saveRisk(loaded.RiskIssueId, {
    Owner: null, OwnerPersonId: moving.PersonId, Description: `${stamp} after rename`,
  }, PM, loaded.RowVer);
  ok(resaved.OwnerPersonId === moving.PersonId, "a rename between load and save keeps a one-name column linked");

  const contact = await newPerson(PM, `${stamp} Supply Contact`);
  const supplier = await one("usp_Supplier_Create", {
    ProjectId: project, SupplierName: `${stamp} supplier`, ContactPerson: `${stamp} Supply Contact`,
    ActorUserId: PM,
  });
  const found = async (term) =>
    (await exec("usp_Search_Global", { ActorUserId: ADMIN, Search: term }))
      .flat()
      .some((r) => r.Id === supplier.SupplierId && String(r.Title).includes(`${stamp} supplier`));
  ok(supplier.ContactPersonId === contact.PersonId && (await found(`${stamp} Supply Contact`)),
    "a linked contact is found by name");
  await rename(ADMIN, contact.PersonId, `${stamp} Supply Renamed`);
  ok((await found(`${stamp} Supply Renamed`)) && !(await found(`${stamp} Supply Contact`)),
    "under the new name only, after a rename");
  await exec("usp_Person_Delete", {
    PersonId: contact.PersonId, RowVer: (await person(contact.PersonId)).RowVer, ActorUserId: ADMIN,
  });
  ok(await found(`${stamp} Supply Renamed`), "and still by the name it keeps once they are removed");

  const added = await newPerson(PM, `${stamp} Tpyo Name`);
  const spelled2 = await risk(project, { Owner: `${stamp} Typo Name` });
  await rename(PM, added.PersonId, `${stamp} Typo Name`);
  ok((await readRisk(spelled2.RiskIssueId)).OwnerPersonId === added.PersonId,
    "fixing the name of someone who does not sign in links what waited for it");

  const unmade = async (name) => {
    const made = await account(name);
    await query(`UPDATE app.Person SET IsDeleted = 1, UserId = NULL WHERE PersonId = ${Number(made.personId)}`);
    return made.userId;
  };
  const join = async (actor, userId) =>
    exec("usp_ProjectAssignee_Set", {
      ProjectId: project, ActorUserId: actor,
      AssigneesJson: JSON.stringify([
        { role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" },
        { role: "Team member", personName: "x", userId, accessLevel: "Contributor" },
      ]),
    });
  const byManager = await unmade(`${stamp} Chosen Name`);
  const chosen = await risk(project, { Owner: `${stamp} Chosen Name` });
  await join(PM, byManager);
  ok((await readRisk(chosen.RiskIssueId)).OwnerPersonId === null,
    "an account's name claims nothing when a manager adds it");
  const byAdmin = await unmade(`${stamp} Vouched Name`);
  const vouchedFor = await risk(project, { Owner: `${stamp} Vouched Name` });
  await join(ADMIN, byAdmin);
  ok((await readRisk(vouchedFor.RiskIssueId)).OwnerPersonId !== null, "and does when an administrator adds it");

  const signer = await account(`${stamp} Signer`);
  const stranger = await newPerson(PM, `${stamp} Printed Name`);
  const newDraft = () =>
    one("usp_GovernanceReport_CreateDraft", {
      ProjectId: project, ReportType: "PSR", Title: `${stamp} pack`, ReportDate: "2026-12-10",
      BodyJson: JSON.stringify({ reportType: "PSR" }), ActorUserId: PM,
    });
  const approve = async (report, list) =>
    (await exec("usp_GovernanceReport_SetApprovals", {
      ReportId: report.ReportId, ApprovalsJson: JSON.stringify(list), ActorUserId: PM,
    }))[0];
  const issue = async (report, list) =>
    (await exec("usp_GovernanceReport_SetDistribution", {
      ReportId: report.ReportId, DistributionJson: JSON.stringify(list), ActorUserId: PM,
    }))[0];
  const listed = (name, extra = {}) => ({ name, approvalStatus: "Pending", ...extra });
  const read = async (report) => {
    const sets = await exec("usp_GovernanceReport_GetById", { ReportId: report.ReportId, ActorUserId: ADMIN });
    const rows = sets.flat();
    return {
      approvals: rows.filter((r) => r.ApprovalId !== undefined),
      issued: rows.filter((r) => r.DistributionId !== undefined),
    };
  };

  await join(ADMIN, signer.userId);
  const open = await newDraft();
  const shut = await newDraft();
  for (const report of [open, shut]) {
    await approve(report, [listed(`${stamp} Signer`), listed(`${stamp} Printed Name`)]);
  }
  await exec("usp_GovernanceReport_Finalize", {
    ReportId: shut.ReportId, SnapshotJson: JSON.stringify({ capturedAtUtc: "2026-12-10", body: {} }),
    RowVer: shut.RowVer, ActorUserId: PM,
  });
  const linkedRows = (await read(open)).approvals;
  ok(linkedRows[0].PersonId === signer.personId && linkedRows[1].PersonId === stranger.PersonId,
    "a typed approver is linked to the person");
  ok(linkedRows.every((r) => r.ApproverUserId === null), "and the link names no approving account");
  const [toSign] = await exec("usp_GovernanceReport_ListPortfolio", {
    ActorUserId: signer.userId, Search: `${stamp} pack`, Page: 1, PageSize: 50,
  });
  ok(toSign.length === 0, "a linked person has nothing to approve");

  await rename(ADMIN, stranger.PersonId, `${stamp} Printed Anew`);
  ok((await read(open)).approvals[1].Name === `${stamp} Printed Anew`, "a rename rewrites a draft's row");
  ok((await read(shut)).approvals[1].Name === `${stamp} Printed Name`, "never a final report's");
  const staleSave = await approve(open, [
    listed(`${stamp} Printed Name`, { personId: stranger.PersonId }),
  ]);
  ok(staleSave[0].PersonId === stranger.PersonId, "a save loaded before the rename keeps the link");
  const finalSave = await approve(shut, [
    listed(`${stamp} Printed Name`, { personId: stranger.PersonId, approvalStatus: "Approved" }),
  ]);
  ok(finalSave[0].PersonId === stranger.PersonId && finalSave[0].Name === `${stamp} Printed Name`,
    "a signature on a final report keeps the printed name and the link");
  const retyped = await approve(open, [
    listed(`${stamp} Signer`, { personId: stranger.PersonId }),
  ]);
  ok(retyped[0].PersonId === signer.personId, "another listed person's name wins over a held id");

  const holder = await newPerson(PM, `${stamp} Stake Holder`);
  const stake = await one("usp_Stakeholder_Create", {
    ProjectId: project, FirstName: stamp, LastName: "Stake Holder", PersonId: holder.PersonId, ActorUserId: PM,
  });
  const circulated = await issue(open, [
    { name: `${stamp} Stake Holder`, stakeholderId: stake.StakeholderId },
    { name: `${stamp} Finance Board` },
    { name: `${stamp} Printed Anew` },
  ]);
  ok(circulated[0].PersonId === holder.PersonId, "a stakeholder row takes the stakeholder's person");
  ok(circulated[1].PersonId === null, "a group stays text");
  ok(circulated[2].PersonId === stranger.PersonId, "a typed recipient is linked");
  await newPerson(PM, `${stamp} Two Recipients`, { Email: `${stamp}e@example.test` });
  await newPerson(PM, `${stamp} Two Recipients`, { Email: `${stamp}f@example.test` });
  await expectCode(50004, "a name two people share is refused on a new row", () =>
    issue(open, [{ name: `${stamp} Two Recipients` }]), "Pick one from the list");

  await exec("usp_Person_Delete", {
    PersonId: stranger.PersonId, RowVer: (await person(stranger.PersonId)).RowVer, ActorUserId: ADMIN,
  });
  const removedRow = (await read(open)).issued[2];
  ok(removedRow.PersonId === null && removedRow.Name === `${stamp} Printed Anew`, "removal keeps the printed name");

  {
    const held = async (entity, id) =>
      (await query(`SELECT PersonId, [Status] FROM app.Assignment
                    WHERE EntityName = N'app.${entity}' AND EntityId = ${Number(id)} AND IsDeleted = 0`))[0];
    const addStakeholder = (name) =>
      one("usp_Stakeholder_Create", { ProjectId: project, FirstName: stamp, LastName: name, ActorUserId: PM });
    const listedAs = async (name) =>
      (await query(`SELECT PersonId FROM app.Person WHERE DisplayName = N'${name}' AND IsDeleted = 0`)).length;

    const known = await newPerson(PM, `${stamp} Known Contact`);
    const contact1 = await addStakeholder("Known Contact");
    const [{ PersonId: heldId }] = await query(
      `SELECT PersonId FROM app.Stakeholder WHERE StakeholderId = ${Number(contact1.StakeholderId)}`);
    ok(heldId === known.PersonId && (await listedAs(`${stamp} Known Contact`)) === 1,
      "a stakeholder named like one listed person is that person");
    await newPerson(PM, `${stamp} Two Contacts`, { Email: `${stamp}g@example.test` });
    await newPerson(PM, `${stamp} Two Contacts`, { Email: `${stamp}h@example.test` });
    await expectCode(50004, "a stakeholder name two people share is refused", () =>
      addStakeholder("Two Contacts"), "Pick one from the list");
    const early = await risk(project, { Owner: `${stamp} Late Arrival` });
    await addStakeholder("Late Arrival");
    ok((await readRisk(early.RiskIssueId)).OwnerPersonId !== null && (await listedAs(`${stamp} Late Arrival`)) === 1,
      "a new stakeholder is one person and takes the records already naming them");

    const worker = await newPerson(PM, `${stamp} Action Worker`);
    const workName = `${stamp} Action Worker`;
    const parked = await one("usp_ParkingLotItem_Create", {
      ProjectId: project, ParkingLotItem: `${stamp} parked`, Owner: workName, ActorUserId: PM,
    });
    ok(parked.OwnerPersonId === worker.PersonId && parked.Owner === workName, "a parking lot owner is linked");
    ok((await held("ParkingLotItem", parked.ParkingLotItemId))?.PersonId === worker.PersonId,
      "and the item counts as their work");

    const action = await one("usp_FollowOnAction_Create", {
      ProjectId: project, Title: `${stamp} follow on`, AssignedOwner: workName, ActorUserId: PM,
    });
    ok(action.OwnerPersonId === worker.PersonId, "a benefit action owner is linked");
    ok((await held("FollowOnAction", action.FollowOnActionId))?.Status === "Open", "and it is open work");
    await one("usp_FollowOnAction_Update", {
      FollowOnActionId: action.FollowOnActionId, RowVer: action.RowVer, Title: action.Title,
      AssignedOwner: workName, Status: "Completed", ActorUserId: PM,
    });
    ok((await held("FollowOnAction", action.FollowOnActionId))?.Status === "Done", "completing it finishes the work");

    const lesson = await one("usp_Lesson_Create", {
      ProjectId: project, DateLogged: "2026-01-05", LoggedBy: workName, EventText: "event",
      Recommendations: "do better", ActionOwner: workName, ActorUserId: PM,
    });
    ok(lesson.LoggedByPersonId === worker.PersonId && lesson.ActionOwnerPersonId === worker.PersonId,
      "both lesson names are linked");
    ok((await held("Lesson", lesson.LessonId))?.PersonId === worker.PersonId, "a lesson action counts as work");

    const meeting = await one("usp_Meeting_Create", { ProjectId: project, Subject: `${stamp} meet`, ActorUserId: PM });
    const minuted = await one("usp_MeetingActionItem_Create", {
      MeetingId: meeting.MeetingId, Action: "send it", AssigneeOther: workName, ActorUserId: PM,
    });
    ok((await held("MeetingActionItem", minuted.MeetingActionItemId))?.PersonId === worker.PersonId,
      "a meeting action given by name counts as work");
    await exec("usp_MeetingParticipant_Set", {
      MeetingId: meeting.MeetingId, ActorUserId: PM, Stamp: Number.MAX_SAFE_INTEGER,
      ParticipantsJson: JSON.stringify([{ guestName: workName, isApology: false }, { guestName: `${stamp} Passer By`, isApology: false }]),
    });
    const guests = await query(`SELECT GuestName, GuestPersonId FROM app.MeetingParticipant
                                 WHERE MeetingId = ${Number(meeting.MeetingId)} AND IsDeleted = 0`);
    ok(guests.find((g) => g.GuestName === workName).GuestPersonId === worker.PersonId, "a listed guest is linked");
    ok(guests.find((g) => g.GuestName !== workName).GuestPersonId === null, "an unlisted guest stays text");

    const later = await one("usp_ParkingLotItem_Create", {
      ProjectId: project, ParkingLotItem: `${stamp} waiting`, Owner: `${stamp} Not Yet`, ActorUserId: PM,
    });
    const arrived = await newPerson(PM, `${stamp} Not Yet`);
    ok((await held("ParkingLotItem", later.ParkingLotItemId))?.PersonId === arrived.PersonId,
      "adding the person links what already named them");

    const names = () =>
      query(`SELECT f.AssignedOwner AS a, l.ActionOwner AS b, l.LoggedBy AS c, i.[Owner] AS d, m.AssigneeOther AS e,
                    g.GuestName AS f, l.ActionOwnerPersonId AS id
             FROM app.FollowOnAction f, app.Lesson l, app.ParkingLotItem i, app.MeetingActionItem m,
                  app.MeetingParticipant g
             WHERE f.FollowOnActionId = ${Number(action.FollowOnActionId)} AND l.LessonId = ${Number(lesson.LessonId)}
               AND i.ParkingLotItemId = ${Number(parked.ParkingLotItemId)}
               AND m.MeetingActionItemId = ${Number(minuted.MeetingActionItemId)}
               AND g.MeetingId = ${Number(meeting.MeetingId)} AND g.IsDeleted = 0 AND g.GuestPersonId IS NOT NULL`);
    await rename(ADMIN, worker.PersonId, `${stamp} Worker Renamed`);
    const [renamed] = await names();
    ok(["a", "b", "c", "d", "e", "f"].every((k) => renamed[k] === `${stamp} Worker Renamed`),
      "a rename reaches every new link");
    await exec("usp_Person_Delete", {
      PersonId: worker.PersonId, RowVer: (await person(worker.PersonId)).RowVer, ActorUserId: ADMIN,
    });
    const [left] = await query(`SELECT ActionOwnerPersonId AS id, ActionOwner AS name FROM app.Lesson
                                WHERE LessonId = ${Number(lesson.LessonId)}`);
    ok(left.id === null && left.name === `${stamp} Worker Renamed`, "removal unlinks and keeps the name");
    ok((await held("ParkingLotItem", parked.ParkingLotItemId)) === undefined &&
       (await held("Lesson", lesson.LessonId)) === undefined, "and the work is no longer theirs");

    const leaver = await newPerson(PM, `${stamp} Leaving Person`);
    const heir = await newPerson(PM, `${stamp} Taking Over`);
    const owned = await one("usp_ParkingLotItem_Create", {
      ProjectId: project, ParkingLotItem: `${stamp} handed`, Owner: `${stamp} Leaving Person`, ActorUserId: PM,
    });
    await exec("usp_Person_Offboard", {
      ActorUserId: ADMIN, PersonId: leaver.PersonId, RowVer: (await person(leaver.PersonId)).RowVer,
      Reassignments: JSON.stringify([{ projectId: project, replacementPersonId: heir.PersonId }]),
    });
    const [handed] = await query(`SELECT [Owner] AS name, OwnerPersonId AS id FROM app.ParkingLotItem
                                  WHERE ParkingLotItemId = ${Number(owned.ParkingLotItemId)}`);
    ok(handed.id === heir.PersonId && handed.name === `${stamp} Taking Over` &&
       (await held("ParkingLotItem", owned.ParkingLotItemId))?.PersonId === heir.PersonId,
      "offboarding hands on the link and the name");
  }

  {
    const id = Number;
    const under = await one("usp_Meeting_Create", { ProjectId: project, Subject: `${stamp} parents`, ActorUserId: PM });
    const [{ agenda, point }] = await query(`
      DECLARE @a INT, @d INT;
      INSERT INTO app.MeetingAgendaItem (MeetingId, AgendaItem, CreatedBy) VALUES (${id(under.MeetingId)}, N'topic', 3);
      SET @a = SCOPE_IDENTITY();
      INSERT INTO app.MeetingDiscussionPoint (AgendaItemId, DiscussionPoint, CreatedBy) VALUES (@a, N'point', 3);
      SET @d = SCOPE_IDENTITY();
      SELECT @a AS agenda, @d AS point;`);
    const nested = async (name, column, parent) => {
      const [{ made }] = await query(`
        INSERT INTO app.MeetingActionItem (${column}, [Action], AssigneeOther, CreatedBy)
        VALUES (${id(parent)}, N'act', N'${name}', 3);
        SELECT SCOPE_IDENTITY() AS made;`);
      return made;
    };
    const assignee = async (actionId) =>
      (await query(`SELECT AssigneePersonId AS person FROM app.MeetingActionItem
                    WHERE MeetingActionItemId = ${id(actionId)}`))[0].person;
    for (const scope of ["every project", "one project"]) {
      const name = `${stamp} Nested ${scope}`;
      const rows = [
        await nested(name, "MeetingId", under.MeetingId),
        await nested(name, "AgendaItemId", agenda),
        await nested(name, "DiscussionPointId", point),
      ];
      const [{ person: made }] = await query(`
        INSERT INTO app.Person (DisplayName, CreatedBy) VALUES (N'${name}', 3);
        SELECT SCOPE_IDENTITY() AS person;`);
      await query(`BEGIN TRAN;
        EXEC internal.usp_Person_LinkNames @ActorUserId = 1, @Name = N'${name}',
             @ProjectId = ${scope === "one project" ? id(project) : "NULL"};
        COMMIT;`);
      const linked = [await assignee(rows[0]), await assignee(rows[1]), await assignee(rows[2])];
      ok(linked.every((x) => x === made), `the sweep of ${scope} reaches actions under every parent`);
    }

    // sign-off rows
    const [admin] = await query(`SELECT PersonId, DisplayName FROM app.Person WHERE UserId = 1 AND IsDeleted = 0`);
    const outsider = await account(`${stamp} Outside Manager`);
    await exec("usp_ProjectAssignee_Set", {
      ProjectId: project, ActorUserId: ADMIN,
      AssigneesJson: JSON.stringify([
        { role: "Project manager", personName: "pm", userId: PM, accessLevel: "Manager" },
        { role: "Team member", personName: "signer", userId: signer.userId, accessLevel: "Contributor" },
        { role: "Team member", personName: "outside", userId: outsider.userId, accessLevel: "Manager" },
      ]),
    });
    await query(`UPDATE app.ProjectAssignee SET IsExternal = 1
                 WHERE ProjectId = ${id(project)} AND UserId = ${id(outsider.userId)}`);
    const draft = await newDraft();
    const save = async (actor, list) =>
      (await exec("usp_GovernanceReport_SetApprovals", {
        ReportId: draft.ReportId, ApprovalsJson: JSON.stringify(list), ActorUserId: actor,
      }))[0];
    const unseen = await save(outsider.userId, [listed(admin.DisplayName, { approverUserId: ADMIN })])
      .catch((error) => error);
    ok(!(unseen instanceof Error) && unseen[0].PersonId === admin.PersonId,
      "an external member can save a row for an approver they cannot see");
    const second = await account(`${stamp} Second Signer`);
    const loose = await newPerson(PM, `${stamp} No Account`);
    const mixed = await save(PM, [
      listed(`${stamp} Second Signer`, { approverUserId: signer.userId }),
      listed(`${stamp} Second Signer`, { approverUserId: signer.userId, personId: second.personId }),
      listed(`${stamp} No Account`, { approverUserId: signer.userId }),
    ]);
    ok(mixed[0].PersonId === null && mixed[1].PersonId === null,
      "an approver row is not linked to another account's person");
    ok(mixed[2].PersonId === loose.PersonId, "but is to someone with no account");

    // meeting boxes with two people of one name
    const twin = `${stamp} Meeting Twin`;
    const one_ = await newPerson(PM, twin, { Email: `${stamp}t1@example.test` });
    await newPerson(PM, twin, { Email: `${stamp}t2@example.test` });
    await expectCode(50004, "a new action name two people share is refused", () =>
      exec("usp_MeetingActionItem_Create", {
        MeetingId: under.MeetingId, Action: "x", AssigneeOther: twin, ActorUserId: PM,
      }), "Pick one from the list");
    const picked = await one("usp_MeetingActionItem_Create", {
      MeetingId: under.MeetingId, Action: "x", AssigneeOther: twin, AssigneePersonId: one_.PersonId, ActorUserId: PM,
    });
    ok((await assignee(picked.MeetingActionItemId)) === one_.PersonId, "the picked one is linked");

    const guestsOf = async (meetingId) =>
      query(`SELECT GuestName, GuestPersonId FROM app.MeetingParticipant
             WHERE MeetingId = ${id(meetingId)} AND IsDeleted = 0 ORDER BY GuestName`);
    const invite = (meetingId, guests) =>
      exec("usp_MeetingParticipant_Set", {
        MeetingId: meetingId, ActorUserId: PM, Stamp: Number.MAX_SAFE_INTEGER,
        ParticipantsJson: JSON.stringify(guests.map((g) => ({ isApology: false, ...g }))),
      });
    const room = await one("usp_Meeting_Create", { ProjectId: project, Subject: `${stamp} room`, ActorUserId: PM });
    await expectCode(50004, "a new guest two people share is refused", () =>
      invite(room.MeetingId, [{ guestName: twin }]), "Pick one from the list");
    await invite(room.MeetingId, [{ guestName: twin, guestPersonId: one_.PersonId }, { guestName: "Visitor Nobody" }]);
    await invite(room.MeetingId, [{ guestName: twin }, { guestName: "Visitor Nobody" }]);
    const kept = await guestsOf(room.MeetingId);
    ok(kept.find((g) => g.GuestName === twin).GuestPersonId === one_.PersonId &&
       kept.find((g) => g.GuestName === "Visitor Nobody").GuestPersonId === null,
      "a saved guest keeps the pick and an outside guest stays text");
    const nextRoom = await one("usp_Meeting_Create", { ProjectId: project, Subject: `${stamp} next`, ActorUserId: PM });
    await invite(nextRoom.MeetingId, [{ guestName: twin, carriedOver: true }]);
    ok((await guestsOf(nextRoom.MeetingId))[0].GuestPersonId === one_.PersonId,
      "a guest brought over from the last meeting keeps the person");
    const invented = `${stamp} Invented Carry`;
    await newPerson(PM, invented, { Email: `${stamp}t3@example.test` });
    await newPerson(PM, invented, { Email: `${stamp}t4@example.test` });
    await expectCode(50004, "calling a new guest carried over changes nothing", () =>
      invite(nextRoom.MeetingId, [{ guestName: invented, carriedOver: true }]), "Pick one from the list");
  }

  const [columns] = await exec("usp_Person_ListChoices", { ActorUserId: ADMIN });
  ok(columns.some((p) => p.PersonId === josé.PersonId), "the picker list holds everyone");
}, removeProject);
