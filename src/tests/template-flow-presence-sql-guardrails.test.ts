import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ACTIVE_PROJECT_LIMIT } from "@/modules/projects/schemas/project";

const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const flat = (text: string) => text.replace(/\s+/g, " ");
const code = (text: string) =>
  text
    .split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n");
const proc = (path: string) => code(read(join("db", "procs", `${path}.sql`)));
const migration = (name: string) => code(read(join("db", "migrations", `${name}.sql`)));

const MIGRATIONS = [
  "138_pmo_project_templates",
  "139_pmo_board_flow",
  "140_pmo_edit_session",
  "141_pmo_minutes_print_template",
];

/** Every proc this change adds, and the access path each one takes. */
const NEW_PROCS: Record<string, RegExp> = {
  "minutes-print-template/usp_MinutesPrintTemplate_List": /ufn_MinutesPrintTemplate_Visible/,
  "minutes-print-template/usp_MinutesPrintTemplate_Create":
    /EXEC dbo\.usp_Project_AssertAccess[^;]*@MinLevel = N'Manager'/,
  "minutes-print-template/usp_MinutesPrintTemplate_Update":
    /EXEC internal\.usp_MinutesPrintTemplate_AssertWrite/,
  "minutes-print-template/usp_MinutesPrintTemplate_Delete":
    /EXEC internal\.usp_MinutesPrintTemplate_AssertWrite/,
  "minutes-print-template/usp_MinutesPrintTemplate_SetDefault":
    /EXEC internal\.usp_MinutesPrintTemplate_AssertWrite/,
  "minutes-print-template/usp_MinutesPrintTemplate_AssertWrite":
    /EXEC dbo\.usp_Project_AssertAccess[^;]*@MinLevel = N'Manager'/,
  "minutes-print-template/usp_MinutesPrintTemplate_AssertLayout": /ISJSON\(@LayoutJson\)/,
  "meeting/usp_Meeting_SetPrintLayout":
    /EXEC dbo\.usp_Project_AssertAccess[^;]*@Permission = N'meetings:update'/,
  "project/usp_Project_SetTemplate":
    /EXEC dbo\.usp_Project_AssertAccess[^;]*@MinLevel = N'Manager'/,
  "project/usp_Project_Clone": /EXEC dbo\.usp_Project_AssertAccess[^;]*@MinLevel = N'Viewer'/,
  "project/usp_Project_CloneColumns": /ufn_Permission_CanRead/,
  "project/usp_Project_AssertCreateRoom": /usp_User_GetActorRole/,
  "project/usp_Project_AddCreator": /usp_User_GetActorRole/,
  "board/usp_Board_GetMetrics":
    /EXEC dbo\.usp_Board_AssertAccess[^;]*@MinLevel = N'Viewer', @Permission = N'boards:read'/,
  "edit-session/usp_EditSession_Heartbeat": /EXEC dbo\.usp_Project_AssertAccess/,
  "edit-session/usp_EditSession_Release": /UserId = @ActorUserId/,
};

const INTERNAL = [
  "minutes-print-template/usp_MinutesPrintTemplate_AssertWrite",
  "project/usp_Project_AssertCreateRoom",
  "project/usp_Project_AddCreator",
  "project/usp_Project_CloneColumns",
];

const CODE_PREFIX: Record<string, string> = {
  "50001": "NOT_FOUND",
  "50002": "CONFLICT",
  "50003": "FORBIDDEN_ROW",
  "50004": "VALIDATION",
  "50005": "DUPLICATE",
  "50007": "LIMIT_REACHED",
  "50999": "INTERNAL",
};

/** The text between the first BEGIN TRAN and the last COMMIT of a proc. */
const transaction = (text: string) =>
  text.slice(text.indexOf("BEGIN TRAN"), text.lastIndexOf("COMMIT"));

describe("template, board flow, presence and print layout migrations", () => {
  it.each(MIGRATIONS)("%s keeps the header, then USE and GO, and says it is idempotent", (name) => {
    const raw = read(join("db", "migrations", `${name}.sql`));
    expect(raw.startsWith(`-- ${name}.sql — `)).toBe(true);
    expect(raw).toContain("-- Additive and idempotent: safe to re-run.\nUSE ProjectManager;\nGO\n");
  });

  it.each(MIGRATIONS)("%s guards every statement that changes the schema", (name) => {
    const batches = migration(name)
      .split(/^GO$/m)
      .map((b) => b.trim())
      .filter((b) => b && b !== "USE ProjectManager;");
    expect(batches.length).toBeGreaterThan(0);
    for (const batch of batches) {
      expect(batch, batch).toMatch(
        /^IF (OBJECT_ID\(N'app\.\w+', N'U'\) IS NULL|COL_LENGTH\(N'app\.\w+', N'\w+'\) IS NULL|NOT EXISTS \(\s*SELECT 1 FROM sys\.(indexes|check_constraints)\s)/,
      );
      expect(batch, batch).not.toMatch(/\b(DROP|UPDATE|DELETE|INSERT|TRUNCATE)\b/);
    }
  });

  it.each(MIGRATIONS)("%s names every CHECK and guards an added one by that name", (name) => {
    const text = migration(name);
    const checks = text.match(/\bCHECK\s*\(/g) ?? [];
    const named = text.match(/CONSTRAINT CK_\w+\s+CHECK\s*\(/g) ?? [];
    expect(named.length).toBe(checks.length);
    for (const [, ck] of text.matchAll(/ADD CONSTRAINT (CK_\w+)/g)) {
      expect(text, ck).toContain(`name = N'${ck}'`);
    }
  });

  it("keys a card transition and a presence row by BIGINT", () => {
    expect(flat(migration("139_pmo_board_flow"))).toContain(
      "BoardCardTransitionId BIGINT IDENTITY(1,1) NOT NULL",
    );
    expect(flat(migration("140_pmo_edit_session"))).toContain(
      "EditSessionId BIGINT IDENTITY(1,1) NOT NULL",
    );
  });

  it("follows the live status list for a mapped column instead of fixing it in a CHECK", () => {
    const m126 = flat(migration("139_pmo_board_flow"));
    expect(m126).toContain("ADD MappedDeliverableStatus NVARCHAR(255) NULL");
    expect(m126).not.toMatch(/MappedDeliverableStatus IN \(/);
    expect(flat(proc("board-column/usp_BoardColumn_Update"))).toContain(
      "EXEC dbo.usp_LookupList_AssertLabel @ListKey = N'key-deliverable.status', @Label = @MappedDeliverableStatus OUTPUT, @CurrentLabel = @CurrentMapped;",
    );
    expect(flat(proc("lookup-list/usp_LookupList_Set"))).toContain(
      "UPDATE t SET MappedDeliverableStatus = r.NewLabel, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId FROM app.BoardColumn t JOIN @Renamed r ON t.MappedDeliverableStatus = r.OldLabel;",
    );
  });
});

describe("every proc of these features", () => {
  it.each(Object.entries(NEW_PROCS))("%s reaches an access helper", (path, helper) => {
    expect(proc(path)).toMatch(helper);
  });

  it.each(Object.keys(NEW_PROCS))(
    "%s throws only the shared codes, each with its prefix",
    (path) => {
      for (const [, num, prefix] of proc(path).matchAll(/THROW (\d+), N'([A-Z_]+):/g)) {
        expect(CODE_PREFIX[num!], `${path} ${num}`).toBe(prefix);
        if (num === "50999") expect(path).toBe("project/usp_Project_AssertCreateRoom");
      }
    },
  );

  it.each(Object.keys(NEW_PROCS))(
    "%s reads the actor's role itself and never decides from a person row",
    (path) => {
      const text = proc(path);
      const params = text.slice(text.indexOf("CREATE OR ALTER"), text.indexOf("\nAS\n"));
      expect(params).not.toContain("@ActorRole");
      expect(text).not.toMatch(/app\.Person\b/);
      expect(text).not.toMatch(/sp_executesql|EXEC(UTE)?\s*\(/i);
    },
  );

  it.each(INTERNAL)("%s lives in the internal schema and refuses to run alone", (path) => {
    const text = proc(path);
    expect(text).toMatch(/CREATE OR ALTER PROCEDURE internal\./);
    expect(text).toMatch(/IF @@TRANCOUNT = 0\s+THROW 50004/);
  });

  it.each([
    "minutes-print-template/usp_MinutesPrintTemplate_Create",
    "minutes-print-template/usp_MinutesPrintTemplate_Update",
    "minutes-print-template/usp_MinutesPrintTemplate_Delete",
    "minutes-print-template/usp_MinutesPrintTemplate_SetDefault",
    "meeting/usp_Meeting_SetPrintLayout",
    "project/usp_Project_SetTemplate",
    "project/usp_Project_Clone",
  ])("%s audits inside its own transaction, with the project", (path) => {
    const tx = transaction(proc(path));
    expect(tx).toMatch(
      /INSERT INTO audit\.AuditLog \(ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName/,
    );
  });

  it.each([
    "minutes-print-template/usp_MinutesPrintTemplate_Update",
    "minutes-print-template/usp_MinutesPrintTemplate_Delete",
    "minutes-print-template/usp_MinutesPrintTemplate_SetDefault",
    "meeting/usp_Meeting_SetPrintLayout",
    "project/usp_Project_SetTemplate",
  ])("%s refuses a stale row version inside the transaction", (path) => {
    const text = proc(path);
    expect(text).toContain("AND CAST(RowVer AS BIGINT) = @RowVer");
    expect(transaction(text)).toMatch(/THROW 50002, N'CONFLICT:/);
  });
});

describe("minutes print layouts", () => {
  const layout = proc("minutes-print-template/usp_MinutesPrintTemplate_AssertLayout");
  const m128 = flat(migration("141_pmo_minutes_print_template"));

  it("accepts only well-formed version 1 JSON within the cap", () => {
    expect(layout).toContain("LEN(@LayoutJson) > 20000 OR ISJSON(@LayoutJson) <> 1");
    expect(flat(layout)).toContain(
      "WHERE j.[key] = N'version' AND j.[type] = 2 AND j.[value] = N'1')",
    );
    expect(m128).toContain("CHECK (ISJSON(LayoutJson) = 1 AND LEN(LayoutJson) <= 20000)");
    expect(m128).toContain(
      "CHECK (PrintLayoutJson IS NULL OR (ISJSON(PrintLayoutJson) = 1 AND LEN(PrintLayoutJson) <= 20000))",
    );
  });

  it.each([
    "minutes-print-template/usp_MinutesPrintTemplate_Create",
    "minutes-print-template/usp_MinutesPrintTemplate_Update",
    "meeting/usp_Meeting_SetPrintLayout",
  ])("%s checks the layout before it opens its transaction", (path) => {
    const text = proc(path);
    const check = text.indexOf(
      "EXEC internal.usp_MinutesPrintTemplate_AssertLayout @LayoutJson = @LayoutJson;",
    );
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(text.indexOf("BEGIN TRAN"));
  });

  it("keeps a name unique and one default per scope, in the table as well as the procs", () => {
    expect(m128).toContain(
      "CREATE UNIQUE INDEX UX_MinutesPrintTemplate_PersonalName ON app.MinutesPrintTemplate (OwnerUserId, Name) WHERE ProjectId IS NULL;",
    );
    expect(m128).toContain(
      "CREATE UNIQUE INDEX UX_MinutesPrintTemplate_SharedName ON app.MinutesPrintTemplate (ProjectId, Name) WHERE ProjectId IS NOT NULL;",
    );
    expect(m128).toContain(
      "ON app.MinutesPrintTemplate (OwnerUserId) WHERE ProjectId IS NULL AND IsDefault = 1;",
    );
    expect(m128).toContain(
      "ON app.MinutesPrintTemplate (ProjectId) WHERE ProjectId IS NOT NULL AND IsDefault = 1;",
    );
    for (const path of [
      "minutes-print-template/usp_MinutesPrintTemplate_Create",
      "minutes-print-template/usp_MinutesPrintTemplate_Update",
    ]) {
      expect(transaction(proc(path)), path).toContain(
        "THROW 50005, N'DUPLICATE:A print template with this name already exists', 1;",
      );
    }
    const setDefault = proc("minutes-print-template/usp_MinutesPrintTemplate_SetDefault");
    expect(setDefault.indexOf("SET IsDefault = 0")).toBeLessThan(
      setDefault.indexOf("SET IsDefault    = @IsDefault"),
    );
  });

  it("shows a personal template to its owner only and a shared one to readers of its project", () => {
    const visible = flat(proc("minutes-print-template/ufn_MinutesPrintTemplate_Visible"));
    expect(visible).toContain("(t.ProjectId IS NULL AND t.OwnerUserId = @ActorUserId)");
    expect(visible).toContain(
      "(t.ProjectId IS NOT NULL AND p.IsDeleted = 0 AND acc.AccessLevel IS NOT NULL AND cr.CanRead = 1)",
    );
    expect(visible).toContain(
      "dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, t.ProjectId, N'meetings')",
    );
    const write = flat(proc("minutes-print-template/usp_MinutesPrintTemplate_AssertWrite"));
    expect(write).toContain(
      "IF @CurrentVer IS NULL OR (@ProjectId IS NULL AND @OwnerUserId <> @ActorUserId)",
    );
  });

  it("asks for the same permission as saving the minutes", () => {
    const call = (text: string) =>
      flat(text.match(/EXEC dbo\.usp_Project_AssertAccess[^;]*?(@MinLevel[^;]*);/)?.[1] ?? "");
    const minutes = proc("meeting-minutes-section/usp_MeetingMinutesSection_Save");
    const layoutProc = proc("meeting/usp_Meeting_SetPrintLayout");
    expect(call(layoutProc)).toBe(call(minutes));
    expect(layoutProc).toContain(
      "dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @RowProjectId, @Scope)",
    );
  });
});

describe("project templates and clone", () => {
  const clone = proc("project/usp_Project_Clone");
  const cloneColumns = proc("project/usp_Project_CloneColumns");
  const written = (text: string) =>
    [...text.matchAll(/(?:INSERT INTO|MERGE)\s+(app|audit)\.\[?(\w+)\]?/g)].map(
      ([, schema, table]) => `${schema}.${table}`,
    );

  const NEVER_COPIED = [
    "app.FinancialTransaction",
    "app.FinancialLineAmount",
    "app.DailyActivity",
    "app.FileAttachment",
    "app.ProjectFile",
    "app.KeyDeliverableFile",
    "app.RequirementFile",
    "app.RiskIssueFile",
    "app.BoardCardFile",
    "app.Mention",
    "app.TodoAlert",
    "app.TodoAlertDelivery",
    "app.AlertSubscription",
    "app.EscalationAlert",
    "app.ProjectCalendarFeedToken",
    "app.ProjectPermissionOverride",
    "app.ProjectAssignee",
    "app.KeyDeliverableAssignee",
    "app.KeyDeliverableBaseline",
    "app.ProjectBaseline",
    "app.BoardCardTransition",
    "app.BoardSprint",
    "app.ChecklistCell",
    "app.Stakeholder",
    "app.Supplier",
  ];

  it("writes exactly the parts it copies, and never an excluded table", () => {
    const tables = new Set([...written(clone), ...written(cloneColumns)]);
    for (const table of NEVER_COPIED) expect(tables.has(table), table).toBe(false);
    expect(written(clone).filter((t) => t === "audit.AuditLog")).toHaveLength(1);
    expect(clone).not.toMatch(/FROM audit\.AuditLog/);
    expect([...new Set(written(clone))].sort()).toEqual(
      [
        "app.Board",
        "app.BoardCard",
        "app.BoardColumn",
        "app.BoardPhase",
        "app.Checklist",
        "app.ChecklistColumn",
        "app.ChecklistItem",
        "app.Financial",
        "app.FinancialLine",
        "app.FinancialTaxProfile",
        "app.FinancialTaxProfileRate",
        "app.KeyDeliverable",
        "app.KeyDeliverableDependency",
        "app.Objective",
        "app.Project",
        "app.ProjectObjectiveAlignment",
        "app.Requirement",
        "app.RequirementDeliverable",
        "app.RequirementTrace",
        "app.RiskIssue",
        "audit.AuditLog",
      ].sort(),
    );
  });

  it("never copies an actual, a person, a done mark or a card's history", () => {
    const flatClone = flat(clone);
    const columns = (table: string) =>
      flatClone.match(
        new RegExp(
          String.raw`(?:INSERT INTO app\.${table} \(|MERGE app\.${table} AS t[^]*?INSERT \()([^)]*)\)`,
        ),
      )?.[1] ?? "";
    expect(columns("KeyDeliverable")).not.toMatch(
      /ActualDate|PercentComplete|Status|AssignedToStakeholderId/,
    );
    expect(columns("Requirement")).not.toContain("OwnerStakeholderId");
    expect(columns("BoardCard")).not.toMatch(
      /AssigneeUserId|BoardSprintId|StartedAtUtc|CompletedAtUtc/,
    );
    expect(columns("ChecklistItem")).not.toMatch(
      /DoneAtUtc|DoneBy|AssigneeStakeholderId|TodoItemId/,
    );
    expect(columns("FinancialLine")).not.toContain("SupplierId");
    expect(columns("RiskIssue")).not.toMatch(/\[Owner\]|OwnerPersonId/);
    expect(columns("Project")).not.toMatch(/PersonId|ProjectCode|\[ProjectStatus\]/);
    expect(flatClone).toContain("SELECT cm.NewId, @NewId, i.Title, 0,");
  });

  it("moves every copied date by the same shift", () => {
    for (const column of [
      "s.Deadline",
      "s.StartDate",
      "s.RequestedDate",
      "c.DueDate",
      "i.DueDate",
      "ri.[DueDate]",
    ]) {
      expect(clone, column).toContain(`DATEADD(DAY, @Shift, ${column})`);
    }
    expect(flat(clone)).toContain("ELSE DATEDIFF(DAY, @SourceStart, @StartDate) END;");
  });

  it("copies only what the actor may read and see", () => {
    const flatClone = flat(clone);
    expect(flatClone).toContain(
      "CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @SourceProjectId, w.[Module]) AS cr WHERE w.Wanted = 1 AND cr.CanRead = 0 ) THROW 50003,",
    );
    expect(
      flatClone.match(
        /dbo\.ufn_Visibility_CanSee\(@ActorRole, @ActorUserId, \w+\.ProjectId, \w+\.VisibilityScope\)/g,
      ),
    ).toHaveLength(2);
    expect(flat(cloneColumns)).toContain("WHERE cr.CanRead = 1;");
  });

  it("reuses the create path rather than copying it", () => {
    const create = proc("project/usp_Project_Create");
    for (const text of [create, clone]) {
      expect(text).toContain(
        "EXEC internal.usp_Project_AssertCreateRoom @ActorUserId = @ActorUserId;",
      );
      expect(text).toMatch(
        /EXEC internal\.usp_Project_AddCreator @ProjectId = @\w+, @ActorUserId = @ActorUserId;/,
      );
      expect(text).not.toContain("sp_getapplock");
      expect(text).not.toContain("INSERT INTO app.ProjectAssignee");
    }
    const room = proc("project/usp_Project_AssertCreateRoom");
    expect(room).toContain(
      "dbo.ufn_Project_CreateRoom(@ActorRole, @ActorUserId) WHERE HasRoom = 0",
    );
    expect(proc("project/ufn_Project_CreateRoom")).toMatch(
      new RegExp(`CreatedBy = @ActorUserId AND IsDeleted = 0\\) >= ${ACTIVE_PROJECT_LIMIT} THEN 0`),
    );
    expect(room).toContain("THROW 50007, N'LIMIT_REACHED:");
  });

  it("brings the search and assignment indexes in line before it commits", () => {
    const tx = transaction(clone);
    expect(tx).toContain("EXEC internal.usp_SearchDocument_SyncProject @ProjectId = @NewId;");
    expect(tx).toContain(
      "EXEC internal.usp_Assignment_SyncProject @ActorUserId = @ActorUserId, @ProjectId = @NewId;",
    );
  });

  it("lets only a project's Manager mark it a template, and readers see the flag", () => {
    expect(flat(proc("project/usp_Project_SetTemplate"))).toContain(
      "EXEC dbo.usp_Project_AssertAccess @ProjectId = @ProjectId, @ActorUserId = @ActorUserId, @MinLevel = N'Manager';",
    );
    expect(flat(proc("project/usp_Project_GetById"))).toContain(
      "AS RowVer, IsTemplate FROM app.Project",
    );
    expect(flat(proc("project/usp_Project_List"))).toContain(
      "COUNT(*) OVER (), IsTemplate FROM app.Project",
    );
  });
});

describe("board flow and status sync", () => {
  const move = proc("board-card/usp_BoardCard_Move");
  const flatMove = flat(move);

  it("writes one transition per move to another column, and stamps start and completion", () => {
    expect(flatMove).toContain(
      "DECLARE @Moved BIT = CASE WHEN @ToColumnId <> @FromColumnId THEN 1 ELSE 0 END;",
    );
    expect(flatMove).toContain(
      "IF @Moved = 1 INSERT INTO app.BoardCardTransition (BoardCardId, FromColumnId, ToColumnId, MovedBy, MovedAtUtc) VALUES (@BoardCardId, @FromColumnId, @ToColumnId, @ActorUserId, @Now);",
    );
    expect(flatMove).toContain(
      "StartedAtUtc = CASE WHEN @Moved = 1 AND StartedAtUtc IS NULL AND @FromColumnId = @FirstColumnId THEN @Now ELSE StartedAtUtc END,",
    );
    expect(flatMove).toContain(
      "CompletedAtUtc = CASE WHEN @Moved = 0 THEN CompletedAtUtc WHEN @ToColumnId = @LastColumnId THEN @Now ELSE NULL END,",
    );
    const tx = transaction(move);
    expect(tx).toContain("INSERT INTO app.BoardCardTransition");
  });

  it("syncs a work item only on a syncing board, a mapped live status and a linked item", () => {
    expect(flatMove).toContain(
      "JOIN app.Board AS b ON b.BoardId = c.BoardId AND b.SyncDeliverableStatus = 1",
    );
    expect(flatMove).toContain(
      "ON o.ListKey = N'key-deliverable.status' AND o.Label = col.MappedDeliverableStatus AND o.IsDeleted = 0",
    );
    expect(flatMove).toContain(
      "WHERE c.BoardCardId = @BoardCardId AND c.KeyDeliverableId IS NOT NULL;",
    );
  });

  it("syncs only for an actor who holds key-deliverables:update, through the status proc", () => {
    for (const helper of [
      "dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, kd.ProjectId, 0)",
      "dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, kd.ProjectId, N'key-deliverables')",
      "dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, kd.ProjectId, kd.VisibilityScope)",
      "dbo.ufn_Permission_Overrides(@ActorRole, @ActorUserId, kd.ProjectId, N'key-deliverables')",
    ]) {
      expect(flatMove, helper).toContain(helper);
    }
    expect(flatMove).toContain(
      "WHEN N',' + ISNULL(ov.Revokes, N'') + N',' LIKE N'%,update,%' THEN 0",
    );
    expect(flatMove).toContain(
      "WHEN N',' + ISNULL(ov.Grants, N'') + N',' LIKE N'%,update,%' THEN 1",
    );
    expect(flatMove).toContain("WHEN acc.AccessLevel = N'Manager' THEN 1 ELSE 0 END");
    expect(flatMove).toMatch(
      /IF @MayUpdateDeliverable = 1 EXEC dbo\.usp_KeyDeliverable_SetStatus [^;]*@ReturnRow = 0;/,
    );
    expect(move.match(/EXEC dbo\.usp_KeyDeliverable_SetStatus/g)).toHaveLength(1);
    expect(flat(proc("key-deliverable/usp_KeyDeliverable_SetStatus"))).toContain(
      "@MinLevel = N'Manager', @Permission = N'key-deliverables:update'",
    );
    expect(flat(proc("key-deliverable/usp_KeyDeliverable_SetStatus"))).toContain(
      "IF ISNULL(@ReturnRow, 1) = 1 SELECT @RowProjectId AS ProjectId;",
    );
  });

  it("answers the four metric sets in the contract's order, counting a card without history from creation", () => {
    const metrics = flat(proc("board/usp_Board_GetMetrics"));
    const order = [
      "AS LeadTimeP50",
      "AS LeadTimeP85",
      "AS CycleTimeP50",
      "AS CycleTimeP85",
      "SELECT w.WeekStart,",
      "AS Completed",
      "SELECT TOP (200) c.BoardCardId, c.Title, col.[Name] AS ColumnName,",
      "AS AgeDays",
      "SELECT sp.SprintId, DATEADD(DAY, n.i, sp.StartDate) AS [Day],",
      "AS Remaining",
      "AS IdealRemaining",
    ].map((needle) => metrics.indexOf(needle));
    expect(order.every((at) => at > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(metrics).toContain("COALESCE(c.StartedAtUtc, c.CreatedAtUtc)");
  });

  it("lets readers see the sync settings", () => {
    const board = flat(proc("board/usp_Board_GetBoard"));
    expect(board).toContain("AS BacklogCount, b.SyncDeliverableStatus FROM app.Board b");
    expect(board).toContain("AS WipCount, col.MappedDeliverableStatus FROM app.BoardColumn col");
    expect(flat(proc("board/usp_Board_GetById"))).toContain(
      "AS ActorRevokes, b.SyncDeliverableStatus FROM app.Board b",
    );
  });
});

describe("edit presence", () => {
  const heartbeat = proc("edit-session/usp_EditSession_Heartbeat");
  const flatHeartbeat = flat(heartbeat);

  it("knows the same four records as the table", () => {
    const listed = (text: string) =>
      [
        ...(flat(text).match(/EntityName (?:NOT )?IN \(([^)]*)\)/)?.[1] ?? "").matchAll(
          /N'([a-z-]+)'/g,
        ),
      ].map((m) => m[1]);
    const names = ["whiteboard", "bpmn-diagram", "note-tab", "meeting"];
    expect(listed(migration("140_pmo_edit_session"))).toEqual(names);
    expect(listed(heartbeat)).toEqual(names);
  });

  it("asks for read on each record's project as its own page does", () => {
    for (const permission of ["whiteboard:read", "bpmn:read", "notes:read", "meetings:read"]) {
      expect(flatHeartbeat, permission).toContain(
        `@MinLevel = N'Viewer', @Permission = N'${permission}'`,
      );
    }
    expect(heartbeat.match(/EXEC dbo\.usp_Project_AssertAccess/g)).toHaveLength(4);
    expect(heartbeat.match(/dbo\.ufn_Visibility_CanSee/g)).toHaveLength(2);
  });

  it("prunes rows older than 45 seconds and lists only live ones", () => {
    expect(heartbeat).toContain("DECLARE @Cutoff DATETIME2 = DATEADD(SECOND, -45, @Now);");
    expect(flatHeartbeat).toContain(
      "DELETE TOP (500) FROM app.EditSession WITH (READPAST) WHERE LastSeenUtc < @Cutoff;",
    );
    expect(flatHeartbeat).toContain("AND s.LastSeenUtc >= @Cutoff");
  });

  it("upserts on the unique key and never answers an email", () => {
    expect(flat(migration("140_pmo_edit_session"))).toContain(
      "CONSTRAINT UX_EditSession_Client UNIQUE (EntityName, EntityId, UserId, ClientId)",
    );
    expect(flatHeartbeat).toContain(
      "WHERE EntityName = @EntityName AND EntityId = @EntityId AND UserId = @ActorUserId AND ClientId = @ClientId;",
    );
    expect(heartbeat).not.toMatch(/email/i);
    const answer = flatHeartbeat.slice(flatHeartbeat.lastIndexOf("SELECT s.UserId"));
    expect(answer).toMatch(
      /^SELECT s\.UserId, u\.DisplayName, CAST\(.*\) AS Mode, MAX\(s\.LastSeenUtc\) AS LastSeenUtc FROM/,
    );
  });

  it("releases only the actor's own row", () => {
    const release = flat(proc("edit-session/usp_EditSession_Release"));
    expect(release.match(/DELETE FROM app\.EditSession/g)).toHaveLength(1);
    expect(release).toContain(
      "DELETE FROM app.EditSession WHERE EntityName = @EntityName AND EntityId = @EntityId AND UserId = @ActorUserId AND ClientId = @ClientId;",
    );
  });
});
