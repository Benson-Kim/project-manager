import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const flat = (text: string) => text.replace(/\s+/g, " ");
const code = (text: string) =>
  text
    .split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n");
const proc = (path: string) => read(join("db", "procs", `${path}.sql`));

const M120 = read("db/migrations/133_pmo_people_assignment_spine.sql");
const M121 = read("db/migrations/134_pmo_unify_person_columns.sql");

const allProcFiles = readdirSync(join("db", "procs"))
  .filter((folder) => statSync(join("db", "procs", folder)).isDirectory())
  .flatMap((folder) =>
    readdirSync(join("db", "procs", folder))
      .filter((file) => file.endsWith(".sql"))
      .map((file) => join("db", "procs", folder, file)),
  );

const sqlFiles = (folder: string) =>
  readdirSync(folder)
    .filter((file) => file.endsWith(".sql"))
    .sort()
    .map((file) => ({ file: join(folder, file), sql: code(read(join(folder, file))) }));

/** Splits at the commas that are not inside brackets. */
function topLevel(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < list.length; i += 1) {
    if (list[i] === "(") depth += 1;
    else if (list[i] === ")") depth -= 1;
    else if (list[i] === "," && depth === 0) {
      parts.push(list.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(list.slice(start).trim());
  return parts;
}

/** The value a SELECT or VALUES insert gives each named column. */
function insertedValues(sql: string, table: string): { column: string; value: string }[][] {
  const rows: { column: string; value: string }[][] = [];
  const head = new RegExp(
    String.raw`INSERT\s+INTO\s+app\.\[?${table}\]?\s*\(([^)]*)\)\s*(SELECT|VALUES)\s`,
    "gi",
  );
  for (const m of sql.matchAll(head)) {
    const columns = m[1]!.split(",").map((c) => c.trim().replace(/[[\]]/g, ""));
    const rest = sql.slice(m.index! + m[0].length);
    let body: string;
    if (m[2]!.toUpperCase() === "VALUES") {
      let depth = 0;
      let end = 0;
      for (; end < rest.length; end += 1) {
        if (rest[end] === "(") depth += 1;
        else if (rest[end] === ")" && --depth === 0) break;
      }
      body = rest.slice(rest.indexOf("(") + 1, end);
    } else {
      let depth = 0;
      let end = rest.length;
      const word = /\bFROM\b|;|\nGO\b/gi;
      for (let i = 0; i < rest.length; i += 1) {
        if (rest[i] === "(") depth += 1;
        else if (rest[i] === ")") depth -= 1;
        else if (depth === 0) {
          word.lastIndex = i;
          const hit = word.exec(rest);
          if (hit && hit.index === i) {
            end = i;
            break;
          }
        }
      }
      body = rest.slice(0, end);
    }
    const values = topLevel(body);
    rows.push(columns.map((column, i) => ({ column, value: values[i] ?? "" })));
  }
  return rows;
}

/** Tables whose creator column must name an existing account. */
const tablesWithAccountCreator = new Set(
  sqlFiles(join("db", "migrations")).flatMap(({ sql }) =>
    [...sql.matchAll(/CREATE\s+TABLE\s+app\.\[?(\w+)\]?\s*\(([\s\S]*?)\nGO\b/gi)]
      .filter((m) => /CreatedBy\s+INT[^,]*REFERENCES\s+auth\.\[?User\]?/i.test(m[2]!))
      .map((m) => m[1]!),
  ),
);

/**
 * One person record (ADR-0083) and team capacity privacy (ADR-0090). The directory says who
 * someone is; it never decides what they may open. Absence is shared as "unavailable" only.
 */
describe("people spine SQL guardrails", () => {
  it("no project access decision reads app.Person", () => {
    const deciders = allProcFiles.filter(
      (file) =>
        file.includes(`${join("db", "procs", "access-level")}`) ||
        /_AssertAccess\.sql$/.test(file) ||
        /ufn_Visibility_CanSee\.sql$/.test(file) ||
        /ufn_Permission_\w+\.sql$/.test(file),
    );
    expect(deciders.length).toBeGreaterThan(5);
    for (const file of deciders) expect(code(read(file)), file).not.toMatch(/app\.Person\b/);
  });

  it("migration 133 makes the directory and the assignment index, one row per record and person", () => {
    expect(M120).toContain("CREATE TABLE app.Person");
    expect(M120).toContain("CREATE TABLE app.Assignment");
    expect(flat(M120)).toMatch(
      /CREATE UNIQUE INDEX UX_Assignment_Entity_Person ON app\.Assignment \(EntityName, EntityId, PersonId\) WHERE IsDeleted = 0/,
    );
    expect(flat(M120)).toMatch(/CONSTRAINT CK_Person_DefaultWeeklyHours CHECK/);
    expect(flat(M120)).toMatch(/CONSTRAINT CK_Assignment_AllocationPct CHECK/);
  });

  it("R1: one live mark per person per date, so several people may be away on one date", () => {
    expect(flat(M121)).toContain(
      "CREATE UNIQUE INDEX UX_NonWorkingDay_Person_Date ON app.NonWorkingDay (PersonId, [Date]) WHERE IsDeleted = 0 AND PersonId IS NOT NULL",
    );
    expect(flat(M121)).not.toMatch(
      /UNIQUE INDEX \w+ ON app\.NonWorkingDay \(\[Date\]\) WHERE IsDeleted = 0;/,
    );
  });

  it("a teammate's day away reads only Unavailable: never its note, icon or kind", () => {
    const team = code(proc("non-working-day/usp_NonWorkingDay_ListTeamCapacity"));
    expect(team).not.toMatch(/\bNote\b|\bIcon\b/);
    const kinds = [...team.matchAll(/N'([A-Za-z]+)' AS NVARCHAR\(20\)/g)].map((m) => m[1]);
    expect(new Set(kinds)).toEqual(new Set(["Holiday", "Unavailable"]));
    const selects = [...team.matchAll(/SELECT([\s\S]*?)FROM/g)].map((m) => m[1]);
    for (const list of selects) expect(list).not.toMatch(/DayKind/);
  });

  it("the work calendar reads only statutory holidays, never anyone's days away", () => {
    for (const path of [
      "non-working-day/ufn_WorkCalendar_AddDays",
      "non-working-day/ufn_WorkCalendar_DiffDays",
      "key-deliverable/usp_KeyDeliverable_GanttData",
    ]) {
      const text = flat(code(proc(path)));
      const reads = [...text.matchAll(/FROM app\.NonWorkingDay(.{0,40})/g)];
      expect(reads.length, path).toBeGreaterThan(0);
      for (const [, after] of reads) expect(after, path).toContain("DayKind = N'holiday'");
    }
  });

  it("only the person, an Admin or the person's project Manager marks or clears their days", () => {
    const owner = proc("non-working-day/usp_NonWorkingDay_AssertOwner");
    expect(owner).toContain("dbo.ufn_Person_CanSetTimeOff(@ActorRole, @ActorUserId, @PersonId)");
    expect(owner).toMatch(/THROW 50003, N'FORBIDDEN_ROW:/);
    const rule = proc("person/ufn_Person_CanSetTimeOff");
    expect(rule).toContain("WHEN @ActorRole = N'Admin' THEN 1");
    expect(rule).toContain("dbo.ufn_Person_Membership(@PersonId, NULL)");
    expect(rule).toContain(
      "dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, onProject.ProjectId, 0)",
    );
    expect(rule).toContain("a.AccessLevel = N'Manager'");
    expect(rule).not.toMatch(/\.AccessLevel = N'Manager'\s*\n?\s*WHERE p\.PersonId/);
    for (const path of [
      "non-working-day/usp_NonWorkingDay_Create",
      "non-working-day/usp_NonWorkingDay_Delete",
    ])
      expect(proc(path), path).toContain("EXEC internal.usp_NonWorkingDay_AssertOwner");
    expect(proc("non-working-day/usp_NonWorkingDay_Create")).toMatch(
      /@PersonId\s+INT = NULL\s*\nAS/,
    );
  });

  it("the index procs refuse to run outside the save of their record", () => {
    for (const path of [
      "assignment/usp_Assignment_Set",
      "assignment/usp_Assignment_SyncRecord",
      "assignment/usp_Assignment_SyncProject",
      "person/usp_Person_EnsureForUser",
    ]) {
      const text = proc(path);
      expect(text, path).toMatch(/CREATE OR ALTER PROCEDURE internal\./);
      expect(text, path).toMatch(/IF @@TRANCOUNT = 0\s+THROW 50004/);
    }
  });

  it("the assignment list for me passes access, the section's read permission and visibility", () => {
    const list = flat(proc("assignment/usp_Assignment_ListForMe"));
    expect(list).toContain("dbo.ufn_AccessLevel_Resolve(");
    expect(list).toContain("dbo.ufn_Permission_CanRead(");
    expect(list).toContain("dbo.ufn_Visibility_CanSee(");
    expect(list).toMatch(/me\.UserId = @ActorUserId/);
  });

  const WRITERS: Record<string, string[]> = {
    "key-deliverable": [
      "Create",
      "Update",
      "Delete",
      "SetStatus",
      "Rename",
      "Reschedule",
      "Move",
      "SetMilestone",
    ],
    "meeting-action-item": ["Create", "Update", "Delete", "SetStatus"],
    "meeting-action-followup": ["Create", "Update", "Delete"],
    "board-card": ["Create", "Update", "Delete", "Move"],
    "checklist-item": ["Create", "Update", "Delete", "SetStatus", "SetDetails"],
    requirement: ["Create", "Update", "Delete", "SetPlanning"],
    decision: ["Create", "Update", "Delete"],
    "risk-issue": ["Create", "Update", "Delete"],
    "todo-item": ["Create", "Update", "Delete", "Rename", "Schedule"],
    "daily-activity": ["Create", "Update", "Delete", "SetProject"],
    "parking-lot-item": ["Create", "Update", "Delete"],
    "question-answer": ["Create", "Update", "Delete"],
    responsibility: ["Set"],
  };
  const ENTITY: Record<string, string> = {
    "key-deliverable": "KeyDeliverable",
    "meeting-action-item": "MeetingActionItem",
    "meeting-action-followup": "MeetingActionFollowUp",
    "board-card": "BoardCard",
    "checklist-item": "ChecklistItem",
    requirement: "Requirement",
    decision: "Decision",
    "risk-issue": "RiskIssue",
    "todo-item": "TodoItem",
    "daily-activity": "DailyActivity",
    "parking-lot-item": "ParkingLotItem",
    "question-answer": "QuestionAnswer",
    responsibility: "ResponsibilityAssignment",
  };
  const writerCases = Object.entries(WRITERS).flatMap(([folder, verbs]) =>
    verbs.map((verb) => `${folder}/usp_${ENTITY[folder]}_${verb}`),
  );

  it.each(writerCases)("%s keeps the assignment index inside its own transaction", (path) => {
    const text = code(proc(path));
    const sync = text.search(/EXEC internal\.usp_Assignment_Sync(Record|Project)/);
    expect(sync, path).toBeGreaterThan(text.indexOf("BEGIN TRAN"));
    expect(sync, path).toBeLessThan(text.lastIndexOf("COMMIT"));
  });

  it.each([
    "meeting/usp_Meeting_Delete",
    "meeting-agenda-item/usp_MeetingAgendaItem_Delete",
    "meeting-discussion-point/usp_MeetingDiscussionPoint_Delete",
    "board/usp_Board_Delete",
    "board-column/usp_BoardColumn_Delete",
    "checklist/usp_Checklist_Delete",
    "checklist-column/usp_ChecklistColumn_Delete",
    "stakeholder/usp_Stakeholder_Delete",
    "recycle-bin/usp_RecycleBin_Restore",
  ])(
    "%s, which removes or restores records below it, brings its project's index in line",
    (path) => {
      const text = code(proc(path));
      const sync = text.indexOf("EXEC internal.usp_Assignment_SyncProject");
      expect(sync, path).toBeGreaterThan(-1);
      expect(sync, path).toBeLessThan(text.lastIndexOf("COMMIT"));
    },
  );

  it("the recycle bin never shows or restores an Internal item to an external member", () => {
    const list = flat(code(proc("recycle-bin/usp_RecycleBin_List")));
    for (const [entity, alias] of [
      ["KeyDeliverable", "kd"],
      ["RiskIssue", "ri"],
      ["Meeting", "m"],
      ["MeetingActionItem", "m"],
      ["MeetingAgendaItem", "m"],
      ["MeetingDiscussionPoint", "m"],
      ["MeetingActionFollowUp", "m"],
      ["MeetingParticipant", "m"],
      ["Note", "n"],
      ["NoteSection", "n"],
      ["NoteTab", "n"],
    ])
      expect(list, entity).toContain(
        `CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, ${alias}.VisibilityScope) AS vis ` +
          `WHERE (@EntityName IS NULL OR @EntityName = N'app.${entity}')`,
      );
    const restore = flat(code(proc("recycle-bin/usp_RecycleBin_Restore")));
    expect(restore).toContain(
      "dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, @Scope)",
    );
    expect(restore).toMatch(/WHERE vis\.CanSee = 1\) THROW 50001/);
    expect(restore).toContain(
      "IF @EntityName = N'app.KeyDeliverable' EXEC internal.usp_KeyDeliverable_RollUp @ProjectId = @ProjectId",
    );
  });

  it("the heatmap sums demand on projects the actor cannot open into one unnamed row", () => {
    const heat = flat(code(proc("resource/usp_Resource_WorkloadHeatmap")));
    expect(heat).toContain("CASE WHEN acc.AccessLevel IS NOT NULL THEN a.ProjectId END");
    expect(heat).toContain("LEFT JOIN app.Project AS pr ON pr.ProjectId = x.ProjectId");
    expect(heat).toContain("THEN COUNT(DISTINCT x.HiddenProjectId) ELSE 1 END AS ProjectCount");
    expect(heat).not.toMatch(/SELECT[^;]*x\.HiddenProjectId AS/);
    expect(heat).toContain("IF @IsExternalActor = 1 DELETE x FROM #Demand AS x");
    expect(heat).toContain("WHERE acc.AccessLevel IS NULL OR cr.CanRead = 0 OR vis.CanSee = 0");
    expect(heat).toContain("u.DayKind <> N'holiday'");
    expect(heat).toContain("u.PersonId IS NULL AND u.UserId IS NOT NULL");
    for (const band of ["under", "ok", "full", "over", "conflict"])
      expect(heat).toContain(`'${band}'`);
  });

  it("the directory masks email for external viewers and the rate for everyone but an Admin", () => {
    const dir = flat(proc("person/ufn_Person_Directory"));
    expect(dir).toContain(
      "Email = CASE WHEN a.IsExternal = 0 OR p.UserId = @ActorUserId THEN p.Email END",
    );
    expect(dir).toContain(
      "DefaultHourlyRate = CASE WHEN @ActorRole = N'Admin' THEN p.DefaultHourlyRate END",
    );
  });

  it("offboarding is Admin only, one transaction, and deactivates the account only when asked", () => {
    const off = proc("person/usp_Person_Offboard");
    expect(off).toMatch(/IF @ActorRole <> N'Admin'\s+THROW 50003/);
    expect(off.match(/BEGIN TRAN/g)).toHaveLength(1);
    expect(off).toContain("DELETE o");
    expect(off).toContain("FROM app.ProjectPermissionOverride AS o");
    expect(flat(off)).toMatch(/IF ISNULL\(@DeactivateUser, 0\) = 1 AND @UserId IS NOT NULL/);
    expect(off).toContain("EXEC dbo.usp_User_Deactivate");
  });

  it("a stakeholder who still holds open work is not removed without a replacement", () => {
    const del = flat(proc("stakeholder/usp_Stakeholder_Delete"));
    expect(del).toContain("@ReassignToStakeholderId INT = NULL");
    expect(del).toMatch(/IF @Held > 0 AND @ReassignToStakeholderId IS NULL THROW 50004/);
    expect(del).toContain("AND ProjectId = @RowProjectId AND IsDeleted = 0))");
  });

  it("deactivating an account makes its person inactive and leaves the work where it is", () => {
    const deact = proc("user/usp_User_Deactivate");
    expect(flat(deact)).toContain("UPDATE app.Person SET IsActive = 0");
    expect(deact).not.toContain("usp_Assignment_");
  });

  const PICKS: [string, [string, string][]][] = [
    ["risk-issue/usp_RiskIssue", [["OwnerPersonId", "Owner"]]],
    [
      "daily-activity/usp_DailyActivity",
      [
        ["RequesterPersonId", "Requester"],
        ["AssignedToPersonId", "AssignedTo"],
      ],
    ],
    ["question-answer/usp_QuestionAnswer", [["AssignedToPersonId", "AssignedTo"]]],
    [
      "project/usp_Project",
      [
        ["ProjectManagerPersonId", "ProjectManager"],
        ["BusinessAnalystPersonId", "BusinessAnalyst"],
        ["ProjectSponsorPersonId", "ProjectSponsor"],
      ],
    ],
  ];

  it.each(
    PICKS.flatMap(([base, pairs]) =>
      ["Create", "Update"].map((verb) => [`${base}_${verb}`, pairs] as const),
    ),
  )(
    "%s matches the person or typed name against the directory and stores the link",
    (path, pairs) => {
      const text = flat(code(proc(path)));
      const params = text.slice(0, text.indexOf(" AS BEGIN"));
      for (const [id, typed] of pairs) {
        expect(params, path).toContain(`@${id} INT = NULL`);
        expect(text, path).toContain(
          `EXEC internal.usp_Person_AssertPick @PersonId = @${id} OUTPUT, @Text = @${typed} OUTPUT, @ActorUserId = @ActorUserId`,
        );
        expect(text, path).toMatch(new RegExp(`\\[?${id}\\]? ?= @${id}|@${id},`));
      }
    },
  );

  it.each(
    PICKS.flatMap(([base, pairs]) =>
      ["GetById", "List"].map((verb) => [`${base}_${verb}`, pairs] as const),
    ),
  )("%s returns each link with the linked person's name", (path, pairs) => {
    const text = flat(code(proc(path)));
    for (const [id] of pairs) {
      const name = id.replace("PersonId", "PersonName");
      expect(text, path).toMatch(
        new RegExp(`\\b${id}\\]?, \\(SELECT p\\.DisplayName FROM app\\.Person AS p`),
      );
      expect(text, path).toMatch(new RegExp(`WHERE p\\.PersonId = \\w+\\.${id}\\) AS ${name},`));
    }
  });

  it.each(["todo-item/usp_TodoItem_Create", "todo-item/usp_TodoItem_Update"])(
    "%s keeps the linked person's name beside the link, and a name typed over it drops the link",
    (path) => {
      const text = flat(code(proc(path)));
      expect(text.slice(0, text.indexOf(" AS BEGIN"))).toContain("@AssigneePersonId INT = NULL");
      expect(text).toContain(
        "IF @AssigneePersonId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM app.Person WHERE PersonId = @AssigneePersonId AND IsDeleted = 0) THROW 50004",
      );
      expect(text).toContain(
        "EXEC internal.usp_Person_AssertPick @PersonId = @AssigneePersonId OUTPUT, @Text = @Assignee OUTPUT, @ActorUserId = @ActorUserId",
      );
      expect(text).toMatch(/@KeepText = 1;/);
      expect(text).toMatch(/\[AssigneePersonId\] = @AssigneePersonId|@AssigneePersonId,/);
    },
  );

  it.each([
    ["todo-item/usp_TodoItem_GetById", "t"],
    ["todo-item/usp_TodoItem_List", "TodoItem"],
  ])("%s returns the linked person's name", (path, row) => {
    expect(flat(code(proc(path)))).toContain(
      `(SELECT p.DisplayName FROM app.Person AS p WHERE p.PersonId = ${row}.AssigneePersonId) AS AssigneePersonName,`,
    );
  });

  it("the to-do assignee has no one-of rule, since the name stays beside the link", () => {
    expect(M121).toContain("ALTER TABLE app.TodoItem DROP CONSTRAINT CK_TodoItem_OneAssignee;");
    expect(M121).not.toMatch(/ADD CONSTRAINT CK_TodoItem_OneAssignee/);
  });

  it("a person pick refuses a typed name beside it and a person outside the directory", () => {
    const pick = proc("person/usp_Person_AssertPick");
    expect(pick).toMatch(/IF NULLIF\(LTRIM\(RTRIM\(@Text\)\), N''\) IS NOT NULL\s+THROW 50004/);
    expect(pick).toMatch(/WHERE PersonId = @PersonId AND IsDeleted = 0\)\s+THROW 50004/);
  });

  it("project members carry their person, and the team list returns it", () => {
    expect(proc("project-assignee/usp_ProjectAssignee_Set")).toContain("'$.personId'");
    expect(proc("project-assignee/usp_ProjectAssignee_List")).toContain("pa.PersonId,");
  });

  it("someone who is not an administrator changes only their own name, or the name and email of a person they added without an account", () => {
    const update = flat(proc("person/usp_Person_Update"));
    expect(update).toContain(
      "DECLARE @AddedByActor BIT = CASE WHEN @LinkedUserId IS NULL AND @CreatedBy = @ActorUserId THEN 1 ELSE 0 END;",
    );
    expect(update).toContain(
      "IF @ActorRole <> N'Admin' AND @Self = 0 AND @AddedByActor = 0 THROW 50003",
    );
    expect(update).toContain(
      "IF @ActorRole <> N'Admin' SELECT @Email = CASE WHEN @AddedByActor = 1 THEN @Email ELSE Email END, @IsExternal = IsExternal, @RoleTitle = RoleTitle, @Department = Department, @DefaultWeeklyHours = DefaultWeeklyHours, @DefaultHourlyRate = DefaultHourlyRate",
    );
  });
  it("a migration or seed that makes a row names an existing account as its creator", () => {
    expect([...tablesWithAccountCreator]).toEqual(
      expect.arrayContaining(["Person", "NonWorkingDay"]),
    );
    const writers = [...sqlFiles(join("db", "migrations")), ...sqlFiles(join("db", "seed"))];
    let checked = 0;
    for (const { file, sql } of writers) {
      for (const table of tablesWithAccountCreator) {
        for (const row of insertedValues(sql, table)) {
          const creator = row.find((cell) => cell.column === "CreatedBy");
          if (!creator) continue;
          checked += 1;
          expect(creator.value, `${file} app.${table}`).not.toMatch(/^-?0$/);
        }
      }
    }
    expect(checked).toBeGreaterThan(4);
  });

  it("no migration or seed moves a day away that names an account onto a person", () => {
    const updatesDay = (statement: string) => {
      const alias = /\bUPDATE\s+(\w+)\s+SET\b/i.exec(statement)?.[1];
      return (
        /\bUPDATE\s+app\.NonWorkingDay\s+SET\b/i.test(statement) ||
        (alias !== undefined &&
          new RegExp(`\\bFROM\\s+app\\.NonWorkingDay\\s+AS\\s+${alias}\\b`, "i").test(statement))
      );
    };
    const writers = [...sqlFiles(join("db", "migrations")), ...sqlFiles(join("db", "seed"))];
    const offenders = writers.flatMap(({ file, sql }) =>
      sql
        .split(/;|\nGO\b/i)
        .filter(
          (statement) => updatesDay(statement) && /\bSET\b[\s\S]*?\bPersonId\s*=/i.test(statement),
        )
        .filter((statement) => !/\bUserId\s*(IS\s+NULL|=\s*NULL)/i.test(statement))
        .map(() => file),
    );
    expect(offenders).toEqual([]);
  });
});
